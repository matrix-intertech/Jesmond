import { Injectable } from '@nestjs/common';
import {
  Prisma,
  VendorPriceChangeType,
  VendorPricingModel,
} from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { VendorAccessService } from './vendor-access.service';
import { AuthenticatedOrgUser } from './vendor-onboarding.service';

export interface PriceSnapshotPayload {
  scope: VendorPriceChangeType;
  previous: Record<string, unknown> | null;
  next: Record<string, unknown> | null;
  actorUserId: string;
  reason?: string;
}

@Injectable()
export class VendorPriceHistoryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly accessService: VendorAccessService,
  ) {}

  async recordPriceChange(
    tx: Prisma.TransactionClient,
    params: {
      offeringId: string;
      changeType: VendorPriceChangeType;
      pricingModel: VendorPricingModel;
      basePriceMinor: number | null;
      currency: string;
      changedByUserId: string;
      reason?: string;
      previous: Record<string, unknown> | null;
      next: Record<string, unknown> | null;
    },
  ) {
    const snapshotJson: PriceSnapshotPayload = {
      scope: params.changeType,
      previous: params.previous,
      next: params.next,
      actorUserId: params.changedByUserId,
      ...(params.reason ? { reason: params.reason } : {}),
    };

    return tx.vendorPriceHistory.create({
      data: {
        offeringId: params.offeringId,
        changeType: params.changeType,
        pricingModel: params.pricingModel,
        basePriceMinor: params.basePriceMinor,
        currency: params.currency,
        snapshotJson: snapshotJson as unknown as Prisma.InputJsonValue,
        changedByUserId: params.changedByUserId,
        reason: params.reason ?? null,
      },
    });
  }

  async listPriceHistory(
    offeringId: string,
    user: AuthenticatedOrgUser,
    page = 1,
    limit = 20,
  ) {
    const offering = await this.prisma.vendorOffering.findUnique({
      where: { id: offeringId },
      select: { id: true, profileId: true, deletedAt: true },
    });
    if (!offering || offering.deletedAt) {
      return { items: [], pagination: { page: 1, limit: 20, total: 0, totalPages: 0 } };
    }

    await this.accessService.assertStaffHasProfileAccess(
      offering.profileId,
      user,
      { allowLocationScopedRead: true },
    );

    const safePage = Number.isFinite(page) && page >= 1 ? page : 1;
    const safeLimit =
      Number.isFinite(limit) && limit >= 1 ? Math.min(100, limit) : 20;

    const [items, total] = await Promise.all([
      this.prisma.vendorPriceHistory.findMany({
        where: { offeringId },
        orderBy: { createdAt: 'desc' },
        skip: (safePage - 1) * safeLimit,
        take: safeLimit,
      }),
      this.prisma.vendorPriceHistory.count({ where: { offeringId } }),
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
}
