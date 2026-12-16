import {
  Injectable,
  NotFoundException,
  BadRequestException,
  ConflictException,
  ForbiddenException,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { ApplicationsService } from '../applications/applications.service';
import { AccountStatus, ActorType, OrgStatus, UserRole } from '@prisma/client';
import { BootstrapOrganizationAdminDto } from './dto/bootstrap-org-admin.dto';
import { NotificationsService } from '../notifications/notifications.service';
import { PropertyWhatsAppService } from '../properties/core/property-whatsapp.service';
import { PropertyEmailService } from '../properties/core/property-email.service';

@Injectable()
export class AdminService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly applicationsService: ApplicationsService,
    private readonly notificationsService: NotificationsService,
    private readonly propertyWhatsAppService: PropertyWhatsAppService,
    private readonly propertyEmailService: PropertyEmailService,
  ) {}

  private async notifyOrgAdminsPropertyStatus(
    propertyId: string,
    propertyName: string,
    newStatus: string,
  ) {
    try {
      const property = await this.prisma.property.findUnique({
        where: { id: propertyId },
        select: { organizationId: true },
      });
      if (!property) return;

      const admins = await this.prisma.orgStaff.findMany({
        where: { organizationId: property.organizationId, role: 'ADMIN' },
        select: { userId: true },
      });

      for (const admin of admins) {
        this.notificationsService
          .createNotification({
            recipientId: admin.userId,
            type: 'PROPERTY_STATUS_CHANGED',
            title: 'Property Status Update',
            body: `Your property "${propertyName}" status has been updated to ${newStatus}.`,
            actionUrl: `/dashboard/properties/${propertyId}`,
          })
          .catch((err) =>
            console.error('Failed to dispatch property notification', err),
          );
      }
    } catch (e) {
      console.error('Error notifying org admins of property status', e);
    }
  }

  async getPendingProperties() {
    return this.prisma.property.findMany({
      where: { status: 'PENDING_APPROVAL' },
      include: {
        organization: { select: { name: true, abn: true, status: true } },
        suburb: { select: { name: true, city: { select: { name: true } } } },
        media: { orderBy: { displayOrder: 'asc' }, take: 1 },
      },
      orderBy: { updatedAt: 'desc' },
    });
  }

  async getActiveProperties() {
    return this.prisma.property.findMany({
      where: { status: { in: ['PUBLISHED', 'UNLISTED'] } },
      include: {
        organization: { select: { name: true, abn: true, status: true } },
        suburb: { select: { name: true, city: { select: { name: true } } } },
        media: { orderBy: { displayOrder: 'asc' }, take: 1 },
      },
      orderBy: { updatedAt: 'desc' },
    });
  }

  async getPropertyDetails(id: string) {
    const property = await this.prisma.property.findUnique({
      where: { id },
      include: {
        organization: { select: { name: true, abn: true, status: true } },
        suburb: { select: { name: true, city: { select: { name: true } } } },
        media: { orderBy: { displayOrder: 'asc' } },
        roomTypes: {
          include: {
            availabilityCalendar: {
              where: { date: { gte: new Date() } },
              orderBy: { date: 'asc' },
            },
            pricingHistory: { orderBy: { effectiveFrom: 'desc' }, take: 1 },
          },
        },
      },
    });

    if (!property) throw new NotFoundException('Property not found');
    return property;
  }

  async approveProperty(id: string, adminId: string) {
    const property = await this.prisma.property.findUnique({ where: { id } });
    if (!property) throw new NotFoundException('Property not found');
    if (property.status !== 'PENDING_APPROVAL') {
      throw new BadRequestException(
        'Only PENDING_APPROVAL properties can be approved.',
      );
    }

    const updated = await this.prisma.property.update({
      where: { id },
      data: { status: 'PUBLISHED' },
    });

    await this.prisma.propertyVersion.create({
      data: {
        propertyId: id,
        versionNum:
          (await this.prisma.propertyVersion.count({
            where: { propertyId: id },
          })) + 1,
        payload: updated as any,
        changes: {
          action: 'APPROVE',
          previousStatus: 'PENDING_APPROVAL',
          newStatus: 'PUBLISHED',
        },
        authorId: adminId,
      },
    });

    this.notifyOrgAdminsPropertyStatus(updated.id, updated.name, 'PUBLISHED');

    this.propertyWhatsAppService
      .notifyListingConfirmed({
        propertyId: updated.id,
        propertyName: updated.name,
      })
      .catch((err) =>
        console.error('Failed to dispatch WA listing confirmed', err),
      );

    this.propertyEmailService
      .notifyListingConfirmed({
        propertyId: updated.id,
        propertyName: updated.name,
      })
      .catch((err) =>
        console.error('Failed to dispatch Email listing confirmed', err),
      );

    return updated;
  }

  async rejectProperty(id: string, adminId: string, reason?: string) {
    const property = await this.prisma.property.findUnique({ where: { id } });
    if (!property) throw new NotFoundException('Property not found');
    if (property.status !== 'PENDING_APPROVAL') {
      throw new BadRequestException(
        'Only PENDING_APPROVAL properties can be rejected.',
      );
    }

    const updated = await this.prisma.property.update({
      where: { id },
      data: { status: 'DRAFT' },
    });

    await this.prisma.propertyVersion.create({
      data: {
        propertyId: id,
        versionNum:
          (await this.prisma.propertyVersion.count({
            where: { propertyId: id },
          })) + 1,
        payload: updated as any,
        changes: {
          action: 'REJECT',
          previousStatus: 'PENDING_APPROVAL',
          newStatus: 'DRAFT',
          reason,
        },
        authorId: adminId,
      },
    });

    this.notifyOrgAdminsPropertyStatus(
      updated.id,
      updated.name,
      'DRAFT (Rejected)',
    );

    return updated;
  }

  async unpublishProperty(id: string, adminId: string) {
    const property = await this.prisma.property.findUnique({ where: { id } });
    if (!property) throw new NotFoundException('Property not found');
    if (property.status !== 'PUBLISHED') {
      throw new BadRequestException(
        'Only PUBLISHED properties can be unpublished.',
      );
    }

    const updated = await this.prisma.property.update({
      where: { id },
      data: { status: 'UNLISTED' },
    });

    await this.applicationsService.cancelPropertyApplications(id);

    await this.prisma.propertyVersion.create({
      data: {
        propertyId: id,
        versionNum:
          (await this.prisma.propertyVersion.count({
            where: { propertyId: id },
          })) + 1,
        payload: updated as any,
        changes: {
          action: 'UNPUBLISH',
          previousStatus: 'PUBLISHED',
          newStatus: 'UNLISTED',
        },
        authorId: adminId,
      },
    });

    this.notifyOrgAdminsPropertyStatus(updated.id, updated.name, 'UNLISTED');

    return updated;
  }

  async republishProperty(id: string, adminId: string) {
    const property = await this.prisma.property.findUnique({ where: { id } });
    if (!property) throw new NotFoundException('Property not found');
    if (property.status !== 'UNLISTED') {
      throw new BadRequestException(
        'Only UNLISTED properties can be republished.',
      );
    }

    const updated = await this.prisma.property.update({
      where: { id },
      data: { status: 'PUBLISHED' },
    });

    await this.prisma.propertyVersion.create({
      data: {
        propertyId: id,
        versionNum:
          (await this.prisma.propertyVersion.count({
            where: { propertyId: id },
          })) + 1,
        payload: updated as any,
        changes: {
          action: 'REPUBLISH',
          previousStatus: 'UNLISTED',
          newStatus: 'PUBLISHED',
        },
        authorId: adminId,
      },
    });

    this.notifyOrgAdminsPropertyStatus(updated.id, updated.name, 'PUBLISHED');

    this.propertyWhatsAppService
      .notifyListingConfirmed({
        propertyId: updated.id,
        propertyName: updated.name,
      })
      .catch((err) =>
        console.error('Failed to dispatch WA listing confirmed', err),
      );

    this.propertyEmailService
      .notifyListingConfirmed({
        propertyId: updated.id,
        propertyName: updated.name,
      })
      .catch((err) =>
        console.error('Failed to dispatch Email listing confirmed', err),
      );

    return updated;
  }

  async updatePropertyVerificationStatus(
    propertyId: string,
    status: any,
    adminId: string,
  ) {
    const property = await this.prisma.property.findUnique({
      where: { id: propertyId },
      include: { organization: true },
    });

    if (!property) {
      throw new NotFoundException('Property not found');
    }

    if (!['PENDING', 'VERIFIED', 'REJECTED', 'SUSPENDED'].includes(status)) {
      throw new BadRequestException('Invalid verification status');
    }

    const updatedProperty = await this.prisma.property.update({
      where: { id: propertyId },
      data: { verificationStatus: status },
    });

    this.notifyOrgAdminsPropertyStatus(
      updatedProperty.id,
      updatedProperty.name,
      `Verification: ${status}`,
    );

    return updatedProperty;
  }

  // ─── User Management ──────────────────────────────────────────────────────

  async getUsers(search?: string, page = 1, limit = 30) {
    const skip = (page - 1) * limit;

    const where: any = {};
    if (search) {
      where.OR = [
        { firstName: { contains: search, mode: 'insensitive' } },
        { lastName: { contains: search, mode: 'insensitive' } },
        { email: { contains: search, mode: 'insensitive' } },
      ];
    }

    const [users, total] = await Promise.all([
      this.prisma.user.findMany({
        where,
        select: {
          id: true,
          firstName: true,
          lastName: true,
          email: true,
          role: true,
          accountStatus: true,
          createdAt: true,
          orgStaffRoles: {
            where: { deletedAt: null },
            select: {
              organization: {
                select: { id: true, name: true, type: true, status: true },
              },
            },
            take: 1,
          },
        },
        orderBy: { createdAt: 'desc' },
        skip,
        take: limit,
      }),
      this.prisma.user.count({ where }),
    ]);

    const mapped = users.map((u) => {
      const orgStaff = u.orgStaffRoles?.[0];
      const org = orgStaff?.organization ?? null;
      let profileType: string = u.role;
      if (u.role === UserRole.ORG_STAFF && org) {
        const orgTypeMap: Record<string, string> = {
          PROVIDER: 'Host',
          RETAIL: 'Retailer',
          AGENCY: 'Agent',
          UNIVERSITY: 'University Staff',
        };
        profileType = orgTypeMap[org.type] ?? 'Staff';
      } else {
        const roleMap: Record<string, string> = {
          STUDENT: 'Student',
          PARENT: 'Parent',
          ADMIN: 'Admin',
          SUPER_ADMIN: 'Super Admin',
        };
        profileType = roleMap[u.role] ?? u.role;
      }
      return {
        id: u.id,
        firstName: u.firstName,
        lastName: u.lastName,
        email: u.email,
        role: u.role,
        accountStatus: u.accountStatus,
        profileType,
        organization: org
          ? { id: org.id, name: org.name, type: org.type, status: org.status }
          : null,
        createdAt: u.createdAt,
      };
    });

    return {
      data: mapped,
      meta: { total, page, limit, totalPages: Math.ceil(total / limit) },
    };
  }

  async disableUser(targetUserId: string, adminId: string) {
    const target = await this.prisma.user.findUnique({
      where: { id: targetUserId },
      include: {
        orgStaffRoles: {
          where: { deletedAt: null },
          include: { organization: true },
        },
      },
    });

    if (!target) throw new NotFoundException('User not found');

    // Prevent disabling other admins
    if (
      target.role === UserRole.ADMIN ||
      target.role === UserRole.SUPER_ADMIN
    ) {
      throw new ForbiddenException(
        'Cannot disable Admin or Super Admin accounts',
      );
    }

    // Prevent self-disable
    if (target.id === adminId) {
      throw new ForbiddenException('Cannot disable your own account');
    }

    if (target.accountStatus === AccountStatus.DEACTIVATED) {
      throw new BadRequestException('User is already disabled');
    }

    return this.prisma.$transaction(async (tx) => {
      // Deactivate the user
      const updatedUser = await tx.user.update({
        where: { id: targetUserId },
        data: { accountStatus: AccountStatus.DEACTIVATED },
      });

      // For org staff (Hosts / Retailers): suspend the organization so it
      // disappears from all public queries that gate on status=VERIFIED.
      const orgStaff = target.orgStaffRoles?.[0];
      if (
        orgStaff?.organization &&
        orgStaff.organization.status === OrgStatus.VERIFIED
      ) {
        const orgType = orgStaff.organization.type;
        if (orgType === 'PROVIDER' || orgType === 'RETAIL') {
          await tx.organization.update({
            where: { id: orgStaff.organization.id },
            data: { status: OrgStatus.SUSPENDED },
          });
        }
      }

      return updatedUser;
    });
  }

  async enableUser(targetUserId: string, adminId: string) {
    const target = await this.prisma.user.findUnique({
      where: { id: targetUserId },
      include: {
        orgStaffRoles: {
          where: { deletedAt: null },
          include: { organization: true },
        },
      },
    });

    if (!target) throw new NotFoundException('User not found');

    if (target.accountStatus !== AccountStatus.DEACTIVATED) {
      throw new BadRequestException('User is not currently disabled');
    }

    return this.prisma.$transaction(async (tx) => {
      // Reactivate the user
      const updatedUser = await tx.user.update({
        where: { id: targetUserId },
        data: { accountStatus: AccountStatus.ACTIVE },
      });

      // Restore org visibility: only if the org is currently SUSPENDED
      // (it may have been suspended for other reasons — only restore if we know
      //  we put it into SUSPENDED state, i.e., still SUSPENDED).
      const orgStaff = target.orgStaffRoles?.[0];
      if (
        orgStaff?.organization &&
        orgStaff.organization.status === OrgStatus.SUSPENDED
      ) {
        const orgType = orgStaff.organization.type;
        if (orgType === 'PROVIDER' || orgType === 'RETAIL') {
          await tx.organization.update({
            where: { id: orgStaff.organization.id },
            data: { status: OrgStatus.VERIFIED },
          });
        }
      }

      return updatedUser;
    });
  }

  async inspectOrganizationAdminBootstrap(
    organizationId: string,
    userId: string,
    membershipId: string,
  ) {
    const org = await this.prisma.organization.findUnique({
      where: { id: organizationId },
      select: { id: true, name: true, status: true, deletedAt: true },
    });
    if (!org || org.deletedAt) {
      return {
        eligible: false,
        ineligibleReason: 'Organization not found.',
        organization: null,
        activeAdminCount: null,
        membership: null,
      };
    }

    const activeAdminCount = await this.prisma.orgStaff.count({
      where: {
        organizationId,
        role: UserRole.ADMIN,
        deletedAt: null,
      },
    });

    const membership = await this.prisma.orgStaff.findFirst({
      where: {
        id: membershipId,
        organizationId,
        userId,
        deletedAt: null,
      },
      select: {
        id: true,
        userId: true,
        organizationId: true,
        role: true,
        permissions: true,
        retailBranchId: true,
        user: {
          select: {
            id: true,
            email: true,
            accountStatus: true,
          },
        },
      },
    });

    let ineligibleReason: string | null = null;
    if (activeAdminCount > 0) {
      ineligibleReason = 'Organization already has an active ADMIN membership.';
    } else if (!membership) {
      ineligibleReason =
        'Active organization membership not found for the specified user and organization.';
    } else if (membership.user.accountStatus === AccountStatus.DEACTIVATED) {
      ineligibleReason = 'Cannot bootstrap ADMIN for a deactivated user account.';
    } else if (membership.role !== UserRole.ORG_STAFF) {
      ineligibleReason = `Only ORG_STAFF memberships can be bootstrapped to ADMIN (current role: ${membership.role}).`;
    }

    return {
      eligible: ineligibleReason === null,
      ineligibleReason,
      organization: org,
      activeAdminCount,
      membership,
    };
  }

  async bootstrapOrganizationAdminFromCli(
    organizationId: string,
    dto: BootstrapOrganizationAdminDto,
    cliActorId = 'vps-cli-bootstrap',
  ) {
    const actorId = cliActorId.trim() || 'vps-cli-bootstrap';
    return this.executeOrganizationAdminBootstrap(organizationId, dto, {
      actorId,
      actorType: ActorType.SYSTEM,
      ipAddress: null,
      source: 'SERVER_CLI',
    });
  }

  async bootstrapOrganizationAdmin(
    organizationId: string,
    dto: BootstrapOrganizationAdminDto,
    operator: { userId: string; role?: UserRole | string; ipAddress?: string },
  ) {
    if (!operator?.userId || operator.role !== UserRole.SUPER_ADMIN) {
      throw new ForbiddenException(
        'SUPER_ADMIN authorization is required to bootstrap an organization ADMIN.',
      );
    }
    if (operator.userId === dto.userId) {
      throw new ForbiddenException('Self-promotion is not permitted.');
    }

    return this.executeOrganizationAdminBootstrap(organizationId, dto, {
      actorId: operator.userId,
      actorType: ActorType.USER,
      ipAddress: operator.ipAddress ?? null,
      source: 'HTTP_SUPER_ADMIN',
    });
  }

  private async executeOrganizationAdminBootstrap(
    organizationId: string,
    dto: BootstrapOrganizationAdminDto,
    auditActor: {
      actorId: string;
      actorType: ActorType;
      ipAddress: string | null;
      source: 'HTTP_SUPER_ADMIN' | 'SERVER_CLI';
    },
  ) {
    const reason = dto.reason.trim();
    if (reason.length < 10) {
      throw new BadRequestException(
        'A descriptive reason (at least 10 characters) is required.',
      );
    }

    return this.prisma.$transaction(async (tx) => {
      if (typeof (tx as any).$queryRaw === 'function') {
        await tx.$queryRaw`SELECT id FROM "Organization" WHERE id = ${organizationId} FOR UPDATE`;
        await tx.$queryRaw`SELECT id FROM "OrgStaff" WHERE "organizationId" = ${organizationId} ORDER BY id FOR UPDATE`;
      }

      const org = await tx.organization.findUnique({
        where: { id: organizationId },
        select: { id: true, name: true, status: true, deletedAt: true },
      });
      if (!org || org.deletedAt) {
        throw new NotFoundException('Organization not found.');
      }

      const existingAdminCount = await tx.orgStaff.count({
        where: {
          organizationId,
          role: UserRole.ADMIN,
          deletedAt: null,
        },
      });
      if (existingAdminCount > 0) {
        throw new ConflictException(
          'Organization already has an active ADMIN membership.',
        );
      }

      const membership = await tx.orgStaff.findFirst({
        where: {
          id: dto.membershipId,
          organizationId,
          userId: dto.userId,
          deletedAt: null,
        },
        include: {
          user: {
            select: {
              id: true,
              email: true,
              accountStatus: true,
            },
          },
        },
      });

      if (!membership) {
        throw new NotFoundException(
          'Active organization membership not found for the specified user and organization.',
        );
      }
      if (membership.user.accountStatus === AccountStatus.DEACTIVATED) {
        throw new BadRequestException(
          'Cannot bootstrap ADMIN for a deactivated user account.',
        );
      }
      if (membership.role === UserRole.ADMIN) {
        throw new ConflictException(
          'Target membership already has ADMIN role.',
        );
      }
      if (membership.role !== UserRole.ORG_STAFF) {
        throw new BadRequestException(
          `Only ORG_STAFF memberships can be bootstrapped to ADMIN (current role: ${membership.role}).`,
        );
      }

      const now = new Date();
      const previousRole = membership.role;
      const updated = await tx.orgStaff.update({
        where: { id: membership.id },
        data: { role: UserRole.ADMIN },
        select: {
          id: true,
          userId: true,
          organizationId: true,
          role: true,
          permissions: true,
          retailBranchId: true,
          updatedAt: true,
        },
      });

      const auditLog = await tx.auditLog.create({
        data: {
          actorId: auditActor.actorId,
          actorType: auditActor.actorType,
          action: 'admin.organization.admin_bootstrapped',
          resourceType: 'OrgStaff',
          resourceId: membership.id,
          ipAddress: auditActor.ipAddress,
          changes: {
            organizationId,
            targetUserId: dto.userId,
            membershipId: membership.id,
            previousRole,
            newRole: UserRole.ADMIN,
            reason,
            source: auditActor.source,
            bootstrappedAt: now.toISOString(),
          },
        },
      });

      return {
        membership: updated,
        auditLogId: auditLog.id,
      };
    });
  }
}
