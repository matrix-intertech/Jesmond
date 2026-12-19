import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  ActorType,
  BusinessCategory,
  OrgStatus,
  Prisma,
  UserRole,
  VendorAccountStatus,
  VendorOrderStatus,
  VendorReviewModerationStatus,
} from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import {
  CreateVendorReviewResponseDto,
  ListVendorReviewsQueryDto,
  ModerateVendorReviewDto,
  SubmitVendorReviewDto,
  UpdateVendorReviewDto,
} from '../dto/vendor-phase5.dto';
import { AuthenticatedOrgUser } from './vendor-onboarding.service';
import { VendorAccessService } from './vendor-access.service';
import {
  isBusinessRestricted,
  VendorAccessContext,
} from '../guards/vendor-permission.guard';
import { VendorNotificationsService } from './vendor-notifications.service';

@Injectable()
export class VendorReviewsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly accessService: VendorAccessService,
    private readonly vendorNotifications: VendorNotificationsService,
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

  private assertPlatformAdmin(user: AuthenticatedOrgUser) {
    if (user?.role !== UserRole.ADMIN && user?.role !== UserRole.SUPER_ADMIN) {
      throw new ForbiddenException('Platform administrator access required.');
    }
  }

  async submitReview(
    user: AuthenticatedOrgUser,
    orderId: string,
    dto: SubmitVendorReviewDto,
  ) {
    if (!user?.organizationId) {
      throw new ForbiddenException('Organization context is required.');
    }
    const buyerOrgId = user.organizationId;

    let created;
    let vendorOrgId: string;
    let orderNumber: string;

    try {
      const res = await this.prisma.$transaction(async (tx) => {
        if (typeof (tx as any).$queryRaw === 'function') {
          await tx.$queryRaw`SELECT id FROM "VendorOrder" WHERE id = ${orderId} FOR UPDATE`;
        }
        const order = await tx.vendorOrder.findUnique({
          where: { id: orderId },
          include: {
            vendorAccount: { select: { organizationId: true } },
          },
        });
        if (!order) {
          throw new NotFoundException('Procurement order not found.');
        }
        if (order.buyerOrganizationId !== buyerOrgId) {
          throw new ForbiddenException(
            'You cannot review another organization’s procurement order.',
          );
        }
        if (
          order.status !== VendorOrderStatus.COMPLETED ||
          !order.completedAt
        ) {
          throw new BadRequestException(
            'Only completed procurement orders can be reviewed.',
          );
        }

        const existing = await tx.vendorReview.findUnique({
          where: { orderId: order.id },
        });
        if (existing) {
          throw new ConflictException(
            'A review has already been submitted for this procurement order.',
          );
        }

        const saved = await tx.vendorReview.create({
          data: {
            orderId: order.id,
            buyerOrganizationId: buyerOrgId,
            vendorAccountId: order.vendorAccountId,
            vendorProfileId: order.profileId,
            qualityRating: dto.qualityRating,
            punctualityRating: dto.punctualityRating,
            communicationRating: dto.communicationRating,
            overallRating: dto.overallRating,
            comment: dto.comment?.trim() ?? null,
            moderationStatus: VendorReviewModerationStatus.PENDING_MODERATION,
            submittedByUserId: user.id,
          },
        });

        await tx.vendorReviewModerationHistory.create({
          data: {
            reviewId: saved.id,
            previousStatus: null,
            newStatus: VendorReviewModerationStatus.PENDING_MODERATION,
            reason: 'Buyer submitted review for moderation',
            actorUserId: user.id,
          },
        });

        await tx.auditLog.create({
          data: {
            actorId: user.id,
            actorType: ActorType.USER,
            action: 'vendor.review.submitted',
            resourceType: 'VendorReview',
            resourceId: saved.id,
            changes: {
              orderId: order.id,
              vendorAccountId: order.vendorAccountId,
              overallRating: saved.overallRating,
              moderationStatus: saved.moderationStatus,
            },
          },
        });

        return {
          saved,
          vendorOrgId: order.vendorAccount.organizationId,
          orderNumber: order.orderNumber,
        };
      });

      created = res.saved;
      vendorOrgId = res.vendorOrgId;
      orderNumber = res.orderNumber;
    } catch (err) {
      if (
        err instanceof Prisma.PrismaClientKnownRequestError &&
        err.code === 'P2002'
      ) {
        throw new ConflictException(
          'A review has already been submitted for this procurement order.',
        );
      }
      throw err;
    }

    await this.vendorNotifications.notifyOrganizationAdmins({
      organizationId: vendorOrgId,
      type: 'VENDOR_REVIEW_SUBMITTED',
      title: `New Review Submitted for Order ${orderNumber}`,
      body: `A buyer submitted a review for order ${orderNumber}. It is pending moderation.`,
      actionUrl: `/vendor/reviews`,
      metadata: { reviewId: created.id, orderId },
      idempotencyPrefix: `vendor-rev-sub:${created.id}`,
    });

    return created;
  }

  async editPendingReview(
    user: AuthenticatedOrgUser,
    reviewId: string,
    dto: UpdateVendorReviewDto,
  ) {
    if (!user?.organizationId) {
      throw new ForbiddenException('Organization context is required.');
    }
    const buyerOrgId = user.organizationId;

    return this.prisma.$transaction(async (tx) => {
      if (typeof (tx as any).$queryRaw === 'function') {
        await tx.$queryRaw`SELECT id FROM "VendorReview" WHERE id = ${reviewId} FOR UPDATE`;
      }
      const review = await tx.vendorReview.findUnique({
        where: { id: reviewId },
      });
      if (!review) {
        throw new NotFoundException('Review not found.');
      }
      if (review.buyerOrganizationId !== buyerOrgId) {
        throw new ForbiddenException('You do not have access to this review.');
      }
      if (
        review.moderationStatus !==
        VendorReviewModerationStatus.PENDING_MODERATION
      ) {
        throw new ForbiddenException(
          `Reviews cannot be edited once moderated (status: ${review.moderationStatus}).`,
        );
      }

      const saved = await tx.vendorReview.update({
        where: { id: review.id },
        data: {
          ...(dto.qualityRating !== undefined && {
            qualityRating: dto.qualityRating,
          }),
          ...(dto.punctualityRating !== undefined && {
            punctualityRating: dto.punctualityRating,
          }),
          ...(dto.communicationRating !== undefined && {
            communicationRating: dto.communicationRating,
          }),
          ...(dto.overallRating !== undefined && {
            overallRating: dto.overallRating,
          }),
          ...(dto.comment !== undefined && {
            comment: dto.comment?.trim() ?? null,
          }),
        },
      });

      await tx.auditLog.create({
        data: {
          actorId: user.id,
          actorType: ActorType.USER,
          action: 'vendor.review.edited',
          resourceType: 'VendorReview',
          resourceId: saved.id,
          changes: {
            previousOverall: review.overallRating,
            newOverall: saved.overallRating,
          },
        },
      });

      return saved;
    });
  }

  async getBuyerOwnReview(user: AuthenticatedOrgUser, reviewId: string) {
    if (!user?.organizationId) {
      throw new ForbiddenException('Organization context is required.');
    }
    const review = await this.prisma.vendorReview.findUnique({
      where: { id: reviewId },
      include: {
        response: true,
        moderationHistory: { orderBy: { createdAt: 'desc' } },
      },
    });
    if (!review) {
      throw new NotFoundException('Review not found.');
    }
    if (review.buyerOrganizationId !== user.organizationId) {
      throw new ForbiddenException('You do not have access to this review.');
    }
    return review;
  }

  async listApprovedReviewsForBusiness(
    user: AuthenticatedOrgUser,
    vendorAccountId: string,
    query: ListVendorReviewsQueryDto,
  ) {
    if (!user?.organizationId) {
      throw new ForbiddenException('Organization context is required.');
    }

    const viewerOrg = await this.prisma.organization.findUnique({
      where: { id: user.organizationId },
      select: {
        id: true,
        status: true,
        businessCategory: true,
        deletedAt: true,
      },
    });
    if (
      !viewerOrg ||
      viewerOrg.deletedAt ||
      viewerOrg.status !== OrgStatus.VERIFIED
    ) {
      throw new ForbiddenException(
        'Only verified Jesmond business organizations may view vendor reviews.',
      );
    }
    if (viewerOrg.businessCategory === BusinessCategory.RENTALS) {
      throw new ForbiddenException(
        'Property/accommodation organizations are excluded from vendor procurement.',
      );
    }

    const { safePage, safeLimit } = this.parsePagination(
      query.page,
      query.limit,
    );
    const where: Prisma.VendorReviewWhereInput = {
      vendorAccountId,
      moderationStatus: VendorReviewModerationStatus.APPROVED,
      ...(query.profileId ? { vendorProfileId: query.profileId } : {}),
    };

    const [items, total, agg] = await Promise.all([
      this.prisma.vendorReview.findMany({
        where,
        skip: (safePage - 1) * safeLimit,
        take: safeLimit,
        orderBy: { createdAt: 'desc' },
        include: {
          buyerOrganization: { select: { id: true, name: true } },
          vendorProfile: { select: { id: true, name: true, slug: true } },
          response: true,
        },
      }),
      this.prisma.vendorReview.count({ where }),
      this.prisma.vendorReview.aggregate({
        where,
        _avg: {
          qualityRating: true,
          punctualityRating: true,
          communicationRating: true,
          overallRating: true,
        },
      }),
    ]);

    return {
      items: items.map(({ orderId: _orderId, ...review }) => review),
      averages: {
        quality: agg._avg.qualityRating,
        punctuality: agg._avg.punctualityRating,
        communication: agg._avg.communicationRating,
        overall: agg._avg.overallRating,
        totalApprovedReviews: total,
      },
      pagination: {
        page: safePage,
        limit: safeLimit,
        total,
        totalPages: Math.ceil(total / safeLimit),
      },
    };
  }

  async listVendorReviews(
    user: AuthenticatedOrgUser,
    vendorAccountId: string,
    query: ListVendorReviewsQueryDto,
    accessCtx?: VendorAccessContext,
  ) {
    const { safePage, safeLimit } = this.parsePagination(
      query.page,
      query.limit,
    );

    const businessRestricted = isBusinessRestricted(accessCtx);
    if (businessRestricted && accessCtx!.assignedProfileIds.length === 0) {
      return {
        items: [],
        pagination: {
          page: safePage,
          limit: safeLimit,
          total: 0,
          totalPages: 0,
        },
      };
    }

    let profileFilter: Prisma.VendorReviewWhereInput = {};
    if (query.profileId) {
      await this.accessService.assertStaffHasProfileAccess(
        query.profileId,
        user,
        { allowLocationScopedRead: true },
      );
      profileFilter = { vendorProfileId: query.profileId };
    } else if (accessCtx?.employeeId) {
      if (businessRestricted) {
        profileFilter = {
          vendorProfileId: { in: accessCtx.assignedProfileIds },
        };
      }
    } else if (!this.accessService.isOrgAdminOrVendorAdmin(user)) {
      const orgStaff = await this.prisma.orgStaff.findUnique({
        where: {
          userId_organizationId: {
            userId: user.id,
            organizationId: user.organizationId!,
          },
        },
        select: { id: true, deletedAt: true, permissions: true },
      });
      if (!orgStaff || orgStaff.deletedAt) {
        throw new ForbiddenException('Active staff membership required.');
      }
      if (
        !orgStaff.permissions.includes('*') &&
        !orgStaff.permissions.includes('vendor.*') &&
        !orgStaff.permissions.includes('vendor.admin')
      ) {
        const assignments = await this.prisma.vendorProfileStaff.findMany({
          where: { orgStaffId: orgStaff.id, profile: { vendorAccountId } },
          select: { profileId: true },
        });
        if (assignments.length === 0) {
          throw new ForbiddenException(
            'You do not have access to vendor reviews.',
          );
        }
        profileFilter = {
          vendorProfileId: { in: assignments.map((a) => a.profileId) },
        };
      }
    }

    const where: Prisma.VendorReviewWhereInput = {
      vendorAccountId,
      moderationStatus: VendorReviewModerationStatus.APPROVED,
      ...profileFilter,
    };

    const [items, total] = await Promise.all([
      this.prisma.vendorReview.findMany({
        where,
        skip: (safePage - 1) * safeLimit,
        take: safeLimit,
        orderBy: { createdAt: 'desc' },
        include: {
          buyerOrganization: { select: { id: true, name: true } },
          vendorProfile: { select: { id: true, name: true } },
          response: true,
        },
      }),
      this.prisma.vendorReview.count({ where }),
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

  async respondToReview(
    user: AuthenticatedOrgUser,
    vendorAccountId: string,
    reviewId: string,
    dto: CreateVendorReviewResponseDto,
  ) {
    let created;
    let buyerOrganizationId: string;

    try {
      const res = await this.prisma.$transaction(async (tx) => {
        if (typeof (tx as any).$queryRaw === 'function') {
          await tx.$queryRaw`SELECT id FROM "VendorReview" WHERE id = ${reviewId} FOR UPDATE`;
        }
        const review = await tx.vendorReview.findUnique({
          where: { id: reviewId },
          include: {
            vendorAccount: { select: { status: true } },
            response: true,
          },
        });
        if (!review || review.vendorAccountId !== vendorAccountId) {
          throw new NotFoundException('Review not found.');
        }
        if (review.vendorAccount.status !== VendorAccountStatus.APPROVED) {
          throw new ForbiddenException(
            'Vendor account must be APPROVED to respond to reviews.',
          );
        }

        await this.accessService.assertStaffHasProfileAccess(
          review.vendorProfileId,
          user,
        );

        if (
          review.moderationStatus !== VendorReviewModerationStatus.APPROVED
        ) {
          throw new BadRequestException(
            'Vendors can only respond after the review is APPROVED.',
          );
        }
        if (review.response) {
          throw new ConflictException(
            'A vendor response has already been published for this review.',
          );
        }

        const saved = await tx.vendorReviewResponse.create({
          data: {
            reviewId: review.id,
            vendorAccountId,
            responseText: dto.responseText.trim(),
            respondedByUserId: user.id,
          },
        });

        await tx.auditLog.create({
          data: {
            actorId: user.id,
            actorType: ActorType.USER,
            action: 'vendor.review.response_created',
            resourceType: 'VendorReviewResponse',
            resourceId: saved.id,
            changes: {
              reviewId: review.id,
              vendorAccountId,
            },
          },
        });

        return { saved, buyerOrganizationId: review.buyerOrganizationId };
      });

      created = res.saved;
      buyerOrganizationId = res.buyerOrganizationId;
    } catch (err) {
      if (
        err instanceof Prisma.PrismaClientKnownRequestError &&
        err.code === 'P2002'
      ) {
        throw new ConflictException(
          'A vendor response has already been published for this review.',
        );
      }
      throw err;
    }

    await this.vendorNotifications.notifyOrganizationAdmins({
      organizationId: buyerOrganizationId,
      type: 'VENDOR_REVIEW_RESPONSE_CREATED',
      title: 'Vendor Responded to Your Review',
      body: 'The vendor published a public response to your procurement review.',
      actionUrl: `/buyer/vendor/reviews/${reviewId}`,
      metadata: { reviewId, responseId: created.id },
      idempotencyPrefix: `vendor-rev-resp:${created.id}`,
    });

    return created;
  }

  async adminListPendingReviews(
    user: AuthenticatedOrgUser,
    query: ListVendorReviewsQueryDto,
  ) {
    this.assertPlatformAdmin(user);
    const { safePage, safeLimit } = this.parsePagination(
      query.page,
      query.limit,
    );
    const where: Prisma.VendorReviewWhereInput = {
      moderationStatus:
        query.moderationStatus ?? VendorReviewModerationStatus.PENDING_MODERATION,
    };

    const [items, total] = await Promise.all([
      this.prisma.vendorReview.findMany({
        where,
        skip: (safePage - 1) * safeLimit,
        take: safeLimit,
        orderBy: { submittedAt: 'asc' },
        include: {
          order: { select: { id: true, orderNumber: true } },
          buyerOrganization: { select: { id: true, name: true } },
          vendorAccount: {
            select: {
              id: true,
              organization: { select: { id: true, name: true } },
            },
          },
          vendorProfile: { select: { id: true, name: true } },
        },
      }),
      this.prisma.vendorReview.count({ where }),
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

  async adminModerateReview(
    user: AuthenticatedOrgUser,
    reviewId: string,
    targetStatus: 'APPROVED' | 'HIDDEN' | 'REJECTED',
    dto: ModerateVendorReviewDto,
  ) {
    this.assertPlatformAdmin(user);

    const mappedStatus: Record<
      'APPROVED' | 'HIDDEN' | 'REJECTED',
      VendorReviewModerationStatus
    > = {
      APPROVED: VendorReviewModerationStatus.APPROVED,
      HIDDEN: VendorReviewModerationStatus.HIDDEN,
      REJECTED: VendorReviewModerationStatus.REJECTED,
    };
    const nextStatus = mappedStatus[targetStatus];

    const result = await this.prisma.$transaction(async (tx) => {
      if (typeof (tx as any).$queryRaw === 'function') {
        await tx.$queryRaw`SELECT id FROM "VendorReview" WHERE id = ${reviewId} FOR UPDATE`;
      }
      const review = await tx.vendorReview.findUnique({
        where: { id: reviewId },
        include: { vendorAccount: { select: { organizationId: true } } },
      });
      if (!review) {
        throw new NotFoundException('Review not found.');
      }

      const saved = await tx.vendorReview.update({
        where: { id: review.id },
        data: {
          moderationStatus: nextStatus,
          moderatedByUserId: user.id,
          moderatedAt: new Date(),
          moderationReason: dto.reason.trim(),
        },
      });

      await tx.vendorReviewModerationHistory.create({
        data: {
          reviewId: saved.id,
          previousStatus: review.moderationStatus,
          newStatus: nextStatus,
          reason: dto.reason.trim(),
          actorUserId: user.id,
        },
      });

      await tx.auditLog.create({
        data: {
          actorId: user.id,
          actorType: ActorType.USER,
          action: `vendor.review.${targetStatus.toLowerCase()}`,
          resourceType: 'VendorReview',
          resourceId: saved.id,
          changes: {
            previousStatus: review.moderationStatus,
            newStatus: nextStatus,
            reason: dto.reason.trim(),
          },
        },
      });

      return { saved, vendorOrgId: review.vendorAccount.organizationId };
    });

    await Promise.allSettled([
      this.vendorNotifications.notifyOrganizationAdmins({
        organizationId: result.saved.buyerOrganizationId,
        type: 'VENDOR_REVIEW_MODERATED',
        title: `Review ${targetStatus}`,
        body: `Your vendor review was moderated as ${targetStatus}: ${dto.reason.trim()}`,
        actionUrl: `/buyer/vendor/reviews/${result.saved.id}`,
        metadata: { reviewId: result.saved.id, status: nextStatus },
        idempotencyPrefix: `vendor-rev-mod-b:${result.saved.id}:${nextStatus}`,
      }),
      this.vendorNotifications.notifyOrganizationAdmins({
        organizationId: result.vendorOrgId,
        type: 'VENDOR_REVIEW_MODERATED',
        title: `Vendor Review ${targetStatus}`,
        body: `A review for your vendor account was moderated as ${targetStatus}.`,
        actionUrl: `/vendor/reviews`,
        metadata: { reviewId: result.saved.id, status: nextStatus },
        idempotencyPrefix: `vendor-rev-mod-v:${result.saved.id}:${nextStatus}`,
      }),
    ]);

    return result.saved;
  }
}
