import {
  Injectable,
  ForbiddenException,
  NotFoundException,
  ConflictException,
  Optional,
} from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { AuthService } from '../../auth/services/auth.service';
import { UserRole, AccountStatus } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import * as crypto from 'crypto';
import { UsageCounterService } from '../../subscriptions/services/usage-counter.service';

@Injectable()
export class EmployeesService {
  constructor(
    private prisma: PrismaService,
    private authService: AuthService,
    @Optional() private usageCounterService?: UsageCounterService,
  ) {}

  async createEmployee(
    organizationId: string,
    requesterUserId: string,
    data: any,
  ) {
    const { email, firstName, lastName, role, branchId, branchIds } = data;

    // Check if email is already in use
    const existingUser = await this.prisma.user.findUnique({
      where: { email: email.toLowerCase() },
    });

    if (existingUser) {
      throw new ConflictException('Email already in use.');
    }

    // Determine the list of branch IDs to assign
    const branchesToAssign = branchIds ? branchIds : branchId ? [branchId] : [];

    // Verify branches belong to organization
    if (branchesToAssign.length > 0) {
      const branches = await this.prisma.retailBranch.findMany({
        where: { id: { in: branchesToAssign } },
      });
      if (
        branches.length !== branchesToAssign.length ||
        branches.some((b) => b.organizationId !== organizationId)
      ) {
        throw new ForbiddenException('Invalid branch assignment');
      }
    }

    // Generate random secure password for the new employee
    const randomPassword = crypto.randomBytes(32).toString('hex');
    const hashedPassword = await bcrypt.hash(randomPassword, 10);

    const result = await this.prisma.$transaction(async (tx) => {
      if (this.usageCounterService) {
        await this.usageCounterService.enforceAndIncrementInTransaction(
          tx,
          organizationId,
          'RETAIL_EMPLOYEES',
          1,
        );
      }

      const user = await tx.user.create({
        data: {
          email: email.toLowerCase(),
          password: hashedPassword,
          firstName,
          lastName: lastName || firstName,
          role: UserRole.ORG_STAFF, // Map employee to ORG_STAFF globally
          accountStatus: AccountStatus.PENDING_VERIFICATION,
        },
      });

      // Enforce permission granting rules
      let finalRole: UserRole = UserRole.ORG_STAFF;
      let finalPermissions: string[] = [];

      if (role || (data.permissions && data.permissions.length > 0)) {
        const requesterStaff = await tx.orgStaff.findUnique({
          where: {
            userId_organizationId: { userId: requesterUserId, organizationId },
          },
        });

        if (!requesterStaff || requesterStaff.deletedAt) {
          throw new ForbiddenException('Requester not found');
        }

        const isActiveOrgAdmin = requesterStaff.role === UserRole.ADMIN;
        const hasWildcardPerm = Boolean(
          requesterStaff.permissions?.includes('*'),
        );

        if (!isActiveOrgAdmin) {
          if (role && role === 'ADMIN') {
            throw new ForbiddenException(
              'Only ADMIN can create ADMIN employees',
            );
          }
          if (!hasWildcardPerm && data.permissions && data.permissions.length > 0) {
            const requesterPerms = requesterStaff.permissions || [];
            const unauthorizedChanges = data.permissions.some(
              (p: string) => !requesterPerms.includes(p),
            );
            if (unauthorizedChanges) {
              throw new ForbiddenException(
                'You can only grant permissions that you possess',
              );
            }
          }
        }

        finalRole = role === 'ADMIN' ? UserRole.ADMIN : UserRole.ORG_STAFF;
        finalPermissions = data.permissions || [];
      }

      if (
        finalRole === UserRole.ADMIN &&
        typeof (tx as any).$queryRaw === 'function'
      ) {
        await tx.$queryRaw`SELECT id FROM "Organization" WHERE id = ${organizationId} FOR UPDATE`;
      }

      const orgStaff = await tx.orgStaff.create({
        data: {
          userId: user.id,
          organizationId,
          retailBranchId:
            branchesToAssign.length > 0 ? branchesToAssign[0] : null, // legacy fallback
          role: finalRole,
          permissions: finalPermissions,
          branches: {
            create: branchesToAssign.map((id: string) => ({ branchId: id })),
          },
        },
      });

      return { user, orgStaff };
    });

    // Trigger forgot password so they get an email to set their actual password
    try {
      await this.authService.forgotPassword({ email: email.toLowerCase() });
    } catch (error) {
      console.error('Failed to send welcome email to new employee:', error);
      // We don't fail the creation, but log the error
    }

    // Omit sensitive data
    const { password, ...userWithoutPassword } = result.user;
    return { ...userWithoutPassword, orgStaff: result.orgStaff };
  }

  async listEmployees(organizationId: string) {
    return this.prisma.orgStaff.findMany({
      where: { organizationId, user: { deletedAt: null } },
      include: {
        user: {
          select: {
            id: true,
            email: true,
            firstName: true,
            lastName: true,
            accountStatus: true,
          },
        },
        retailBranch: {
          select: {
            id: true,
            name: true,
          },
        },
        branches: {
          include: {
            branch: {
              select: { id: true, name: true },
            },
          },
        },
      },
    });
  }

  async getEmployee(organizationId: string, employeeId: string) {
    const employee = await this.prisma.orgStaff.findUnique({
      where: { id: employeeId },
      include: {
        user: {
          select: {
            id: true,
            email: true,
            firstName: true,
            lastName: true,
            accountStatus: true,
          },
        },
        retailBranch: {
          select: {
            id: true,
            name: true,
          },
        },
        branches: {
          include: {
            branch: {
              select: { id: true, name: true },
            },
          },
        },
      },
    });

    if (!employee) {
      throw new NotFoundException('Employee not found');
    }

    if (employee.organizationId !== organizationId) {
      throw new ForbiddenException('Access denied');
    }

    return employee;
  }

  async updateEmployee(
    organizationId: string,
    requesterUserId: string,
    employeeId: string,
    data: any,
  ) {
    const employee = await this.getEmployee(organizationId, employeeId);

    const { branchId, branchIds, role, accountStatus, permissions } = data;

    const branchesToAssign =
      branchIds !== undefined
        ? branchIds
        : branchId !== undefined
          ? branchId
            ? [branchId]
            : []
          : undefined;

    if (branchesToAssign) {
      const branches = await this.prisma.retailBranch.findMany({
        where: { id: { in: branchesToAssign } },
      });
      if (
        branches.length !== branchesToAssign.length ||
        branches.some((b) => b.organizationId !== organizationId)
      ) {
        throw new ForbiddenException('Invalid branch assignment');
      }
    }

    return this.prisma.$transaction(async (tx) => {
      let finalRole = employee.role;
      let finalPermissions = employee.permissions;

      if (role !== undefined || permissions !== undefined) {
        if (employee.userId === requesterUserId) {
          throw new ForbiddenException(
            'Cannot modify your own role or permissions',
          );
        }

        const requesterStaff = await tx.orgStaff.findUnique({
          where: {
            userId_organizationId: { userId: requesterUserId, organizationId },
          },
        });

        if (!requesterStaff || requesterStaff.deletedAt) {
          throw new ForbiddenException('Requester not found');
        }

        const isActiveOrgAdmin = requesterStaff.role === UserRole.ADMIN;
        const hasWildcardPerm = Boolean(
          requesterStaff.permissions?.includes('*'),
        );

        if (!isActiveOrgAdmin) {
          if (role !== undefined && role !== employee.role) {
            throw new ForbiddenException(
              'Only ADMIN can modify employee roles',
            );
          }
          if (!hasWildcardPerm && permissions !== undefined) {
            const requesterPerms = requesterStaff.permissions || [];
            const addedPerms = permissions.filter(
              (p: string) => !employee.permissions.includes(p),
            );
            const removedPerms = employee.permissions.filter(
              (p: string) => !permissions.includes(p),
            );
            const unauthorizedChanges = [...addedPerms, ...removedPerms].some(
              (p: string) => !requesterPerms.includes(p),
            );
            if (unauthorizedChanges) {
              throw new ForbiddenException(
                'You can only manage permissions that you possess',
              );
            }
          }
        }

        if (role !== undefined) finalRole = role;
        if (permissions !== undefined) finalPermissions = permissions;
      }

      if (
        finalRole === UserRole.ADMIN &&
        employee.role !== UserRole.ADMIN &&
        typeof (tx as any).$queryRaw === 'function'
      ) {
        await tx.$queryRaw`SELECT id FROM "Organization" WHERE id = ${organizationId} FOR UPDATE`;
      }

      // Update OrgStaff
      const updatedStaff = await tx.orgStaff.update({
        where: { id: employeeId },
        data: {
          retailBranchId: branchesToAssign
            ? branchesToAssign.length > 0
              ? branchesToAssign[0]
              : null
            : employee.retailBranchId,
          role: finalRole,
          permissions: finalPermissions,
        },
      });

      if (branchesToAssign) {
        await tx.orgStaffBranch.deleteMany({ where: { staffId: employeeId } });
        if (branchesToAssign.length > 0) {
          await tx.orgStaffBranch.createMany({
            data: branchesToAssign.map((bId: string) => ({
              staffId: employeeId,
              branchId: bId,
            })),
          });
        }
      }

      // Update User if needed (like accountStatus)
      if (accountStatus) {
        if (this.usageCounterService) {
          const lockedUsers = await tx.$queryRaw<
            Array<{ accountStatus: AccountStatus }>
          >`
            SELECT "accountStatus" FROM "User"
            WHERE id = ${employee.userId}
            FOR UPDATE
          `;
          const prevStatus =
            lockedUsers[0]?.accountStatus ?? employee.user?.accountStatus;

          if (
            prevStatus !== AccountStatus.DEACTIVATED &&
            accountStatus === AccountStatus.DEACTIVATED
          ) {
            await this.usageCounterService.decrementCounterInTransaction(
              tx,
              organizationId,
              'RETAIL_EMPLOYEES',
              1,
            );
          } else if (
            prevStatus === AccountStatus.DEACTIVATED &&
            accountStatus !== AccountStatus.DEACTIVATED
          ) {
            await this.usageCounterService.enforceAndIncrementInTransaction(
              tx,
              organizationId,
              'RETAIL_EMPLOYEES',
              1,
            );
          }
        }

        await tx.user.update({
          where: { id: employee.userId },
          data: { accountStatus },
        });
      }

      return updatedStaff;
    });
  }

  async deactivateEmployee(organizationId: string, employeeId: string) {
    const employee = await this.getEmployee(organizationId, employeeId);

    if (
      this.usageCounterService &&
      typeof this.prisma.$transaction === 'function'
    ) {
      await this.prisma.$transaction(async (tx) => {
        const lockedUsers = await tx.$queryRaw<
          Array<{ accountStatus: AccountStatus }>
        >`
          SELECT "accountStatus" FROM "User"
          WHERE id = ${employee.userId}
          FOR UPDATE
        `;
        const prevStatus =
          lockedUsers[0]?.accountStatus ?? employee.user?.accountStatus;

        await tx.user.update({
          where: { id: employee.userId },
          data: { accountStatus: AccountStatus.DEACTIVATED },
        });
        if (prevStatus !== AccountStatus.DEACTIVATED) {
          await this.usageCounterService!.decrementCounterInTransaction(
            tx,
            organizationId,
            'RETAIL_EMPLOYEES',
            1,
          );
        }
      });
    } else {
      await this.prisma.user.update({
        where: { id: employee.userId },
        data: {
          accountStatus: AccountStatus.DEACTIVATED,
        },
      });
    }

    return { success: true, message: 'Employee deactivated' };
  }
}
