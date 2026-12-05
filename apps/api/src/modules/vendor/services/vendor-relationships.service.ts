import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import {
  ActorType,
  BusinessCategory,
  Prisma,
  VendorAccountStatus,
  VendorRelationshipStatus,
} from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import {
  ListVendorRelationshipsQueryDto,
  RejectVendorRelationshipDto,
  RequestVendorRelationshipDto,
  ReviewVendorRelationshipDto,
} from '../dto/vendor-procurement.dto';
import { AuthenticatedOrgUser } from './vendor-onboarding.service';
import { VendorAccessService } from './vendor-access.service';
import { VendorEntitlementService } from './vendor-entitlement.service';
import { VendorNotificationsService } from './vendor-notifications.service';

@Injectable()
export class VendorRelationshipsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly accessService: VendorAccessService,
    private readonly vendorNotifications: VendorNotificationsService,
    @Optional() private readonly entitlementService?: VendorEntitlementService,
  ) {}

  private parsePagination(page?: string, limit?: string) {
    const parsedPage = page ? Number.parseInt(page, 10) : 1;
    const parsedLimit = limit ? Number.parseInt(limit, 10) : 20;
    const safePage =
      Number.isFinite(parsedPage) && parsedPage >= 1 ? parsedPage : 1;
    const safeLimit =
      Number.isFinite(parsedLimit) && parsedLimit >= 1
        ? Math.min(100, parsedLimit)
        : 20;
    return { safePage, safeLimit };
  }

  private async validateScopeRestrictions(
    tx: Prisma.TransactionClient,
    vendorAccountId: string,
    allowedProfileIds?: string[],
    allowedLocationIds?: string[],
  ) {
    if (allowedProfileIds && allowedProfileIds.length > 0) {
      const profiles = await tx.vendorBusinessProfile.findMany({
        where: {
          id: { in: allowedProfileIds },
          vendorAccountId,
          deletedAt: null,
        },
        select: { id: true },
      });
      if (profiles.length !== new Set(allowedProfileIds).size) {
        throw new BadRequestException(
          'One or more allowedProfileIds do not belong to this vendor account.',
        );
      }
    }

    if (allowedLocationIds && allowedLocationIds.length > 0) {
      const locations = await tx.vendorLocation.findMany({
        where: {
          id: { in: allowedLocationIds },
          profile: { vendorAccountId, deletedAt: null },
        },
        select: { id: true },
      });
      if (locations.length !== new Set(allowedLocationIds).size) {
        throw new BadRequestException(
          'One or more allowedLocationIds do not belong to this vendor account.',
        );
      }
    }
  }

  async requestRelationship(
    user: AuthenticatedOrgUser,
    dto: RequestVendorRelationshipDto,
  ) {
    if (!user?.organizationId) {
      throw new ForbiddenException('Organization context is required.');
    }
    const buyerOrgId = user.organizationId;

    const [buyerOrg, vendorAccount] = await Promise.all([
      this.prisma.organization.findUnique({
        where: { id: buyerOrgId },
        select: { id: true, name: true, businessCategory: true, deletedAt: true },
      }),
      this.prisma.vendorAccount.findUnique({
        where: { id: dto.vendorAccountId },
        include: {
          organization: {
            select: {
              id: true,
              name: true,
              businessCategory: true,
              deletedAt: true,
            },
          },
        },
      }),
    ]);

    if (!buyerOrg || buyerOrg.deletedAt) {
      throw new NotFoundException('Buyer organization not found.');
    }
    if (!vendorAccount || vendorAccount.organization.deletedAt) {
      throw new NotFoundException('Vendor account not found.');
    }
    if (
      buyerOrg.businessCategory === BusinessCategory.RENTALS ||
      vendorAccount.organization.businessCategory === BusinessCategory.RENTALS
    ) {
      throw new ForbiddenException(
        'Property/accommodation listing providers are excluded from vendor procurement.',
      );
    }
    if (buyerOrgId === vendorAccount.organizationId) {
      throw new BadRequestException(
        'An organization cannot request a vendor relationship with itself.',
      );
    }
    if (vendorAccount.status !== VendorAccountStatus.APPROVED) {
      throw new ForbiddenException(
        'Vendor account must be APPROVED to accept relationship requests.',
      );
    }

    if (this.entitlementService) {
      await this.entitlementService.assertVendorCanAcceptNewBuyerRequests(
        vendorAccount.organizationId,
      );
    }

    let created;
    try {
      created = await this.prisma.$transaction(async (tx) => {
        await this.validateScopeRestrictions(
          tx,
          vendorAccount.id,
          dto.allowedProfileIds,
          dto.allowedLocationIds,
        );

        const existingOpen = await tx.vendorRelationship.findFirst({
          where: {
            buyerOrganizationId: buyerOrgId,
            vendorAccountId: vendorAccount.id,
            status: {
              in: [
                VendorRelationshipStatus.ACTIVE,
                VendorRelationshipStatus.REQUESTED,
              ],
            },
          },
        });
        if (existingOpen) {
          throw new ConflictException(
            existingOpen.status === VendorRelationshipStatus.ACTIVE
              ? 'An active relationship already exists with this vendor.'
              : 'A pending relationship request already exists with this vendor.',
          );
        }

        const rel = await tx.vendorRelationship.create({
          data: {
            buyerOrganizationId: buyerOrgId,
            vendorAccountId: vendorAccount.id,
            status: VendorRelationshipStatus.REQUESTED,
            allowedProfileIds: dto.allowedProfileIds ?? [],
            allowedLocationIds: dto.allowedLocationIds ?? [],
            notes: dto.notes?.trim() ?? null,
            requestedByUserId: user.id,
          },
        });

        await tx.vendorRelationshipStatusHistory.create({
          data: {
            relationshipId: rel.id,
            previousStatus: null,
            newStatus: VendorRelationshipStatus.REQUESTED,
            reason: dto.notes?.trim() ?? 'Buyer requested vendor relationship',
            actorUserId: user.id,
          },
        });

        await tx.auditLog.create({
          data: {
            actorId: user.id,
            actorType: ActorType.USER,
            action: 'vendor.relationship.requested',
            resourceType: 'VendorRelationship',
            resourceId: rel.id,
            changes: {
              buyerOrganizationId: buyerOrgId,
              vendorAccountId: vendorAccount.id,
              status: VendorRelationshipStatus.REQUESTED,
            },
          },
        });

        return rel;
      });
    } catch (err) {
      if (
        err instanceof Prisma.PrismaClientKnownRequestError &&
        err.code === 'P2002'
      ) {
        throw new ConflictException(
          'An active or pending relationship already exists with this vendor.',
        );
      }
      throw err;
    }

    await this.vendorNotifications.notifyOrganizationAdmins({
      organizationId: vendorAccount.organizationId,
      type: 'VENDOR_RELATIONSHIP_REQUESTED',
      title: 'New Buyer Relationship Request',
      body: `${buyerOrg.name} has requested a procurement relationship with your vendor account.`,
      actionUrl: `/vendor/relationships/${created.id}`,
      metadata: { relationshipId: created.id, buyerOrganizationId: buyerOrgId },
      idempotencyPrefix: `vendor-rel-req:${created.id}`,
    });

    return created;
  }

  async listBuyerRelationships(
    user: AuthenticatedOrgUser,
    query: ListVendorRelationshipsQueryDto,
  ) {
    if (!user?.organizationId) {
      throw new ForbiddenException('Organization context is required.');
    }
    const { safePage, safeLimit } = this.parsePagination(
      query.page,
      query.limit,
    );
    const where: Prisma.VendorRelationshipWhereInput = {
      buyerOrganizationId: user.organizationId,
      ...(query.status ? { status: query.status } : {}),
    };

    const [items, total] = await Promise.all([
      this.prisma.vendorRelationship.findMany({
        where,
        skip: (safePage - 1) * safeLimit,
        take: safeLimit,
        orderBy: { createdAt: 'desc' },
        include: {
          vendorAccount: {
            select: {
              id: true,
              status: true,
              organization: { select: { id: true, name: true } },
            },
          },
        },
      }),
      this.prisma.vendorRelationship.count({ where }),
    ]);

    return {
      items,
      pagination: {
        page: safePage,
        limit: safeLimit,
        total,
        totalPages: Math.ceil(total / safeLimit),
      },
    };
  }

  async getBuyerRelationship(
    user: AuthenticatedOrgUser,
    relationshipId: string,
  ) {
    if (!user?.organizationId) {
      throw new ForbiddenException('Organization context is required.');
    }
    const rel = await this.prisma.vendorRelationship.findUnique({
      where: { id: relationshipId },
      include: {
        vendorAccount: {
          select: {
            id: true,
            status: true,
            organization: { select: { id: true, name: true } },
          },
        },
        statusHistory: { orderBy: { createdAt: 'desc' } },
      },
    });
    if (!rel) {
      throw new NotFoundException('Vendor relationship not found.');
    }
    if (rel.buyerOrganizationId !== user.organizationId) {
      throw new ForbiddenException(
        'You do not have access to this vendor relationship.',
      );
    }
    return rel;
  }

  async listVendorRelationships(
    user: AuthenticatedOrgUser,
    vendorAccountId: string,
    query: ListVendorRelationshipsQueryDto,
  ) {
    this.accessService.assertOrgAdminOrVendorAdmin(user);
    const { safePage, safeLimit } = this.parsePagination(
      query.page,
      query.limit,
    );
    const where: Prisma.VendorRelationshipWhereInput = {
      vendorAccountId,
      ...(query.status ? { status: query.status } : {}),
    };

    const [items, total] = await Promise.all([
      this.prisma.vendorRelationship.findMany({
        where,
        skip: (safePage - 1) * safeLimit,
        take: safeLimit,
        orderBy: { createdAt: 'desc' },
        include: {
          buyerOrganization: { select: { id: true, name: true, abn: true } },
        },
      }),
      this.prisma.vendorRelationship.count({ where }),
    ]);

    return {
      items,
      pagination: {
        page: safePage,
        limit: safeLimit,
        total,
        totalPages: Math.ceil(total / safeLimit),
      },
    };
  }

  async getVendorRelationship(
    user: AuthenticatedOrgUser,
    vendorAccountId: string,
    relationshipId: string,
  ) {
    this.accessService.assertOrgAdminOrVendorAdmin(user);
    const rel = await this.prisma.vendorRelationship.findUnique({
      where: { id: relationshipId },
      include: {
        buyerOrganization: { select: { id: true, name: true, abn: true } },
        statusHistory: { orderBy: { createdAt: 'desc' } },
      },
    });
    if (!rel) {
      throw new NotFoundException('Vendor relationship not found.');
    }
    if (rel.vendorAccountId !== vendorAccountId) {
      throw new ForbiddenException(
        'You do not have access to this vendor relationship.',
      );
    }
    return rel;
  }

  async approveRelationship(
    user: AuthenticatedOrgUser,
    vendorAccountId: string,
    relationshipId: string,
    dto: ReviewVendorRelationshipDto,
  ) {
    this.accessService.assertOrgAdminOrVendorAdmin(user);

    const updated = await this.prisma.$transaction(async (tx) => {
      if (typeof (tx as any).$queryRaw === 'function') {
        await tx.$queryRaw`SELECT id FROM "VendorRelationship" WHERE id = ${relationshipId} FOR UPDATE`;
      }
      const existing = await tx.vendorRelationship.findUnique({
        where: { id: relationshipId },
      });
      if (!existing) {
        throw new NotFoundException('Vendor relationship not found.');
      }
      if (existing.vendorAccountId !== vendorAccountId) {
        throw new ForbiddenException(
          'You do not have access to this vendor relationship.',
        );
      }
      if (existing.status !== VendorRelationshipStatus.REQUESTED) {
        throw new BadRequestException(
          `Only REQUESTED relationships can be approved (current status: ${existing.status}).`,
        );
      }

      const nextProfiles =
        dto.allowedProfileIds ?? existing.allowedProfileIds;
      const nextLocations =
        dto.allowedLocationIds ?? existing.allowedLocationIds;
      await this.validateScopeRestrictions(
        tx,
        vendorAccountId,
        nextProfiles,
        nextLocations,
      );

      const saved = await tx.vendorRelationship.update({
        where: { id: relationshipId },
        data: {
          status: VendorRelationshipStatus.ACTIVE,
          allowedProfileIds: nextProfiles,
          allowedLocationIds: nextLocations,
          reviewedByUserId: user.id,
          approvedAt: new Date(),
        },
      });

      await tx.vendorRelationshipStatusHistory.create({
        data: {
          relationshipId: saved.id,
          previousStatus: existing.status,
          newStatus: VendorRelationshipStatus.ACTIVE,
          reason: dto.reason?.trim() ?? 'Vendor approved relationship request',
          actorUserId: user.id,
        },
      });

      await tx.auditLog.create({
        data: {
          actorId: user.id,
          actorType: ActorType.USER,
          action: 'vendor.relationship.approved',
          resourceType: 'VendorRelationship',
          resourceId: saved.id,
          changes: {
            previousStatus: existing.status,
            newStatus: VendorRelationshipStatus.ACTIVE,
          },
        },
      });

      return saved;
    });

    await this.vendorNotifications.notifyOrganizationAdmins({
      organizationId: updated.buyerOrganizationId,
      type: 'VENDOR_RELATIONSHIP_APPROVED',
      title: 'Vendor Relationship Approved',
      body: 'Your vendor relationship request has been approved.',
      actionUrl: `/buyer/vendor-relationships/${updated.id}`,
      metadata: { relationshipId: updated.id, vendorAccountId },
      idempotencyPrefix: `vendor-rel-approved:${updated.id}`,
    });

    return updated;
  }

  async rejectRelationship(
    user: AuthenticatedOrgUser,
    vendorAccountId: string,
    relationshipId: string,
    dto: RejectVendorRelationshipDto,
  ) {
    this.accessService.assertOrgAdminOrVendorAdmin(user);

    const updated = await this.prisma.$transaction(async (tx) => {
      if (typeof (tx as any).$queryRaw === 'function') {
        await tx.$queryRaw`SELECT id FROM "VendorRelationship" WHERE id = ${relationshipId} FOR UPDATE`;
      }
      const existing = await tx.vendorRelationship.findUnique({
        where: { id: relationshipId },
      });
      if (!existing) {
        throw new NotFoundException('Vendor relationship not found.');
      }
      if (existing.vendorAccountId !== vendorAccountId) {
        throw new ForbiddenException(
          'You do not have access to this vendor relationship.',
        );
      }
      if (existing.status !== VendorRelationshipStatus.REQUESTED) {
        throw new BadRequestException(
          `Only REQUESTED relationships can be rejected (current status: ${existing.status}).`,
        );
      }

      const saved = await tx.vendorRelationship.update({
        where: { id: relationshipId },
        data: {
          status: VendorRelationshipStatus.REJECTED,
          rejectionReason: dto.reason.trim(),
          reviewedByUserId: user.id,
          rejectedAt: new Date(),
        },
      });

      await tx.vendorRelationshipStatusHistory.create({
        data: {
          relationshipId: saved.id,
          previousStatus: existing.status,
          newStatus: VendorRelationshipStatus.REJECTED,
          reason: dto.reason.trim(),
          actorUserId: user.id,
        },
      });

      await tx.auditLog.create({
        data: {
          actorId: user.id,
          actorType: ActorType.USER,
          action: 'vendor.relationship.rejected',
          resourceType: 'VendorRelationship',
          resourceId: saved.id,
          changes: {
            previousStatus: existing.status,
            newStatus: VendorRelationshipStatus.REJECTED,
            reason: dto.reason.trim(),
          },
        },
      });

      return saved;
    });

    await this.vendorNotifications.notifyOrganizationAdmins({
      organizationId: updated.buyerOrganizationId,
      type: 'VENDOR_RELATIONSHIP_REJECTED',
      title: 'Vendor Relationship Rejected',
      body: `Your vendor relationship request was rejected: ${dto.reason.trim()}`,
      actionUrl: `/buyer/vendor-relationships/${updated.id}`,
      metadata: { relationshipId: updated.id, vendorAccountId },
      idempotencyPrefix: `vendor-rel-rejected:${updated.id}`,
    });

    return updated;
  }
}
