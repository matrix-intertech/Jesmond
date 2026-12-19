import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  SetMetadata,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import {
  UserRole,
  VendorBranchScope,
  VendorBusinessScope,
  VendorEmployeeStatus,
} from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';

export const VENDOR_PERMISSIONS_KEY = 'vendorRequiredPermissions';
export const RequireVendorPermission = (...permissions: string[]) =>
  SetMetadata(VENDOR_PERMISSIONS_KEY, permissions);

export interface VendorAccessContext {
  isOwner: boolean;
  employeeId?: string;
  roleSlug?: string;
  permissions: string[];
  branchScope: VendorBranchScope;
  assignedLocationIds: string[];
  businessScope: VendorBusinessScope;
  assignedProfileIds: string[];
}

export function isBusinessRestricted(ctx?: VendorAccessContext): boolean {
  return Boolean(
    ctx &&
      !ctx.isOwner &&
      ctx.businessScope === VendorBusinessScope.ASSIGNED_BUSINESSES,
  );
}

export function assertVendorProfileAccess(
  ctx: VendorAccessContext | undefined,
  profileId: string | null | undefined,
  message = 'You do not have access to this business.',
): void {
  if (!isBusinessRestricted(ctx)) return;
  if (!profileId || !ctx!.assignedProfileIds.includes(profileId)) {
    throw new ForbiddenException(message);
  }
}

export function assertVendorLocationAccess(
  ctx: VendorAccessContext | undefined,
  locationId: string | null | undefined,
  message = 'You do not have branch access to this resource.',
): void {
  if (
    ctx &&
    !ctx.isOwner &&
    ctx.branchScope === VendorBranchScope.ASSIGNED_BRANCHES &&
    locationId &&
    !ctx.assignedLocationIds.includes(locationId)
  ) {
    throw new ForbiddenException(message);
  }
}

export function hasVendorPermission(
  granted: readonly string[],
  required: string,
): boolean {
  if (granted.includes('*') || granted.includes('vendor.*')) {
    return true;
  }
  return granted.includes(required);
}

@Injectable()
export class VendorPermissionGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly prisma: PrismaService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const requiredPermissions =
      this.reflector.getAllAndOverride<string[]>(VENDOR_PERMISSIONS_KEY, [
        context.getHandler(),
        context.getClass(),
      ]) ?? [];

    const request = context.switchToHttp().getRequest();
    const user = request.user;
    const vendorAccount = request.vendorAccount;

    if (!user) {
      throw new ForbiddenException('Authenticated user context is required.');
    }

    if (
      user.role === UserRole.ADMIN ||
      user.role === UserRole.SUPER_ADMIN
    ) {
      request.vendorAccessContext = {
        isOwner: true,
        permissions: ['*'],
        branchScope: VendorBranchScope.ALL_BRANCHES,
        assignedLocationIds: [],
        businessScope: VendorBusinessScope.ALL_BUSINESSES,
        assignedProfileIds: [],
      } satisfies VendorAccessContext;
      return true;
    }

    if (!vendorAccount) {
      throw new ForbiddenException('Vendor account context is required.');
    }

    const employee = await this.prisma.vendorEmployee?.findFirst({
      where: {
        vendorAccountId: vendorAccount.id,
        userId: user.id,
      },
      include: {
        vendorRole: {
          select: { slug: true, permissions: true },
        },
        branches: {
          select: { locationId: true },
        },
        businesses: {
          select: { profileId: true },
        },
      },
    });

    if (employee) {
      if (employee.status !== VendorEmployeeStatus.ACTIVE) {
        throw new ForbiddenException(
          'Your vendor employee membership is not active.',
        );
      }

      const permissions = employee.isOwner
        ? ['*']
        : (employee.vendorRole?.permissions ?? []);

      const missing = requiredPermissions.filter(
        (perm) => !hasVendorPermission(permissions, perm),
      );
      if (missing.length > 0) {
        throw new ForbiddenException(
          `Missing required vendor permission: ${missing.join(', ')}`,
        );
      }

      request.vendorAccessContext = {
        isOwner: employee.isOwner,
        employeeId: employee.id,
        roleSlug: employee.vendorRole?.slug,
        permissions,
        branchScope: employee.isOwner
          ? VendorBranchScope.ALL_BRANCHES
          : employee.branchScope,
        assignedLocationIds: (employee.branches ?? []).map((b) => b.locationId),
        businessScope: employee.isOwner
          ? VendorBusinessScope.ALL_BUSINESSES
          : (employee.businessScope ?? VendorBusinessScope.ALL_BUSINESSES),
        assignedProfileIds: (employee.businesses ?? []).map((b) => b.profileId),
      } satisfies VendorAccessContext;

      return true;
    }

    // Legacy / pre-RBAC single-owner fallback: OrgStaff ADMIN or wildcard permissions
    const legacyPerms: string[] = Array.isArray(user.permissions)
      ? user.permissions
      : [];
    const isLegacyAdmin =
      user.orgRole === UserRole.ADMIN ||
      legacyPerms.includes('*') ||
      legacyPerms.includes('vendor.*');

    if (isLegacyAdmin) {
      request.vendorAccessContext = {
        isOwner: true,
        permissions: ['*'],
        branchScope: VendorBranchScope.ALL_BRANCHES,
        assignedLocationIds: [],
        businessScope: VendorBusinessScope.ALL_BUSINESSES,
        assignedProfileIds: [],
      } satisfies VendorAccessContext;
      return true;
    }

    const missing = requiredPermissions.filter(
      (perm) => !hasVendorPermission(legacyPerms, perm),
    );
    if (missing.length > 0) {
      throw new ForbiddenException(
        `Missing required vendor permission: ${missing.join(', ')}`,
      );
    }

    request.vendorAccessContext = {
      isOwner: false,
      permissions: legacyPerms,
      branchScope: VendorBranchScope.ALL_BRANCHES,
      assignedLocationIds: [],
      businessScope: VendorBusinessScope.ALL_BUSINESSES,
      assignedProfileIds: [],
    } satisfies VendorAccessContext;

    return true;
  }
}
