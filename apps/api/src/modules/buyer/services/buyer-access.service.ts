import {
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import {
  BusinessCategory,
  BusinessVerificationStatus,
  OrgStatus,
  UserRole,
  VendorEmployeeStatus,
} from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { AuthenticatedUser } from '../../auth/types/authenticated-user';

export const BUYER_PERMISSIONS = {
  MARKETPLACE_VIEW: 'buyer.marketplace.view',
  SAVED_SUPPLIERS_MANAGE: 'buyer.saved_suppliers.manage',
  ORDERS_CREATE: 'buyer.orders.create',
} as const;

export interface BuyerEligibilityResult {
  isEligible: boolean;
  canBrowseVendors: boolean;
  canPlaceVendorOrders: boolean;
  canDiscoverSuppliers: boolean;
  canSubmitRfqAndProcure: boolean;
  orgStatus: OrgStatus;
  verificationStatus: BusinessVerificationStatus;
  ineligibleReason: string | null;
}

export interface BuyerAccessContext {
  userId: string;
  email: string;
  organizationId: string;
  organizationName: string;
  organizationAbn: string | null;
  orgType: string;
  businessCategory: BusinessCategory;
  orgRole: string;
  retailBranchId: string | null;
  branchIds: string[];
  permissions: string[];
  eligibility: BuyerEligibilityResult;
}

@Injectable()
export class BuyerAccessService {
  constructor(private readonly prisma: PrismaService) {}

  private hasPermission(
    orgRole: string,
    permissions: string[],
    requiredPermission?: string,
  ): boolean {
    if (!requiredPermission) return true;
    if (orgRole === 'ADMIN' || permissions.includes('*') || permissions.includes('buyer.*')) {
      return true;
    }
    if (
      requiredPermission === BUYER_PERMISSIONS.MARKETPLACE_VIEW &&
      (permissions.includes('RETAIL_DASHBOARD_VIEW') ||
        permissions.includes(BUYER_PERMISSIONS.ORDERS_CREATE) ||
        permissions.includes(BUYER_PERMISSIONS.SAVED_SUPPLIERS_MANAGE))
    ) {
      return true;
    }
    return permissions.includes(requiredPermission);
  }

  async resolveBuyerContext(
    user: AuthenticatedUser | undefined,
    options: {
      requiredPermission?: string;
      allowIneligible?: boolean;
      requestedBranchId?: string;
    } = {},
  ): Promise<BuyerAccessContext> {
    if (!user?.id) {
      throw new UnauthorizedException('Authentication required.');
    }

    if (user.role === UserRole.STUDENT) {
      throw new ForbiddenException('Buyer Marketplace is only available to business accounts.');
    }

    if (!user.organizationId) {
      throw new ForbiddenException('Active organization context is required.');
    }

    const membership = await this.prisma.orgStaff.findFirst({
      where: {
        userId: user.id,
        organizationId: user.organizationId,
        deletedAt: null,
      },
      select: {
        id: true,
        role: true,
        permissions: true,
        retailBranchId: true,
        branches: { select: { branchId: true } },
      },
    });

    if (!membership) {
      throw new ForbiddenException(
        'You do not have an active membership for this organization.',
      );
    }

    const org = await this.prisma.organization.findUnique({
      where: { id: user.organizationId },
      select: {
        id: true,
        name: true,
        abn: true,
        type: true,
        status: true,
        businessCategory: true,
        deletedAt: true,
        profileCompletion: {
          select: {
            overallStatus: true,
            isCompleted: true,
          },
        },
        vendorAccount: {
          select: {
            id: true,
            employees: {
              where: {
                userId: user.id,
                status: { not: VendorEmployeeStatus.DEACTIVATED },
              },
              select: {
                id: true,
                isOwner: true,
                status: true,
              },
              take: 1,
            },
          },
        },
      },
    });

    if (!org || org.deletedAt) {
      throw new ForbiddenException('Organization not found or inactive.');
    }

    const effectivePermissions = Array.isArray(membership.permissions)
      ? membership.permissions
      : [];
    const orgRole = String(membership.role || user.orgRole || 'ORG_STAFF');

    // Keep VendorEmployee and Buyer authorization contexts strictly separated:
    // Any non-deactivated, non-owner VendorEmployee does NOT automatically receive
    // Buyer access unless explicitly granted org ADMIN, '*', 'buyer.*', or a valid buyer permission.
    const EXPLICIT_BUYER_PERMISSIONS = new Set<string>([
      '*',
      'buyer.*',
      BUYER_PERMISSIONS.MARKETPLACE_VIEW,
      BUYER_PERMISSIONS.SAVED_SUPPLIERS_MANAGE,
      BUYER_PERMISSIONS.ORDERS_CREATE,
    ]);
    const vendorEmployee = org.vendorAccount?.employees?.[0];
    if (vendorEmployee && !vendorEmployee.isOwner) {
      const hasExplicitBuyerGrant =
        orgRole === 'ADMIN' ||
        effectivePermissions.some((p) => EXPLICIT_BUYER_PERMISSIONS.has(p));
      if (!hasExplicitBuyerGrant) {
        throw new ForbiddenException(
          'Vendor employee accounts do not automatically grant Buyer Marketplace access.',
        );
      }
    }

    if (
      options.requiredPermission &&
      !this.hasPermission(orgRole, effectivePermissions, options.requiredPermission)
    ) {
      throw new ForbiddenException(
        `Missing required buyer permission: ${options.requiredPermission}`,
      );
    }

    // Build assigned branch IDs strictly from live DB OrgStaffBranch + retailBranchId (never trust stale JWT user.branchIds)
    const assignedBranchSet = new Set<string>();
    if (Array.isArray(membership.branches)) {
      for (const b of membership.branches) {
        if (b?.branchId) assignedBranchSet.add(b.branchId);
      }
    }
    if (membership.retailBranchId) {
      assignedBranchSet.add(membership.retailBranchId);
    }
    const branchIds = Array.from(assignedBranchSet);

    // Enforce server-side branch validation when a branch ID is requested.
    // An unassigned ORG_STAFF membership (branchIds.length === 0) must NEVER receive
    // organization-wide branch access.
    if (options.requestedBranchId !== undefined) {
      const uuidRegex =
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
      if (!uuidRegex.test(options.requestedBranchId)) {
        throw new ForbiddenException('Invalid branch identifier.');
      }

      const branchRecord = await this.prisma.retailBranch.findFirst({
        where: {
          id: options.requestedBranchId,
          organizationId: org.id,
          isActive: true,
        },
        select: { id: true },
      });
      if (!branchRecord) {
        throw new ForbiddenException(
          'Requested branch does not belong to this organization.',
        );
      }

      const isAdminOrWildcard =
        orgRole === 'ADMIN' || effectivePermissions.includes('*');
      if (!isAdminOrWildcard) {
        if (
          branchIds.length === 0 ||
          !branchIds.includes(options.requestedBranchId)
        ) {
          throw new ForbiddenException(
            'Access denied for the requested branch context.',
          );
        }
      }
    }

    const verificationStatus =
      org.profileCompletion?.overallStatus ?? BusinessVerificationStatus.NOT_SUBMITTED;

    let ineligibleReason: string | null = null;
    if (org.businessCategory === BusinessCategory.RENTALS) {
      ineligibleReason =
        'Accommodation and property listing accounts are not eligible for B2B Buyer Marketplace.';
    } else if (org.status === OrgStatus.SUSPENDED) {
      ineligibleReason = 'This organization is currently suspended.';
    } else if (org.status === OrgStatus.REJECTED) {
      ineligibleReason = 'This organization application was rejected.';
    }

    const isEligible = ineligibleReason === null;
    const canBrowseVendors = isEligible;
    const hasOrderPlacementPermission =
      orgRole === 'ADMIN' ||
      effectivePermissions.includes('*') ||
      effectivePermissions.includes('buyer.*') ||
      effectivePermissions.includes('buyer.orders.create');
    const canPlaceVendorOrders =
      isEligible &&
      org.status === OrgStatus.VERIFIED &&
      verificationStatus === BusinessVerificationStatus.VERIFIED &&
      hasOrderPlacementPermission;

    if (!isEligible && !options.allowIneligible) {
      throw new ForbiddenException(ineligibleReason);
    }

    return {
      userId: user.id,
      email: user.email,
      organizationId: org.id,
      organizationName: org.name,
      organizationAbn: org.abn,
      orgType: String(org.type),
      businessCategory: org.businessCategory,
      orgRole,
      retailBranchId: membership.retailBranchId ?? null,
      branchIds,
      permissions: effectivePermissions,
      eligibility: {
        isEligible,
        canBrowseVendors,
        canPlaceVendorOrders,
        canDiscoverSuppliers: canBrowseVendors,
        canSubmitRfqAndProcure: canPlaceVendorOrders,
        orgStatus: org.status,
        verificationStatus,
        ineligibleReason,
      },
    };
  }
}
