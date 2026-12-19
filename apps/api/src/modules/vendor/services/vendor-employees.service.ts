import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { createHash, randomBytes } from 'crypto';
import {
  ActorType,
  UserRole,
  VendorBranchScope,
  VendorBusinessScope,
  VendorEmployeeStatus,
} from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { AuthenticatedOrgUser } from './vendor-onboarding.service';
import {
  ALL_VENDOR_PERMISSION_KEYS,
  OWNER_PROTECTED_PERMISSIONS,
  SYSTEM_VENDOR_ROLE_TEMPLATES,
  VENDOR_PERMISSIONS,
} from '../constants/vendor-permissions';
import {
  CreateVendorRoleDto,
  InviteVendorEmployeeDto,
  UpdateVendorEmployeeDto,
  UpdateVendorRoleDto,
} from '../dto/vendor-employee.dto';
import { hasVendorPermission } from '../guards/vendor-permission.guard';

@Injectable()
export class VendorEmployeesService {
  constructor(private readonly prisma: PrismaService) {}

  private hashInviteToken(token: string): string {
    return createHash('sha256').update(token).digest('hex');
  }

  private slugifyRoleName(name: string): string {
    return name
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 60);
  }

  private async resolveVendorAccount(user: AuthenticatedOrgUser) {
    if (!user?.organizationId) {
      throw new ForbiddenException('Organization context is required.');
    }
    const account = await this.prisma.vendorAccount.findUnique({
      where: { organizationId: user.organizationId },
      select: { id: true, organizationId: true },
    });
    if (!account) {
      throw new NotFoundException('VendorAccount not found for organization.');
    }
    return account;
  }

  /**
   * Idempotently ensures the 6 system VendorRole rows exist for a VendorAccount,
   * and provisions an Owner VendorEmployee record for the primary OrgStaff ADMIN if missing.
   */
  async ensureSystemRolesAndOwner(
    vendorAccountId: string,
    organizationId: string,
  ) {
    for (const tpl of SYSTEM_VENDOR_ROLE_TEMPLATES) {
      await this.prisma.vendorRole.upsert({
        where: {
          vendorAccountId_slug: {
            vendorAccountId,
            slug: tpl.slug,
          },
        },
        update: {},
        create: {
          vendorAccountId,
          name: tpl.name,
          slug: tpl.slug,
          description: tpl.description,
          isSystem: tpl.isSystem,
          isProtected: tpl.isProtected,
          permissions: tpl.permissions,
        },
      });
    }

    const ownerExists = await this.prisma.vendorEmployee.findFirst({
      where: { vendorAccountId, isOwner: true },
      select: { id: true },
    });

    if (!ownerExists) {
      const ownerRole = await this.prisma.vendorRole.findUnique({
        where: {
          vendorAccountId_slug: {
            vendorAccountId,
            slug: 'owner',
          },
        },
      });
      const adminStaff = await this.prisma.orgStaff.findFirst({
        where: {
          organizationId,
          deletedAt: null,
          OR: [{ role: UserRole.ADMIN }, { permissions: { has: '*' } }],
        },
        include: {
          user: {
            select: { id: true, email: true, firstName: true, lastName: true },
          },
        },
        orderBy: { createdAt: 'asc' },
      });

      if (ownerRole && adminStaff?.user) {
        await this.prisma.vendorEmployee.upsert({
          where: {
            vendorAccountId_email: {
              vendorAccountId,
              email: adminStaff.user.email.toLowerCase(),
            },
          },
          update: {
            userId: adminStaff.user.id,
            orgStaffId: adminStaff.id,
            vendorRoleId: ownerRole.id,
            status: VendorEmployeeStatus.ACTIVE,
            isOwner: true,
            branchScope: VendorBranchScope.ALL_BRANCHES,
            businessScope: VendorBusinessScope.ALL_BUSINESSES,
          },
          create: {
            vendorAccountId,
            userId: adminStaff.user.id,
            orgStaffId: adminStaff.id,
            vendorRoleId: ownerRole.id,
            email: adminStaff.user.email.toLowerCase(),
            firstName: adminStaff.user.firstName,
            lastName: adminStaff.user.lastName,
            status: VendorEmployeeStatus.ACTIVE,
            isOwner: true,
            branchScope: VendorBranchScope.ALL_BRANCHES,
            businessScope: VendorBusinessScope.ALL_BUSINESSES,
            acceptedAt: new Date(),
          },
        });
      }
    }
  }

  private async resolveCallerContext(
    vendorAccountId: string,
    user: AuthenticatedOrgUser,
  ) {
    if (user.role === UserRole.ADMIN || user.role === UserRole.SUPER_ADMIN) {
      return { isOwner: true, permissions: ['*'] };
    }

    const emp = await this.prisma.vendorEmployee.findFirst({
      where: { vendorAccountId, userId: user.id },
      include: { vendorRole: { select: { permissions: true } } },
    });

    if (emp) {
      if (emp.status !== VendorEmployeeStatus.ACTIVE) {
        throw new ForbiddenException('Employee membership is not active.');
      }
      return {
        isOwner: emp.isOwner,
        permissions: emp.isOwner ? ['*'] : emp.vendorRole.permissions,
      };
    }

    const isLegacyAdmin =
      user.orgRole === UserRole.ADMIN ||
      Boolean(user.permissions?.includes('*'));
    return {
      isOwner: isLegacyAdmin,
      permissions: isLegacyAdmin ? ['*'] : user.permissions || [],
    };
  }

  private assertPrivilegeCeiling(
    caller: { isOwner: boolean; permissions: string[] },
    targetPermissions: string[],
  ) {
    for (const perm of targetPermissions) {
      if (perm === '*' && !caller.isOwner) {
        throw new ForbiddenException(
          'Only the Vendor Owner can assign wildcard permissions.',
        );
      }
      if (perm !== '*' && !ALL_VENDOR_PERMISSION_KEYS.includes(perm)) {
        throw new BadRequestException(`Unknown vendor permission: ${perm}`);
      }
      if (
        !caller.isOwner &&
        (OWNER_PROTECTED_PERMISSIONS as readonly string[]).includes(perm)
      ) {
        throw new ForbiddenException(
          `Only the Vendor Owner can assign protected permission: ${perm}`,
        );
      }
      if (!caller.isOwner && !hasVendorPermission(caller.permissions, perm)) {
        throw new ForbiddenException(
          `Privilege escalation denied: you cannot assign permission "${perm}" that you do not hold.`,
        );
      }
    }
  }

  private async validateLocationIds(
    vendorAccountId: string,
    locationIds: string[],
  ) {
    if (locationIds.length === 0) return;
    const locations = await this.prisma.vendorLocation.findMany({
      where: {
        id: { in: locationIds },
        profile: { vendorAccountId, deletedAt: null },
      },
      select: { id: true },
    });
    if (locations.length !== locationIds.length) {
      throw new BadRequestException(
        'One or more branch IDs do not belong to this vendor account.',
      );
    }
  }

  private async validateProfileIds(
    vendorAccountId: string,
    profileIds: string[],
  ) {
    if (profileIds.length === 0) return;
    const profiles = await this.prisma.vendorBusinessProfile.findMany({
      where: {
        id: { in: profileIds },
        vendorAccountId,
        deletedAt: null,
      },
      select: { id: true },
    });
    if (profiles.length !== profileIds.length) {
      throw new BadRequestException(
        'One or more business IDs do not belong to this vendor account.',
      );
    }
  }

  async getMyAccess(user: AuthenticatedOrgUser) {
    const account = await this.resolveVendorAccount(user);
    await this.ensureSystemRolesAndOwner(account.id, account.organizationId);

    const emp = await this.prisma.vendorEmployee.findFirst({
      where: { vendorAccountId: account.id, userId: user.id },
      include: {
        vendorRole: { select: { id: true, name: true, slug: true, permissions: true } },
        branches: { select: { locationId: true } },
        businesses: { select: { profileId: true } },
      },
    });

    if (emp) {
      if (emp.status !== VendorEmployeeStatus.ACTIVE) {
        throw new ForbiddenException('Employee membership is not active.');
      }
      return {
        employeeId: emp.id,
        isOwner: emp.isOwner,
        status: emp.status,
        role: emp.vendorRole,
        permissions: emp.isOwner ? ['*'] : emp.vendorRole.permissions,
        branchScope: emp.isOwner
          ? VendorBranchScope.ALL_BRANCHES
          : emp.branchScope,
        assignedLocationIds: emp.branches.map((b) => b.locationId),
        businessScope: emp.isOwner
          ? VendorBusinessScope.ALL_BUSINESSES
          : emp.businessScope,
        assignedProfileIds: emp.businesses.map((b) => b.profileId),
      };
    }

    const isLegacyOwner =
      user.role === UserRole.ADMIN ||
      user.role === UserRole.SUPER_ADMIN ||
      user.orgRole === UserRole.ADMIN ||
      Boolean(user.permissions?.includes('*'));

    return {
      employeeId: null,
      isOwner: isLegacyOwner,
      status: VendorEmployeeStatus.ACTIVE,
      role: isLegacyOwner
        ? { id: null, name: 'Owner', slug: 'owner', permissions: ['*'] }
        : null,
      permissions: isLegacyOwner ? ['*'] : user.permissions || [],
      branchScope: VendorBranchScope.ALL_BRANCHES,
      assignedLocationIds: [],
      businessScope: VendorBusinessScope.ALL_BUSINESSES,
      assignedProfileIds: [],
    };
  }

  // ==================== ROLES ====================

  async listRoles(user: AuthenticatedOrgUser) {
    const account = await this.resolveVendorAccount(user);
    await this.ensureSystemRolesAndOwner(account.id, account.organizationId);

    const roles = await this.prisma.vendorRole.findMany({
      where: { vendorAccountId: account.id },
      include: { _count: { select: { employees: true } } },
      orderBy: [{ isSystem: 'desc' }, { name: 'asc' }],
    });

    return {
      roles,
      permissionCatalog: VENDOR_PERMISSIONS,
      ownerProtectedPermissions: OWNER_PROTECTED_PERMISSIONS,
    };
  }

  async getRole(user: AuthenticatedOrgUser, roleId: string) {
    const account = await this.resolveVendorAccount(user);
    await this.ensureSystemRolesAndOwner(account.id, account.organizationId);

    const role = await this.prisma.vendorRole.findUnique({
      where: { id: roleId },
      include: { _count: { select: { employees: true } } },
    });
    if (!role || role.vendorAccountId !== account.id) {
      throw new NotFoundException('Vendor role not found.');
    }

    return {
      role,
      permissionCatalog: VENDOR_PERMISSIONS,
      ownerProtectedPermissions: OWNER_PROTECTED_PERMISSIONS,
    };
  }

  async createRole(user: AuthenticatedOrgUser, dto: CreateVendorRoleDto) {
    const account = await this.resolveVendorAccount(user);
    await this.ensureSystemRolesAndOwner(account.id, account.organizationId);
    const caller = await this.resolveCallerContext(account.id, user);
    this.assertPrivilegeCeiling(caller, dto.permissions);

    const slug = this.slugifyRoleName(dto.name);
    if (!slug) {
      throw new BadRequestException('Invalid role name.');
    }

    const existing = await this.prisma.vendorRole.findUnique({
      where: {
        vendorAccountId_slug: { vendorAccountId: account.id, slug },
      },
      select: { id: true },
    });
    if (existing) {
      throw new ConflictException(`A role with slug "${slug}" already exists.`);
    }

    const role = await this.prisma.vendorRole.create({
      data: {
        vendorAccountId: account.id,
        name: dto.name.trim(),
        slug,
        description: dto.description?.trim() || null,
        isSystem: false,
        isProtected: false,
        permissions: dto.permissions,
        createdByUserId: user.id,
      },
    });

    await this.prisma.auditLog.create({
      data: {
        actorId: user.id,
        actorType: ActorType.USER,
        action: 'vendor.role.create',
        resourceType: 'VendorRole',
        resourceId: role.id,
        changes: {
          vendorAccountId: account.id,
          name: role.name,
          permissions: role.permissions,
        },
      },
    });

    return role;
  }

  async updateRole(
    user: AuthenticatedOrgUser,
    roleId: string,
    dto: UpdateVendorRoleDto,
  ) {
    const account = await this.resolveVendorAccount(user);
    const caller = await this.resolveCallerContext(account.id, user);

    const role = await this.prisma.vendorRole.findUnique({
      where: { id: roleId },
    });
    if (!role || role.vendorAccountId !== account.id) {
      throw new NotFoundException('Vendor role not found.');
    }
    if (role.isProtected) {
      throw new ForbiddenException(
        'Protected system roles cannot be modified.',
      );
    }
    if (dto.permissions) {
      this.assertPrivilegeCeiling(caller, dto.permissions);
    }

    const updated = await this.prisma.$transaction(async (tx) => {
      const saved = await tx.vendorRole.update({
        where: { id: roleId },
        data: {
          ...(dto.name ? { name: dto.name.trim() } : {}),
          ...(dto.description !== undefined
            ? { description: dto.description.trim() || null }
            : {}),
          ...(dto.permissions ? { permissions: dto.permissions } : {}),
        },
      });

      if (dto.permissions) {
        const affectedEmployees = await tx.vendorEmployee.findMany({
          where: { vendorRoleId: roleId, userId: { not: null } },
          select: { userId: true, orgStaffId: true },
        });
        const userIds = affectedEmployees
          .map((e) => e.userId)
          .filter((id): id is string => Boolean(id));
        const staffIds = affectedEmployees
          .map((e) => e.orgStaffId)
          .filter((id): id is string => Boolean(id));

        if (staffIds.length > 0) {
          await tx.orgStaff.updateMany({
            where: { id: { in: staffIds } },
            data: { permissions: dto.permissions },
          });
        }
        if (userIds.length > 0) {
          await tx.session.updateMany({
            where: { userId: { in: userIds }, isRevoked: false },
            data: { isRevoked: true },
          });
        }
      }

      await tx.auditLog.create({
        data: {
          actorId: user.id,
          actorType: ActorType.USER,
          action: 'vendor.role.update',
          resourceType: 'VendorRole',
          resourceId: saved.id,
          changes: {
            vendorAccountId: account.id,
            name: saved.name,
            permissions: saved.permissions,
          },
        },
      });

      return saved;
    });

    return updated;
  }

  async deleteRole(user: AuthenticatedOrgUser, roleId: string) {
    const account = await this.resolveVendorAccount(user);
    const role = await this.prisma.vendorRole.findUnique({
      where: { id: roleId },
      include: { _count: { select: { employees: true } } },
    });
    if (!role || role.vendorAccountId !== account.id) {
      throw new NotFoundException('Vendor role not found.');
    }
    if (role.isSystem || role.isProtected) {
      throw new ForbiddenException('System roles cannot be deleted.');
    }
    if (role._count.employees > 0) {
      throw new ConflictException(
        'Cannot delete a role currently assigned to employees. Reassign employees first.',
      );
    }

    await this.prisma.$transaction(async (tx) => {
      await tx.vendorRole.delete({ where: { id: roleId } });
      await tx.auditLog.create({
        data: {
          actorId: user.id,
          actorType: ActorType.USER,
          action: 'vendor.role.delete',
          resourceType: 'VendorRole',
          resourceId: roleId,
          changes: { vendorAccountId: account.id, name: role.name },
        },
      });
    });

    return { deleted: true, id: roleId };
  }

  // ==================== EMPLOYEES ====================

  async listEmployees(user: AuthenticatedOrgUser) {
    const account = await this.resolveVendorAccount(user);
    await this.ensureSystemRolesAndOwner(account.id, account.organizationId);

    const employees = await this.prisma.vendorEmployee.findMany({
      where: { vendorAccountId: account.id },
      include: {
        vendorRole: {
          select: { id: true, name: true, slug: true, isSystem: true },
        },
        user: {
          select: {
            id: true,
            email: true,
            firstName: true,
            lastName: true,
          },
        },
        branches: {
          include: {
            location: { select: { id: true, name: true } },
          },
        },
        businesses: {
          include: {
            profile: { select: { id: true, name: true, slug: true, isActive: true } },
          },
        },
      },
      orderBy: [{ isOwner: 'desc' }, { createdAt: 'asc' }],
    });

    return {
      items: employees.map(({ inviteTokenHash: _h, ...rest }) => rest),
      total: employees.length,
    };
  }

  async getEmployee(user: AuthenticatedOrgUser, employeeId: string) {
    const account = await this.resolveVendorAccount(user);
    const employee = await this.prisma.vendorEmployee.findUnique({
      where: { id: employeeId },
      include: {
        vendorRole: true,
        user: {
          select: {
            id: true,
            email: true,
            firstName: true,
            lastName: true,
          },
        },
        branches: {
          include: {
            location: { select: { id: true, name: true, address: true, profileId: true } },
          },
        },
        businesses: {
          include: {
            profile: { select: { id: true, name: true, slug: true, isActive: true } },
          },
        },
      },
    });
    if (!employee || employee.vendorAccountId !== account.id) {
      throw new NotFoundException('Vendor employee not found.');
    }
    const { inviteTokenHash: _h, ...safe } = employee;
    return safe;
  }

  async inviteEmployee(
    user: AuthenticatedOrgUser,
    dto: InviteVendorEmployeeDto,
  ) {
    const account = await this.resolveVendorAccount(user);
    await this.ensureSystemRolesAndOwner(account.id, account.organizationId);
    const caller = await this.resolveCallerContext(account.id, user);

    const email = dto.email.trim().toLowerCase();
    const role = await this.prisma.vendorRole.findUnique({
      where: { id: dto.vendorRoleId },
    });
    if (!role || role.vendorAccountId !== account.id) {
      throw new BadRequestException('Selected vendor role does not exist.');
    }
    if (role.slug === 'owner') {
      throw new ForbiddenException(
        'Cannot invite a user with the Owner role.',
      );
    }
    this.assertPrivilegeCeiling(caller, role.permissions);

    const branchScope = dto.branchScope ?? VendorBranchScope.ALL_BRANCHES;
    const locationIds = dto.locationIds ?? [];
    if (branchScope === VendorBranchScope.ASSIGNED_BRANCHES) {
      if (locationIds.length === 0) {
        throw new BadRequestException(
          'At least one branch must be selected for ASSIGNED_BRANCHES scope.',
        );
      }
      await this.validateLocationIds(account.id, locationIds);
    }

    const businessScope =
      dto.businessScope ?? VendorBusinessScope.ASSIGNED_BUSINESSES;
    const profileIds = dto.profileIds ?? [];
    if (
      businessScope === VendorBusinessScope.ASSIGNED_BUSINESSES &&
      profileIds.length > 0
    ) {
      await this.validateProfileIds(account.id, profileIds);
    }

    const existing = await this.prisma.vendorEmployee.findUnique({
      where: {
        vendorAccountId_email: { vendorAccountId: account.id, email },
      },
    });
    if (existing && existing.status !== VendorEmployeeStatus.DEACTIVATED) {
      throw new ConflictException(
        `An employee or pending invitation already exists for ${email}.`,
      );
    }

    const rawToken = randomBytes(32).toString('hex');
    const inviteTokenHash = this.hashInviteToken(rawToken);
    const inviteExpiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);

    const saved = await this.prisma.$transaction(async (tx) => {
      const emp = existing
        ? await tx.vendorEmployee.update({
            where: { id: existing.id },
            data: {
              firstName: dto.firstName?.trim() || existing.firstName,
              lastName: dto.lastName?.trim() || existing.lastName,
              vendorRoleId: role.id,
              status: VendorEmployeeStatus.INVITED,
              branchScope,
              businessScope,
              invitedByUserId: user.id,
              inviteTokenHash,
              inviteExpiresAt,
              invitationMessage: dto.invitationMessage?.trim() || null,
              deactivatedAt: null,
              deactivatedReason: null,
            },
          })
        : await tx.vendorEmployee.create({
            data: {
              vendorAccountId: account.id,
              vendorRoleId: role.id,
              email,
              firstName: dto.firstName?.trim() || null,
              lastName: dto.lastName?.trim() || null,
              status: VendorEmployeeStatus.INVITED,
              isOwner: false,
              branchScope,
              businessScope,
              invitedByUserId: user.id,
              inviteTokenHash,
              inviteExpiresAt,
              invitationMessage: dto.invitationMessage?.trim() || null,
            },
          });

      await tx.vendorEmployeeBranch.deleteMany({
        where: { vendorEmployeeId: emp.id },
      });
      if (
        branchScope === VendorBranchScope.ASSIGNED_BRANCHES &&
        locationIds.length > 0
      ) {
        await tx.vendorEmployeeBranch.createMany({
          data: locationIds.map((locationId) => ({
            vendorEmployeeId: emp.id,
            locationId,
          })),
        });
      }

      await tx.vendorEmployeeBusiness.deleteMany({
        where: { vendorEmployeeId: emp.id },
      });
      if (
        businessScope === VendorBusinessScope.ASSIGNED_BUSINESSES &&
        profileIds.length > 0
      ) {
        await tx.vendorEmployeeBusiness.createMany({
          data: profileIds.map((profileId) => ({
            vendorEmployeeId: emp.id,
            profileId,
          })),
        });
      }

      await tx.auditLog.create({
        data: {
          actorId: user.id,
          actorType: ActorType.USER,
          action: 'vendor.employee.invite',
          resourceType: 'VendorEmployee',
          resourceId: emp.id,
          changes: {
            vendorAccountId: account.id,
            email,
            roleId: role.id,
            branchScope,
            locationIds,
          },
        },
      });

      return emp;
    });

    const { inviteTokenHash: _h, ...safe } = saved;
    return { employee: safe, inviteToken: rawToken };
  }

  async resendInvitation(user: AuthenticatedOrgUser, employeeId: string) {
    const account = await this.resolveVendorAccount(user);
    const emp = await this.prisma.vendorEmployee.findUnique({
      where: { id: employeeId },
    });
    if (!emp || emp.vendorAccountId !== account.id) {
      throw new NotFoundException('Vendor employee not found.');
    }
    if (emp.status !== VendorEmployeeStatus.INVITED) {
      throw new BadRequestException(
        'Only pending invitations can be resent.',
      );
    }

    const rawToken = randomBytes(32).toString('hex');
    const inviteTokenHash = this.hashInviteToken(rawToken);
    const inviteExpiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);

    const updated = await this.prisma.vendorEmployee.update({
      where: { id: emp.id },
      data: { inviteTokenHash, inviteExpiresAt },
    });

    await this.prisma.auditLog.create({
      data: {
        actorId: user.id,
        actorType: ActorType.USER,
        action: 'vendor.employee.invite_resend',
        resourceType: 'VendorEmployee',
        resourceId: emp.id,
        changes: { vendorAccountId: account.id, email: emp.email },
      },
    });

    const { inviteTokenHash: _h, ...safe } = updated;
    return { employee: safe, inviteToken: rawToken };
  }

  async revokeInvitation(user: AuthenticatedOrgUser, employeeId: string) {
    const account = await this.resolveVendorAccount(user);
    const emp = await this.prisma.vendorEmployee.findUnique({
      where: { id: employeeId },
    });
    if (!emp || emp.vendorAccountId !== account.id) {
      throw new NotFoundException('Vendor employee not found.');
    }
    if (emp.status !== VendorEmployeeStatus.INVITED) {
      throw new BadRequestException(
        'Only pending invitations can be revoked.',
      );
    }

    const updated = await this.prisma.vendorEmployee.update({
      where: { id: emp.id },
      data: {
        status: VendorEmployeeStatus.DEACTIVATED,
        inviteTokenHash: null,
        inviteExpiresAt: null,
        deactivatedAt: new Date(),
        deactivatedReason: 'Invitation revoked',
      },
    });

    await this.prisma.auditLog.create({
      data: {
        actorId: user.id,
        actorType: ActorType.USER,
        action: 'vendor.employee.invite_revoke',
        resourceType: 'VendorEmployee',
        resourceId: emp.id,
        changes: { vendorAccountId: account.id, email: emp.email },
      },
    });

    const { inviteTokenHash: _h, ...safe } = updated;
    return safe;
  }

  async acceptInvitation(user: AuthenticatedOrgUser, token: string) {
    if (!user?.id || !user?.email) {
      throw new ForbiddenException('Authenticated user is required.');
    }
    const tokenHash = this.hashInviteToken(token);
    const invite = await this.prisma.vendorEmployee.findUnique({
      where: { inviteTokenHash: tokenHash },
      include: {
        vendorAccount: { select: { id: true, organizationId: true } },
        vendorRole: { select: { id: true, permissions: true } },
      },
    });

    if (!invite || invite.status !== VendorEmployeeStatus.INVITED) {
      throw new BadRequestException('Invalid or already used invitation token.');
    }
    if (!invite.inviteExpiresAt || invite.inviteExpiresAt <= new Date()) {
      throw new BadRequestException('Invitation token has expired.');
    }
    if (invite.email.toLowerCase() !== user.email.toLowerCase()) {
      throw new ForbiddenException(
        'This invitation was issued for a different email address.',
      );
    }

    const updated = await this.prisma.$transaction(async (tx) => {
      const orgStaff = await tx.orgStaff.upsert({
        where: {
          userId_organizationId: {
            userId: user.id,
            organizationId: invite.vendorAccount.organizationId,
          },
        },
        update: {
          role: UserRole.ORG_STAFF,
          permissions: invite.vendorRole.permissions,
          deletedAt: null,
        },
        create: {
          userId: user.id,
          organizationId: invite.vendorAccount.organizationId,
          role: UserRole.ORG_STAFF,
          permissions: invite.vendorRole.permissions,
        },
      });

      const saved = await tx.vendorEmployee.update({
        where: { id: invite.id },
        data: {
          userId: user.id,
          orgStaffId: orgStaff.id,
          status: VendorEmployeeStatus.ACTIVE,
          acceptedAt: new Date(),
          inviteTokenHash: null,
          inviteExpiresAt: null,
          lastLoginAt: new Date(),
          lastActiveAt: new Date(),
        },
      });

      await tx.auditLog.create({
        data: {
          actorId: user.id,
          actorType: ActorType.USER,
          action: 'vendor.employee.invite_accept',
          resourceType: 'VendorEmployee',
          resourceId: saved.id,
          changes: {
            vendorAccountId: invite.vendorAccountId,
            organizationId: invite.vendorAccount.organizationId,
          },
        },
      });

      return saved;
    });

    const { inviteTokenHash: _h, ...safe } = updated;
    return safe;
  }

  async updateEmployee(
    user: AuthenticatedOrgUser,
    employeeId: string,
    dto: UpdateVendorEmployeeDto,
  ) {
    const account = await this.resolveVendorAccount(user);
    const caller = await this.resolveCallerContext(account.id, user);

    const emp = await this.prisma.vendorEmployee.findUnique({
      where: { id: employeeId },
    });
    if (!emp || emp.vendorAccountId !== account.id) {
      throw new NotFoundException('Vendor employee not found.');
    }
    if (emp.isOwner) {
      throw new ForbiddenException(
        'Vendor owner role and ownership cannot be modified by employee management.',
      );
    }
    if (emp.userId === user.id && !caller.isOwner) {
      throw new ForbiddenException(
        'Employees cannot modify their own role or permissions.',
      );
    }

    let nextPermissions: string[] | undefined;
    if (dto.vendorRoleId) {
      const role = await this.prisma.vendorRole.findUnique({
        where: { id: dto.vendorRoleId },
      });
      if (!role || role.vendorAccountId !== account.id) {
        throw new BadRequestException('Selected vendor role does not exist.');
      }
      if (role.slug === 'owner') {
        throw new ForbiddenException(
          'Cannot assign Owner role through employee management.',
        );
      }
      this.assertPrivilegeCeiling(caller, role.permissions);
      nextPermissions = role.permissions;
    }

    const nextScope = dto.branchScope ?? emp.branchScope;
    if (
      nextScope === VendorBranchScope.ASSIGNED_BRANCHES &&
      dto.locationIds !== undefined
    ) {
      if (dto.locationIds.length === 0) {
        throw new BadRequestException(
          'At least one branch must be assigned for ASSIGNED_BRANCHES scope.',
        );
      }
      await this.validateLocationIds(account.id, dto.locationIds);
    }

    const nextBusinessScope =
      dto.businessScope ??
      (dto.profileIds !== undefined
        ? VendorBusinessScope.ASSIGNED_BUSINESSES
        : emp.businessScope);
    if (
      nextBusinessScope === VendorBusinessScope.ASSIGNED_BUSINESSES &&
      dto.profileIds !== undefined &&
      dto.profileIds.length > 0
    ) {
      await this.validateProfileIds(account.id, dto.profileIds);
    }

    const updated = await this.prisma.$transaction(async (tx) => {
      const saved = await tx.vendorEmployee.update({
        where: { id: emp.id },
        data: {
          ...(dto.firstName !== undefined
            ? { firstName: dto.firstName.trim() || null }
            : {}),
          ...(dto.lastName !== undefined
            ? { lastName: dto.lastName.trim() || null }
            : {}),
          ...(dto.vendorRoleId ? { vendorRoleId: dto.vendorRoleId } : {}),
          ...(dto.branchScope ? { branchScope: dto.branchScope } : {}),
          ...(dto.businessScope || dto.profileIds !== undefined
            ? { businessScope: nextBusinessScope }
            : {}),
        },
      });

      if (dto.locationIds !== undefined) {
        await tx.vendorEmployeeBranch.deleteMany({
          where: { vendorEmployeeId: emp.id },
        });
        if (
          nextScope === VendorBranchScope.ASSIGNED_BRANCHES &&
          dto.locationIds.length > 0
        ) {
          await tx.vendorEmployeeBranch.createMany({
            data: dto.locationIds.map((locationId) => ({
              vendorEmployeeId: emp.id,
              locationId,
            })),
          });
        }
      }

      if (dto.profileIds !== undefined || dto.businessScope === VendorBusinessScope.ALL_BUSINESSES) {
        await tx.vendorEmployeeBusiness.deleteMany({
          where: { vendorEmployeeId: emp.id },
        });
        if (
          nextBusinessScope === VendorBusinessScope.ASSIGNED_BUSINESSES &&
          dto.profileIds &&
          dto.profileIds.length > 0
        ) {
          await tx.vendorEmployeeBusiness.createMany({
            data: dto.profileIds.map((profileId) => ({
              vendorEmployeeId: emp.id,
              profileId,
            })),
          });
        }
      }

      if (nextPermissions && emp.orgStaffId) {
        await tx.orgStaff.update({
          where: { id: emp.orgStaffId },
          data: { permissions: nextPermissions },
        });
      }

      if (
        (dto.vendorRoleId ||
          dto.branchScope ||
          dto.locationIds ||
          dto.businessScope ||
          dto.profileIds !== undefined) &&
        emp.userId
      ) {
        await tx.session.updateMany({
          where: { userId: emp.userId, isRevoked: false },
          data: { isRevoked: true },
        });
      }

      await tx.auditLog.create({
        data: {
          actorId: user.id,
          actorType: ActorType.USER,
          action: 'vendor.employee.update',
          resourceType: 'VendorEmployee',
          resourceId: saved.id,
          changes: {
            vendorAccountId: account.id,
            vendorRoleId: saved.vendorRoleId,
            branchScope: saved.branchScope,
          },
        },
      });

      return saved;
    });

    const { inviteTokenHash: _h, ...safe } = updated;
    return safe;
  }

  async deactivateEmployee(
    user: AuthenticatedOrgUser,
    employeeId: string,
    reason?: string,
  ) {
    const account = await this.resolveVendorAccount(user);
    const emp = await this.prisma.vendorEmployee.findUnique({
      where: { id: employeeId },
    });
    if (!emp || emp.vendorAccountId !== account.id) {
      throw new NotFoundException('Vendor employee not found.');
    }
    if (emp.isOwner) {
      throw new ForbiddenException('The Vendor Owner cannot be deactivated.');
    }
    if (emp.userId === user.id) {
      throw new ForbiddenException('You cannot deactivate your own membership.');
    }

    const now = new Date();
    const updated = await this.prisma.$transaction(async (tx) => {
      const saved = await tx.vendorEmployee.update({
        where: { id: emp.id },
        data: {
          status: VendorEmployeeStatus.DEACTIVATED,
          deactivatedAt: now,
          deactivatedReason: reason?.trim() || null,
          inviteTokenHash: null,
          inviteExpiresAt: null,
        },
      });

      if (emp.orgStaffId) {
        await tx.orgStaff.update({
          where: { id: emp.orgStaffId },
          data: { deletedAt: now },
        });
      }

      if (emp.userId) {
        await tx.session.updateMany({
          where: { userId: emp.userId, isRevoked: false },
          data: { isRevoked: true },
        });
      }

      await tx.auditLog.create({
        data: {
          actorId: user.id,
          actorType: ActorType.USER,
          action: 'vendor.employee.deactivate',
          resourceType: 'VendorEmployee',
          resourceId: saved.id,
          changes: {
            vendorAccountId: account.id,
            email: emp.email,
            reason: reason?.trim() || null,
          },
        },
      });

      return saved;
    });

    const { inviteTokenHash: _h, ...safe } = updated;
    return safe;
  }

  async activateEmployee(user: AuthenticatedOrgUser, employeeId: string) {
    const account = await this.resolveVendorAccount(user);
    const emp = await this.prisma.vendorEmployee.findUnique({
      where: { id: employeeId },
      include: { vendorRole: { select: { permissions: true } } },
    });
    if (!emp || emp.vendorAccountId !== account.id) {
      throw new NotFoundException('Vendor employee not found.');
    }
    if (!emp.userId) {
      throw new BadRequestException(
        'Cannot activate an employee who has not accepted an invitation.',
      );
    }

    const updated = await this.prisma.$transaction(async (tx) => {
      const saved = await tx.vendorEmployee.update({
        where: { id: emp.id },
        data: {
          status: VendorEmployeeStatus.ACTIVE,
          deactivatedAt: null,
          deactivatedReason: null,
        },
      });

      if (emp.orgStaffId) {
        await tx.orgStaff.update({
          where: { id: emp.orgStaffId },
          data: {
            deletedAt: null,
            permissions: emp.vendorRole.permissions,
          },
        });
      }

      await tx.auditLog.create({
        data: {
          actorId: user.id,
          actorType: ActorType.USER,
          action: 'vendor.employee.activate',
          resourceType: 'VendorEmployee',
          resourceId: saved.id,
          changes: { vendorAccountId: account.id, email: emp.email },
        },
      });

      return saved;
    });

    const { inviteTokenHash: _h, ...safe } = updated;
    return safe;
  }

  // ==================== ACTIVITY LOGS ====================

  async listActivityLogs(user: AuthenticatedOrgUser) {
    const account = await this.resolveVendorAccount(user);

    const [employees, roles] = await Promise.all([
      this.prisma.vendorEmployee.findMany({
        where: { vendorAccountId: account.id },
        select: { id: true, userId: true },
      }),
      this.prisma.vendorRole.findMany({
        where: { vendorAccountId: account.id },
        select: { id: true },
      }),
    ]);

    const resourceIds = [
      account.id,
      ...employees.map((e) => e.id),
      ...roles.map((r) => r.id),
    ];

    const logs = await this.prisma.auditLog.findMany({
      where: {
        OR: [
          { resourceId: { in: resourceIds } },
          {
            action: { startsWith: 'vendor.' },
            actorId: {
              in: employees
                .map((e) => e.userId)
                .filter((id): id is string => Boolean(id)),
            },
          },
        ],
      },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });

    const actorIds = Array.from(
      new Set(
        logs
          .map((l) => l.actorId)
          .filter((id): id is string => Boolean(id)),
      ),
    );

    const actors =
      actorIds.length > 0
        ? await this.prisma.user.findMany({
            where: { id: { in: actorIds } },
            select: {
              id: true,
              firstName: true,
              lastName: true,
              email: true,
              deletedAt: true,
            },
          })
        : [];

    const actorNameById = new Map<string, string>();
    for (const actor of actors) {
      if (actor.deletedAt) {
        actorNameById.set(actor.id, 'Unknown User');
        continue;
      }
      const displayName =
        [actor.firstName, actor.lastName].filter(Boolean).join(' ').trim() ||
        actor.email?.trim() ||
        'Unknown User';
      actorNameById.set(actor.id, displayName);
    }

    const items = logs.map(({ actorId, ...rest }) => ({
      ...rest,
      actorName: actorId ? (actorNameById.get(actorId) ?? 'Unknown User') : 'Unknown User',
    }));

    return { items, total: items.length };
  }
}
