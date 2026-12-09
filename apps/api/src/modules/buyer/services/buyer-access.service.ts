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
} as const;

export interface BuyerEligibilityResult {
  isEligible: boolean;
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
                status: VendorEmployeeStatus.ACTIVE,
              },
              select: {
                id: true,
                isOwner: true,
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
    // A non-owner VendorEmployee does NOT automatically receive Buyer permissions
    // unless explicitly granted org ADMIN / '*' / 'buyer.*' / specific buyer permission.
    const vendorEmployee = org.vendorAccount?.employees?.[0];
    if (vendorEmployee && !vendorEmployee.isOwner) {
      const hasExplicitBuyerGrant =
        orgRole === 'ADMIN' ||
        effectivePermissions.includes('*') ||
        effectivePermissions.includes('buyer.*') ||
        effectivePermissions.some((p) => p.startsWith('buyer.'));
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

    // Enforce branch-level access when a branch scope is active and requested
    const branchIds = Array.isArray(user.branchIds)
      ? user.branchIds
      : membership.retailBranchId
        ? [membership.retailBranchId]
        : [];
    if (
      options.requestedBranchId &&
      orgRole !== 'ADMIN' &&
      !effectivePermissions.includes('*') &&
      membership.retailBranchId &&
      membership.retailBranchId !== options.requestedBranchId &&
      !branchIds.includes(options.requestedBranchId)
    ) {
      throw new ForbiddenException(
        'Access denied for the requested branch context.',
      );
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
    } else if (org.status !== OrgStatus.VERIFIED) {
      ineligibleReason =
        'Basic business approval is required before accessing B2B supplier discovery.';
    }

    const isEligible = ineligibleReason === null;
    const canSubmitRfqAndProcure =
      isEligible && verificationStatus === BusinessVerificationStatus.VERIFIED;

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
        canDiscoverSuppliers: isEligible,
        canSubmitRfqAndProcure,
        orgStatus: org.status,
        verificationStatus,
        ineligibleReason,
      },
    };
  }
}
