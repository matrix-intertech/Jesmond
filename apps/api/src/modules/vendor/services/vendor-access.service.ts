import {
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  VendorBranchScope,
  VendorBusinessScope,
  VendorEmployeeStatus,
} from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';

export interface VendorActorUser {
  id: string;
  email?: string;
  role: string;
  organizationId?: string;
  orgRole?: string;
  permissions?: string[];
}

export interface ProfileAccessScope {
  isOrgAdmin: boolean;
  hasGlobalProfileAccess: boolean;
  allowedLocationIds: string[];
}

@Injectable()
export class VendorAccessService {
  constructor(private readonly prisma: PrismaService) {}

  isPlatformAdmin(user: VendorActorUser): boolean {
    return user?.role === 'ADMIN' || user?.role === 'SUPER_ADMIN';
  }

  isOrgAdminOrVendorAdmin(user: VendorActorUser): boolean {
    if (this.isPlatformAdmin(user)) return true;
    if (user?.orgRole === 'ADMIN' || user?.orgRole === 'SUPER_ADMIN') {
      return true;
    }
    const perms = user?.permissions || [];
    return perms.includes('*') || perms.includes('vendor.admin');
  }

  assertOrgAdminOrVendorAdmin(user: VendorActorUser): void {
    if (!this.isOrgAdminOrVendorAdmin(user)) {
      throw new ForbiddenException(
        'Organization administrator or vendor administration permission is required.',
      );
    }
  }

  async assertProfileOwnedByOrg(profileId: string, organizationId: string) {
    const profile = await this.prisma.vendorBusinessProfile.findUnique({
      where: { id: profileId },
      include: {
        vendorAccount: { select: { id: true, organizationId: true } },
        categories: { include: { category: true } },
        locations: true,
      },
    });

    if (!profile || profile.deletedAt) {
      throw new NotFoundException('Vendor business profile not found.');
    }
    if (profile.vendorAccount.organizationId !== organizationId) {
      throw new ForbiddenException(
        'You do not have access to this vendor business profile.',
      );
    }
    return profile;
  }

  private async resolveEmployeeProfileScope(
    vendorAccountId: string,
    profileId: string,
    userId: string,
    locationId?: string,
  ): Promise<ProfileAccessScope | null> {
    if (typeof this.prisma.vendorEmployee?.findFirst !== 'function') {
      return null;
    }
    const employee = await this.prisma.vendorEmployee.findFirst({
      where: {
        vendorAccountId,
        userId,
      },
      include: {
        branches: { select: { locationId: true } },
        businesses: { select: { profileId: true } },
      },
    });
    if (!employee) return null;
    if (employee.status !== VendorEmployeeStatus.ACTIVE) {
      throw new ForbiddenException('Active vendor employee membership required.');
    }
    if (employee.isOwner) {
      return {
        isOrgAdmin: true,
        hasGlobalProfileAccess: true,
        allowedLocationIds: [],
      };
    }
    if (
      employee.businessScope === VendorBusinessScope.ASSIGNED_BUSINESSES &&
      !employee.businesses.some((b) => b.profileId === profileId)
    ) {
      throw new ForbiddenException(
        'You do not have access to this vendor business.',
      );
    }
    if (employee.branchScope === VendorBranchScope.ASSIGNED_BRANCHES) {
      const allowedLocationIds = employee.branches.map((b) => b.locationId);
      if (locationId && !allowedLocationIds.includes(locationId)) {
        throw new ForbiddenException(
          'You do not have access to this vendor branch.',
        );
      }
      return {
        isOrgAdmin: false,
        hasGlobalProfileAccess: false,
        allowedLocationIds,
      };
    }
    return {
      isOrgAdmin: false,
      hasGlobalProfileAccess: true,
      allowedLocationIds: [],
    };
  }

  async getStaffScopeForProfile(
    profileId: string,
    user: VendorActorUser,
  ): Promise<ProfileAccessScope> {
    if (!user?.organizationId) {
      throw new ForbiddenException('Organization context is required.');
    }
    const profile = await this.assertProfileOwnedByOrg(
      profileId,
      user.organizationId,
    );

    if (this.isOrgAdminOrVendorAdmin(user)) {
      return {
        isOrgAdmin: true,
        hasGlobalProfileAccess: true,
        allowedLocationIds: [],
      };
    }

    const employeeScope = await this.resolveEmployeeProfileScope(
      profile.vendorAccount.id,
      profileId,
      user.id,
    );
    if (employeeScope) {
      return employeeScope;
    }

    const orgStaff = await this.prisma.orgStaff.findUnique({
      where: {
        userId_organizationId: {
          userId: user.id,
          organizationId: user.organizationId,
        },
      },
      select: { id: true, deletedAt: true, permissions: true },
    });

    if (!orgStaff || orgStaff.deletedAt) {
      throw new ForbiddenException('Active staff membership required.');
    }

    if (
      orgStaff.permissions.includes('*') ||
      orgStaff.permissions.includes('vendor.*') ||
      orgStaff.permissions.includes('vendor.admin')
    ) {
      return {
        isOrgAdmin: true,
        hasGlobalProfileAccess: true,
        allowedLocationIds: [],
      };
    }

    const assignments = await this.prisma.vendorProfileStaff.findMany({
      where: {
        profileId,
        orgStaffId: orgStaff.id,
      },
    });

    if (assignments.length === 0) {
      throw new ForbiddenException(
        'You do not have access to this vendor business profile.',
      );
    }

    return {
      isOrgAdmin: false,
      hasGlobalProfileAccess: assignments.some((a) => a.locationId === null),
      allowedLocationIds: assignments
        .map((a) => a.locationId)
        .filter((id): id is string => Boolean(id)),
    };
  }

  async assertStaffHasProfileAccess(
    profileId: string,
    user: VendorActorUser,
    options?: {
      locationId?: string;
      requiredPermission?: string;
      allowLocationScopedRead?: boolean;
    },
  ): Promise<ProfileAccessScope> {
    if (!user?.organizationId) {
      throw new ForbiddenException('Organization context is required.');
    }
    const profile = await this.assertProfileOwnedByOrg(
      profileId,
      user.organizationId,
    );

    if (this.isOrgAdminOrVendorAdmin(user)) {
      return {
        isOrgAdmin: true,
        hasGlobalProfileAccess: true,
        allowedLocationIds: [],
      };
    }

    const employeeScope = await this.resolveEmployeeProfileScope(
      profile.vendorAccount.id,
      profileId,
      user.id,
      options?.locationId,
    );
    if (employeeScope) {
      return employeeScope;
    }

    const orgStaff = await this.prisma.orgStaff.findUnique({
      where: {
        userId_organizationId: {
          userId: user.id,
          organizationId: user.organizationId,
        },
      },
      select: { id: true, deletedAt: true, permissions: true },
    });

    if (!orgStaff || orgStaff.deletedAt) {
      throw new ForbiddenException('Active staff membership required.');
    }

    if (
      orgStaff.permissions.includes('*') ||
      orgStaff.permissions.includes('vendor.*') ||
      orgStaff.permissions.includes('vendor.admin')
    ) {
      return {
        isOrgAdmin: true,
        hasGlobalProfileAccess: true,
        allowedLocationIds: [],
      };
    }

    const assignments = await this.prisma.vendorProfileStaff.findMany({
      where: {
        profileId,
        orgStaffId: orgStaff.id,
      },
    });

    if (assignments.length === 0) {
      throw new ForbiddenException(
        'You do not have access to this vendor profile or location.',
      );
    }

    const locationId = options?.locationId;
    const allowLocationScopedRead = options?.allowLocationScopedRead ?? false;
    const requiredPermission = options?.requiredPermission;

    const matchingAssignments = locationId
      ? assignments.filter(
          (a) => a.locationId === null || a.locationId === locationId,
        )
      : allowLocationScopedRead
        ? assignments
        : assignments.filter((a) => a.locationId === null);

    if (matchingAssignments.length === 0) {
      throw new ForbiddenException(
        'You do not have access to this vendor profile or location.',
      );
    }

    if (requiredPermission) {
      const hasPerm = matchingAssignments.some(
        (a) =>
          a.permissions.includes('*') ||
          a.permissions.includes(requiredPermission),
      );
      if (!hasPerm) {
        throw new ForbiddenException(
          `Missing vendor profile permission: ${requiredPermission}`,
        );
      }
    }

    return {
      isOrgAdmin: false,
      hasGlobalProfileAccess: assignments.some((a) => a.locationId === null),
      allowedLocationIds: assignments
        .map((a) => a.locationId)
        .filter((id): id is string => Boolean(id)),
    };
  }
}
