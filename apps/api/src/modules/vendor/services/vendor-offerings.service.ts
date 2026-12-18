import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  Prisma,
  VendorAccountStatus,
  VendorOfferingStatus,
  VendorOfferingType,
  VendorPriceChangeType,
  VendorPricingModel,
} from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import {
  CreateVendorOfferingDto,
  ListVendorOfferingsQueryDto,
  UpdateVendorOfferingDto,
} from '../dto/vendor-catalogue.dto';
import { VendorAccessService } from './vendor-access.service';
import { AuthenticatedOrgUser } from './vendor-onboarding.service';
import { VendorPriceHistoryService } from './vendor-price-history.service';

@Injectable()
export class VendorOfferingsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly accessService: VendorAccessService,
    private readonly priceHistoryService: VendorPriceHistoryService,
  ) {}

  validatePricingModelCompatibility(
    type: VendorOfferingType,
    pricingModel: VendorPricingModel,
    basePriceMinor: number | null | undefined,
  ) {
    if (
      type !== VendorOfferingType.SERVICE &&
      pricingModel === VendorPricingModel.HOURLY
    ) {
      throw new BadRequestException(
        'HOURLY pricing model is only supported for SERVICE offerings.',
      );
    }
    if (
      pricingModel !== VendorPricingModel.QUOTE_REQUIRED &&
      (basePriceMinor === null || basePriceMinor === undefined)
    ) {
      throw new BadRequestException(
        `basePriceMinor is required for ${pricingModel} pricing.`,
      );
    }
  }

  private normalizeSku(sku?: string | null): string | null {
    if (sku === undefined || sku === null) return null;
    const trimmed = sku.trim().toUpperCase();
    return trimmed.length > 0 ? trimmed : null;
  }

  private normalizeCurrency(currency?: string): string {
    return (currency || 'AUD').trim().toUpperCase();
  }

  async assertOfferingAccess(
    offeringId: string,
    user: AuthenticatedOrgUser,
    options?: { allowLocationScopedRead?: boolean; allowArchived?: boolean },
  ) {
    const offering = await this.prisma.vendorOffering.findUnique({
      where: { id: offeringId },
      include: {
        vendorAccount: { select: { id: true, status: true, organizationId: true } },
      },
    });
    if (!offering || offering.deletedAt) {
      throw new NotFoundException('Vendor offering not found.');
    }
    if (
      !options?.allowArchived &&
      offering.status === VendorOfferingStatus.ARCHIVED
    ) {
      throw new BadRequestException('Archived offering cannot be modified.');
    }

    const scope = await this.accessService.assertStaffHasProfileAccess(
      offering.profileId,
      user,
      { allowLocationScopedRead: options?.allowLocationScopedRead ?? false },
    );

    return { offering, scope };
  }

  async createOffering(
    profileId: string,
    user: AuthenticatedOrgUser,
    dto: CreateVendorOfferingDto,
  ) {
    await this.accessService.assertStaffHasProfileAccess(profileId, user);
    const profile = await this.accessService.assertProfileOwnedByOrg(
      profileId,
      user.organizationId!,
    );

    this.validatePricingModelCompatibility(
      dto.type,
      dto.pricingModel,
      dto.basePriceMinor,
    );

    if (dto.categoryId) {
      const cat = await this.prisma.vendorCategory.findFirst({
        where: { id: dto.categoryId, isActive: true },
        select: { id: true },
      });
      if (!cat) {
        throw new BadRequestException('Invalid or inactive categoryId.');
      }
    }

    const sku = this.normalizeSku(dto.sku);
    const currency = this.normalizeCurrency(dto.currency);

    try {
      return await this.prisma.$transaction(async (tx) => {
        const created = await tx.vendorOffering.create({
          data: {
            vendorAccountId: profile.vendorAccount.id,
            profileId,
            categoryId: dto.categoryId ?? null,
            type: dto.type,
            name: dto.name.trim(),
            sku,
            description: dto.description?.trim() ?? null,
            unitOfMeasure: dto.unitOfMeasure?.trim() || 'UNIT',
            pricingModel: dto.pricingModel,
            basePriceMinor: dto.basePriceMinor ?? null,
            currency,
            minOrderQty: dto.minOrderQty ?? 1,
            minOrderValueMinor: dto.minOrderValueMinor ?? null,
            inventoryMode: dto.inventoryMode ?? 'BASIC_AVAILABILITY',
            status: VendorOfferingStatus.DRAFT,
            isActive: true,
          },
        });

        await this.priceHistoryService.recordPriceChange(tx, {
          offeringId: created.id,
          changeType: VendorPriceChangeType.BASE_PRICE,
          pricingModel: created.pricingModel,
          basePriceMinor: created.basePriceMinor,
          currency: created.currency,
          changedByUserId: user.id,
          reason: 'Initial offering pricing',
          previous: null,
          next: {
            pricingModel: created.pricingModel,
            basePriceMinor: created.basePriceMinor,
            currency: created.currency,
          },
        });

        return created;
      });
    } catch (err) {
      if (
        err instanceof Prisma.PrismaClientKnownRequestError &&
        err.code === 'P2002'
      ) {
        throw new ConflictException(
          'An active offering with this SKU already exists in this profile.',
        );
      }
      throw err;
    }
  }

  async listOfferings(
    profileId: string,
    user: AuthenticatedOrgUser,
    query: ListVendorOfferingsQueryDto,
  ) {
    await this.accessService.assertStaffHasProfileAccess(profileId, user, {
      allowLocationScopedRead: true,
    });

    const parsedPage = query.page ? Number.parseInt(query.page, 10) : 1;
    const parsedLimit = query.limit ? Number.parseInt(query.limit, 10) : 20;
    const safePage =
      Number.isFinite(parsedPage) && parsedPage >= 1 ? parsedPage : 1;
    const safeLimit =
      Number.isFinite(parsedLimit) && parsedLimit >= 1
        ? Math.min(100, parsedLimit)
        : 20;

    const where: Prisma.VendorOfferingWhereInput = {
      profileId,
      deletedAt: null,
      ...(query.status ? { status: query.status } : {}),
      ...(query.type ? { type: query.type } : {}),
      ...(query.search?.trim()
        ? {
            OR: [
              { name: { contains: query.search.trim(), mode: 'insensitive' } },
              { sku: { contains: query.search.trim(), mode: 'insensitive' } },
            ],
          }
        : {}),
    };

    const [items, total] = await Promise.all([
      this.prisma.vendorOffering.findMany({
        where,
        skip: (safePage - 1) * safeLimit,
        take: safeLimit,
        orderBy: { createdAt: 'desc' },
        include: {
          category: { select: { id: true, name: true, slug: true } },
          media: { orderBy: { displayOrder: 'asc' }, take: 1 },
          inventories: {
            select: {
              id: true,
              locationId: true,
              onHandQty: true,
              reservedQty: true,
              lowStockThreshold: true,
              unitOfMeasure: true,
              location: { select: { id: true, name: true } },
            },
          },
        },
      }),
      this.prisma.vendorOffering.count({ where }),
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

  async getOffering(offeringId: string, user: AuthenticatedOrgUser) {
    await this.assertOfferingAccess(offeringId, user, {
      allowLocationScopedRead: true,
      allowArchived: true,
    });

    return this.prisma.vendorOffering.findUnique({
      where: { id: offeringId },
      include: {
        category: true,
        media: { orderBy: { displayOrder: 'asc' } },
        priceTiers: { orderBy: { minQty: 'asc' } },
        businessPrices: {
          where: { isActive: true },
          orderBy: { effectiveFrom: 'desc' },
        },
      },
    });
  }

  async updateOffering(
    offeringId: string,
    user: AuthenticatedOrgUser,
    dto: UpdateVendorOfferingDto,
  ) {
    const { offering } = await this.assertOfferingAccess(offeringId, user);

    const nextPricingModel = dto.pricingModel ?? offering.pricingModel;
    const nextBasePrice =
      dto.basePriceMinor !== undefined
        ? dto.basePriceMinor
        : offering.basePriceMinor;

    this.validatePricingModelCompatibility(
      offering.type,
      nextPricingModel,
      nextBasePrice,
    );

    if (dto.categoryId) {
      const cat = await this.prisma.vendorCategory.findFirst({
        where: { id: dto.categoryId, isActive: true },
        select: { id: true },
      });
      if (!cat) {
        throw new BadRequestException('Invalid or inactive categoryId.');
      }
    }

    const nextCurrency = dto.currency
      ? this.normalizeCurrency(dto.currency)
      : offering.currency;
    const nextSku =
      dto.sku !== undefined ? this.normalizeSku(dto.sku) : offering.sku;

    const pricingChanged =
      nextPricingModel !== offering.pricingModel ||
      nextBasePrice !== offering.basePriceMinor ||
      nextCurrency !== offering.currency;

    try {
      return await this.prisma.$transaction(async (tx) => {
        const updated = await tx.vendorOffering.update({
          where: { id: offeringId },
          data: {
            ...(dto.name !== undefined && { name: dto.name.trim() }),
            ...(dto.sku !== undefined && { sku: nextSku }),
            ...(dto.description !== undefined && {
              description: dto.description?.trim() ?? null,
            }),
            ...(dto.categoryId !== undefined && { categoryId: dto.categoryId }),
            ...(dto.unitOfMeasure !== undefined && {
              unitOfMeasure: dto.unitOfMeasure.trim(),
            }),
            ...(dto.pricingModel !== undefined && {
              pricingModel: dto.pricingModel,
            }),
            ...(dto.basePriceMinor !== undefined && {
              basePriceMinor: dto.basePriceMinor,
            }),
            ...(dto.currency !== undefined && { currency: nextCurrency }),
            ...(dto.minOrderQty !== undefined && {
              minOrderQty: dto.minOrderQty,
            }),
            ...(dto.minOrderValueMinor !== undefined && {
              minOrderValueMinor: dto.minOrderValueMinor,
            }),
            ...(dto.inventoryMode !== undefined && {
              inventoryMode: dto.inventoryMode,
            }),
            ...(dto.isActive !== undefined && { isActive: dto.isActive }),
          },
        });

        if (pricingChanged) {
          await this.priceHistoryService.recordPriceChange(tx, {
            offeringId,
            changeType:
              nextPricingModel !== offering.pricingModel
                ? VendorPriceChangeType.PRICING_MODEL
                : VendorPriceChangeType.BASE_PRICE,
            pricingModel: updated.pricingModel,
            basePriceMinor: updated.basePriceMinor,
            currency: updated.currency,
            changedByUserId: user.id,
            reason: dto.reason,
            previous: {
              pricingModel: offering.pricingModel,
              basePriceMinor: offering.basePriceMinor,
              currency: offering.currency,
            },
            next: {
              pricingModel: updated.pricingModel,
              basePriceMinor: updated.basePriceMinor,
              currency: updated.currency,
            },
          });
        }

        return updated;
      });
    } catch (err) {
      if (
        err instanceof Prisma.PrismaClientKnownRequestError &&
        err.code === 'P2002'
      ) {
        throw new ConflictException(
          'An active offering with this SKU already exists in this profile.',
        );
      }
      throw err;
    }
  }

  async publishOffering(offeringId: string, user: AuthenticatedOrgUser) {
    const { offering } = await this.assertOfferingAccess(offeringId, user);
    if (offering.vendorAccount.status !== VendorAccountStatus.APPROVED) {
      throw new ForbiddenException(
        'Vendor account must be APPROVED before publishing offerings.',
      );
    }

    this.validatePricingModelCompatibility(
      offering.type,
      offering.pricingModel,
      offering.basePriceMinor,
    );

    return this.prisma.vendorOffering.update({
      where: { id: offeringId },
      data: { status: VendorOfferingStatus.PUBLISHED, isActive: true },
    });
  }

  async unpublishOffering(offeringId: string, user: AuthenticatedOrgUser) {
    const { offering } = await this.assertOfferingAccess(offeringId, user);
    if (offering.status !== VendorOfferingStatus.PUBLISHED) {
      throw new BadRequestException(
        'Only PUBLISHED offerings can be unpublished.',
      );
    }

    return this.prisma.vendorOffering.update({
      where: { id: offeringId },
      data: { status: VendorOfferingStatus.DRAFT },
    });
  }

  async archiveOffering(offeringId: string, user: AuthenticatedOrgUser) {
    await this.assertOfferingAccess(offeringId, user, { allowArchived: true });
    return this.prisma.vendorOffering.update({
      where: { id: offeringId },
      data: { status: VendorOfferingStatus.ARCHIVED, isActive: false },
    });
  }

  async softDeleteOffering(offeringId: string, user: AuthenticatedOrgUser) {
    await this.assertOfferingAccess(offeringId, user, { allowArchived: true });
    return this.prisma.vendorOffering.update({
      where: { id: offeringId },
      data: { deletedAt: new Date(), isActive: false },
    });
  }
}
