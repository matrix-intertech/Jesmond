import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, VendorPriceChangeType } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import {
  CreateNegotiatedPriceDto,
  ReplacePriceTiersDto,
  UpdateOfferingPricingDto,
} from '../dto/vendor-catalogue.dto';
import { AuthenticatedOrgUser } from './vendor-onboarding.service';
import { VendorOfferingsService } from './vendor-offerings.service';
import { VendorPriceHistoryService } from './vendor-price-history.service';

@Injectable()
export class VendorPricingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly offeringsService: VendorOfferingsService,
    private readonly priceHistoryService: VendorPriceHistoryService,
  ) {}

  private isExclusionOrUniqueError(err: unknown): boolean {
    if (err instanceof Prisma.PrismaClientKnownRequestError) {
      if (err.code === 'P2002') return true;
      if (
        err.code === 'P2010' &&
        String(err.message).includes('23P01')
      ) {
        return true;
      }
    }
    const msg = String((err as Error)?.message || '');
    return msg.includes('23P01') || msg.includes('exclusion');
  }

  async updateBasePricing(
    offeringId: string,
    user: AuthenticatedOrgUser,
    dto: UpdateOfferingPricingDto,
  ) {
    return this.offeringsService.updateOffering(offeringId, user, {
      pricingModel: dto.pricingModel,
      basePriceMinor: dto.basePriceMinor,
      currency: dto.currency,
      reason: dto.reason,
    });
  }

  async replacePriceTiers(
    offeringId: string,
    user: AuthenticatedOrgUser,
    dto: ReplacePriceTiersDto,
  ) {
    const { offering } = await this.offeringsService.assertOfferingAccess(
      offeringId,
      user,
    );

    const sorted = [...dto.tiers].sort((a, b) => a.minQty - b.minQty);
    for (let i = 0; i < sorted.length; i++) {
      const t = sorted[i];
      if (
        t.maxQty !== undefined &&
        t.maxQty !== null &&
        t.maxQty < t.minQty
      ) {
        throw new BadRequestException(
          'Tier maxQty must be greater than or equal to minQty.',
        );
      }
      if (i > 0) {
        const prev = sorted[i - 1];
        if (prev.maxQty === undefined || prev.maxQty === null) {
          throw new BadRequestException(
            'Only the highest tier can have an unlimited (null) maxQty.',
          );
        }
        if (t.minQty <= prev.maxQty) {
          throw new ConflictException(
            'Bulk pricing tiers must not overlap.',
          );
        }
      }
    }

    try {
      return await this.prisma.$transaction(async (tx) => {
        if (typeof (tx as any).$executeRaw === 'function') {
          await tx.$executeRaw`SELECT 1 FROM "VendorOffering" WHERE id = ${offeringId} FOR UPDATE`;
        }

        const previousTiers = await tx.vendorPriceTier.findMany({
          where: { offeringId },
          orderBy: { minQty: 'asc' },
        });

        await tx.vendorPriceTier.deleteMany({ where: { offeringId } });

        const createdTiers = [];
        for (const t of sorted) {
          createdTiers.push(
            await tx.vendorPriceTier.create({
              data: {
                offeringId,
                minQty: t.minQty,
                maxQty: t.maxQty ?? null,
                unitPriceMinor: t.unitPriceMinor,
              },
            }),
          );
        }

        await this.priceHistoryService.recordPriceChange(tx, {
          offeringId,
          changeType: VendorPriceChangeType.TIER_UPDATE,
          pricingModel: offering.pricingModel,
          basePriceMinor: offering.basePriceMinor,
          currency: offering.currency,
          changedByUserId: user.id,
          reason: dto.reason,
          previous: {
            tiers: previousTiers.map((t) => ({
              minQty: t.minQty,
              maxQty: t.maxQty,
              unitPriceMinor: t.unitPriceMinor,
            })),
          },
          next: {
            tiers: createdTiers.map((t) => ({
              minQty: t.minQty,
              maxQty: t.maxQty,
              unitPriceMinor: t.unitPriceMinor,
            })),
          },
        });

        return createdTiers;
      });
    } catch (err) {
      if (this.isExclusionOrUniqueError(err)) {
        throw new ConflictException('Bulk pricing tiers overlap.');
      }
      throw err;
    }
  }

  async createNegotiatedPrice(
    offeringId: string,
    user: AuthenticatedOrgUser,
    dto: CreateNegotiatedPriceDto,
  ) {
    const { offering } = await this.offeringsService.assertOfferingAccess(
      offeringId,
      user,
    );

    const effectiveFrom = new Date(dto.effectiveFrom);
    const effectiveTo = dto.effectiveTo ? new Date(dto.effectiveTo) : null;
    if (Number.isNaN(effectiveFrom.getTime())) {
      throw new BadRequestException('Invalid effectiveFrom timestamp.');
    }
    if (effectiveTo && Number.isNaN(effectiveTo.getTime())) {
      throw new BadRequestException('Invalid effectiveTo timestamp.');
    }
    if (effectiveTo && effectiveTo.getTime() <= effectiveFrom.getTime()) {
      throw new BadRequestException(
        'effectiveTo must be strictly after effectiveFrom for half-open [from, to) intervals.',
      );
    }

    const buyerOrg = await this.prisma.organization.findUnique({
      where: { id: dto.buyerOrganizationId },
      select: { id: true, deletedAt: true },
    });
    if (!buyerOrg || buyerOrg.deletedAt) {
      throw new NotFoundException('Buyer organization not found.');
    }

    try {
      return await this.prisma.$transaction(async (tx) => {
        if (typeof (tx as any).$executeRaw === 'function') {
          await tx.$executeRaw`SELECT 1 FROM "VendorOffering" WHERE id = ${offeringId} FOR UPDATE`;
        }

        const overlapping = await tx.vendorBusinessPrice.findFirst({
          where: {
            offeringId,
            buyerOrganizationId: dto.buyerOrganizationId,
            isActive: true,
            AND: [
              effectiveTo ? { effectiveFrom: { lt: effectiveTo } } : {},
              {
                OR: [
                  { effectiveTo: null },
                  { effectiveTo: { gt: effectiveFrom } },
                ],
              },
            ],
          },
        });
        if (overlapping) {
          throw new ConflictException(
            'Negotiated price effective interval overlaps an existing active price for this buyer.',
          );
        }

        const created = await tx.vendorBusinessPrice.create({
          data: {
            offeringId,
            buyerOrganizationId: dto.buyerOrganizationId,
            unitPriceMinor: dto.unitPriceMinor,
            effectiveFrom,
            effectiveTo,
            isActive: true,
          },
        });

        await this.priceHistoryService.recordPriceChange(tx, {
          offeringId,
          changeType: VendorPriceChangeType.NEGOTIATED_PRICE,
          pricingModel: offering.pricingModel,
          basePriceMinor: offering.basePriceMinor,
          currency: offering.currency,
          changedByUserId: user.id,
          reason: dto.reason,
          previous: null,
          next: {
            negotiatedPriceId: created.id,
            buyerOrganizationId: created.buyerOrganizationId,
            unitPriceMinor: created.unitPriceMinor,
            effectiveFrom: created.effectiveFrom.toISOString(),
            effectiveTo: created.effectiveTo?.toISOString() ?? null,
          },
        });

        return created;
      });
    } catch (err) {
      if (this.isExclusionOrUniqueError(err)) {
        throw new ConflictException(
          'Negotiated price effective interval overlaps an existing active price for this buyer.',
        );
      }
      throw err;
    }
  }

  async deactivateNegotiatedPrice(
    offeringId: string,
    priceId: string,
    user: AuthenticatedOrgUser,
    reason?: string,
  ) {
    const { offering } = await this.offeringsService.assertOfferingAccess(
      offeringId,
      user,
    );

    return this.prisma.$transaction(async (tx) => {
      const existing = await tx.vendorBusinessPrice.findFirst({
        where: { id: priceId, offeringId },
      });
      if (!existing) {
        throw new NotFoundException('Negotiated price not found.');
      }

      const updated = await tx.vendorBusinessPrice.update({
        where: { id: priceId },
        data: { isActive: false },
      });

      await this.priceHistoryService.recordPriceChange(tx, {
        offeringId,
        changeType: VendorPriceChangeType.NEGOTIATED_PRICE,
        pricingModel: offering.pricingModel,
        basePriceMinor: offering.basePriceMinor,
        currency: offering.currency,
        changedByUserId: user.id,
        reason: reason || 'Deactivated negotiated price',
        previous: {
          negotiatedPriceId: existing.id,
          buyerOrganizationId: existing.buyerOrganizationId,
          unitPriceMinor: existing.unitPriceMinor,
          isActive: existing.isActive,
        },
        next: {
          negotiatedPriceId: updated.id,
          isActive: false,
        },
      });

      return updated;
    });
  }
}
