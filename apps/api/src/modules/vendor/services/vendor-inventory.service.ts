import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  Prisma,
  VendorBranchScope,
  VendorInventoryMode,
  VendorOfferingType,
  VendorStockMovementType,
} from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import {
  AdjustVendorInventoryDto,
  CreateVendorInventoryDto,
  ListVendorInventoryQueryDto,
  UpdateInventoryThresholdDto,
} from '../dto/vendor-catalogue.dto';
import {
  assertVendorProfileAccess,
  isBusinessRestricted,
  VendorAccessContext,
} from '../guards/vendor-permission.guard';
import { VendorAccessService } from './vendor-access.service';
import { AuthenticatedOrgUser } from './vendor-onboarding.service';

export type VendorStockStatus = 'IN_STOCK' | 'LOW_STOCK' | 'OUT_OF_STOCK';

@Injectable()
export class VendorInventoryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly accessService: VendorAccessService,
  ) {}

  private withDerivedFields<
    T extends { onHandQty: number; reservedQty: number; lowStockThreshold: number | null },
  >(inv: T) {
    const availableQty = inv.onHandQty - inv.reservedQty;
    const isOutOfStock = availableQty <= 0;
    const isLowStock =
      inv.lowStockThreshold !== null && availableQty <= inv.lowStockThreshold;
    const stockStatus: VendorStockStatus = isOutOfStock
      ? 'OUT_OF_STOCK'
      : isLowStock
        ? 'LOW_STOCK'
        : 'IN_STOCK';
    return {
      ...inv,
      availableQty,
      isOutOfStock,
      isLowStock,
      stockStatus,
    };
  }

  private assertBranchAccess(
    locationId: string | null | undefined,
    accessCtx?: VendorAccessContext,
  ) {
    if (
      !accessCtx ||
      accessCtx.isOwner ||
      accessCtx.branchScope !== VendorBranchScope.ASSIGNED_BRANCHES
    ) {
      return;
    }
    if (!locationId || !accessCtx.assignedLocationIds.includes(locationId)) {
      throw new ForbiddenException(
        'You do not have branch access to manage inventory at this location.',
      );
    }
  }

  private getAllowedLocationFilter(
    requestedLocationId: string | undefined,
    accessCtx?: VendorAccessContext,
  ): { allowed: boolean; locationWhere?: Prisma.VendorInventoryWhereInput } {
    if (
      !accessCtx ||
      accessCtx.isOwner ||
      accessCtx.branchScope !== VendorBranchScope.ASSIGNED_BRANCHES
    ) {
      return {
        allowed: true,
        locationWhere: requestedLocationId
          ? { locationId: requestedLocationId }
          : undefined,
      };
    }

    if (accessCtx.assignedLocationIds.length === 0) {
      return { allowed: false };
    }

    if (requestedLocationId) {
      if (!accessCtx.assignedLocationIds.includes(requestedLocationId)) {
        throw new ForbiddenException(
          'You do not have access to the requested branch location.',
        );
      }
      return { allowed: true, locationWhere: { locationId: requestedLocationId } };
    }

    return {
      allowed: true,
      locationWhere: { locationId: { in: accessCtx.assignedLocationIds } },
    };
  }

  async getInventoryDashboard(
    vendorAccountId: string,
    user: AuthenticatedOrgUser,
    query: ListVendorInventoryQueryDto,
    accessCtx?: VendorAccessContext,
  ) {
    if (!user?.organizationId && !this.accessService.isPlatformAdmin(user)) {
      throw new ForbiddenException('Organization context is required.');
    }

    const vendorAccount = await this.prisma.vendorAccount.findUnique({
      where: { id: vendorAccountId },
      select: { id: true, organizationId: true },
    });
    if (!vendorAccount) {
      throw new NotFoundException('Vendor account not found.');
    }
    if (
      !this.accessService.isPlatformAdmin(user) &&
      vendorAccount.organizationId !== user.organizationId
    ) {
      throw new ForbiddenException(
        'You do not have access to this vendor account inventory.',
      );
    }

    if (query.profileId) {
      assertVendorProfileAccess(
        accessCtx,
        query.profileId,
        'You do not have access to inventory for this vendor business.',
      );
      await this.accessService.assertStaffHasProfileAccess(
        query.profileId,
        user,
        { allowLocationScopedRead: true },
      );
    }

    const businessRestricted = isBusinessRestricted(accessCtx);
    const allowedProfileIds = businessRestricted
      ? accessCtx!.assignedProfileIds
      : undefined;

    const branchFilter = this.getAllowedLocationFilter(
      query.locationId,
      accessCtx,
    );

    const parsedPage = query.page ? Number.parseInt(query.page, 10) : 1;
    const parsedLimit = query.limit ? Number.parseInt(query.limit, 10) : 20;
    const safePage =
      Number.isFinite(parsedPage) && parsedPage >= 1 ? parsedPage : 1;
    const safeLimit =
      Number.isFinite(parsedLimit) && parsedLimit >= 1
        ? Math.min(100, parsedLimit)
        : 20;

    if (!branchFilter.allowed || (businessRestricted && allowedProfileIds!.length === 0)) {
      return {
        summary: {
          totalCatalogueProducts: 0,
          trackedInventoryRecords: 0,
          totalOnHandUnits: 0,
          totalReservedUnits: 0,
          totalAvailableUnits: 0,
          inStockCount: 0,
          lowStockCount: 0,
          outOfStockCount: 0,
          inventoryValueMinor: 0,
          valuedRecordsCount: 0,
          currency: 'AUD',
        },
        items: [],
        untrackedOfferings: [],
        recentMovements: [],
        pagination: {
          page: safePage,
          limit: safeLimit,
          total: 0,
          totalPages: 0,
        },
      };
    }

    const search = query.search?.trim();
    const offeringWhere: Prisma.VendorOfferingWhereInput = {
      vendorAccountId,
      deletedAt: null,
      type: VendorOfferingType.PRODUCT,
      ...(query.profileId
        ? { profileId: query.profileId }
        : businessRestricted
          ? { profileId: { in: allowedProfileIds! } }
          : {}),
      ...(query.categoryId ? { categoryId: query.categoryId } : {}),
      ...(search
        ? {
            OR: [
              { name: { contains: search, mode: 'insensitive' } },
              { sku: { contains: search, mode: 'insensitive' } },
            ],
          }
        : {}),
    };

    const where: Prisma.VendorInventoryWhereInput = {
      ...(branchFilter.locationWhere ?? {}),
      offering: offeringWhere,
    };

    const [allRows, totalCatalogueProducts, productOfferings, recentMovements] =
      await Promise.all([
        this.prisma.vendorInventory.findMany({
          where,
          include: {
            location: { select: { id: true, name: true } },
            offering: {
              select: {
                id: true,
                profileId: true,
                name: true,
                sku: true,
                type: true,
                status: true,
                isActive: true,
                inventoryMode: true,
                basePriceMinor: true,
                currency: true,
                unitOfMeasure: true,
                category: { select: { id: true, name: true } },
                profile: { select: { id: true, name: true } },
              },
            },
          },
          orderBy: [{ updatedAt: 'desc' }],
        }),
        this.prisma.vendorOffering.count({ where: offeringWhere }),
        this.prisma.vendorOffering.findMany({
          where: {
            ...offeringWhere,
            isActive: true,
          },
          select: {
            id: true,
            name: true,
            sku: true,
            profileId: true,
            unitOfMeasure: true,
            inventoryMode: true,
            basePriceMinor: true,
            currency: true,
            profile: { select: { id: true, name: true } },
            category: { select: { id: true, name: true } },
            inventories: {
              select: { id: true, locationId: true },
            },
          },
          orderBy: { name: 'asc' },
          take: 100,
        }),
        this.prisma.vendorStockMovement.findMany({
          where: {
            inventory: {
              ...(branchFilter.locationWhere ?? {}),
              offering: {
                vendorAccountId,
                deletedAt: null,
                ...(query.profileId ? { profileId: query.profileId } : {}),
              },
            },
          },
          include: {
            actorUser: {
              select: { id: true, firstName: true, lastName: true, email: true },
            },
            inventory: {
              select: {
                id: true,
                location: { select: { id: true, name: true } },
                offering: {
                  select: {
                    id: true,
                    name: true,
                    sku: true,
                    unitOfMeasure: true,
                    profileId: true,
                  },
                },
              },
            },
          },
          orderBy: { createdAt: 'desc' },
          take: 10,
        }),
      ]);

    const derived = allRows.map((row) => this.withDerivedFields(row));

    let totalOnHandUnits = 0;
    let totalReservedUnits = 0;
    let totalAvailableUnits = 0;
    let inStockCount = 0;
    let lowStockCount = 0;
    let outOfStockCount = 0;
    let inventoryValueMinor = 0;
    let valuedRecordsCount = 0;
    let currency = 'AUD';

    for (const row of derived) {
      totalOnHandUnits += row.onHandQty;
      totalReservedUnits += row.reservedQty;
      totalAvailableUnits += row.availableQty;
      if (row.stockStatus === 'OUT_OF_STOCK') outOfStockCount += 1;
      else if (row.stockStatus === 'LOW_STOCK') lowStockCount += 1;
      else inStockCount += 1;

      if (row.offering.basePriceMinor !== null && row.offering.basePriceMinor !== undefined) {
        inventoryValueMinor += Math.max(0, row.onHandQty) * row.offering.basePriceMinor;
        valuedRecordsCount += 1;
        currency = row.offering.currency || currency;
      }
    }

    const filtered = query.stockStatus
      ? derived.filter((r) => r.stockStatus === query.stockStatus)
      : derived;

    const total = filtered.length;
    const pagedItems = filtered.slice(
      (safePage - 1) * safeLimit,
      safePage * safeLimit,
    );

    const untrackedOfferings = productOfferings
      .filter((off) => {
        if (query.locationId) {
          return !off.inventories.some((inv) => inv.locationId === query.locationId);
        }
        return off.inventories.length === 0;
      })
      .slice(0, 50)
      .map(({ inventories: _invs, ...rest }) => rest);

    return {
      summary: {
        totalCatalogueProducts,
        trackedInventoryRecords: derived.length,
        totalOnHandUnits,
        totalReservedUnits,
        totalAvailableUnits,
        inStockCount,
        lowStockCount,
        outOfStockCount,
        inventoryValueMinor,
        valuedRecordsCount,
        currency,
      },
      items: pagedItems,
      untrackedOfferings,
      recentMovements: recentMovements.map((m) => ({
        ...m,
        previousQty: m.balanceAfter - m.qtyDelta,
      })),
      pagination: {
        page: safePage,
        limit: safeLimit,
        total,
        totalPages: Math.ceil(total / safeLimit),
      },
    };
  }

  async getInventoryForOffering(
    offeringId: string,
    user: AuthenticatedOrgUser,
    accessCtx?: VendorAccessContext,
  ) {
    const offering = await this.prisma.vendorOffering.findUnique({
      where: { id: offeringId },
      select: { id: true, profileId: true, deletedAt: true },
    });
    if (!offering || offering.deletedAt) {
      throw new NotFoundException('Vendor offering not found.');
    }

    const scope = await this.accessService.assertStaffHasProfileAccess(
      offering.profileId,
      user,
      { allowLocationScopedRead: true },
    );

    const branchFilter = this.getAllowedLocationFilter(undefined, accessCtx);
    if (!branchFilter.allowed) {
      return [];
    }

    const rows = await this.prisma.vendorInventory.findMany({
      where: {
        offeringId,
        ...(!scope.hasGlobalProfileAccess
          ? { locationId: { in: scope.allowedLocationIds } }
          : {}),
        ...(branchFilter.locationWhere ?? {}),
      },
      include: {
        location: { select: { id: true, name: true } },
      },
      orderBy: { createdAt: 'asc' },
    });

    return rows.map((row) => this.withDerivedFields(row));
  }

  async createInventory(
    offeringId: string,
    user: AuthenticatedOrgUser,
    dto: CreateVendorInventoryDto,
    accessCtx?: VendorAccessContext,
  ) {
    const offering = await this.prisma.vendorOffering.findUnique({
      where: { id: offeringId },
      select: {
        id: true,
        profileId: true,
        type: true,
        inventoryMode: true,
        unitOfMeasure: true,
        deletedAt: true,
      },
    });
    if (!offering || offering.deletedAt) {
      throw new NotFoundException('Vendor offering not found.');
    }

    this.assertBranchAccess(dto.locationId ?? null, accessCtx);

    // Location-scoped staff cannot create global (locationId: null) inventory
    await this.accessService.assertStaffHasProfileAccess(
      offering.profileId,
      user,
      { locationId: dto.locationId },
    );

    if (dto.locationId) {
      const loc = await this.prisma.vendorLocation.findFirst({
        where: { id: dto.locationId, profileId: offering.profileId },
        select: { id: true },
      });
      if (!loc) {
        throw new BadRequestException(
          'locationId does not belong to this offering profile.',
        );
      }
    }

    const initialQty = dto.initialQty ?? 0;

    try {
      const created = await this.prisma.$transaction(async (tx) => {
        const inv = await tx.vendorInventory.create({
          data: {
            offeringId,
            locationId: dto.locationId ?? null,
            onHandQty: initialQty,
            reservedQty: 0,
            lowStockThreshold: dto.lowStockThreshold ?? null,
            unitOfMeasure: dto.unitOfMeasure?.trim() || offering.unitOfMeasure,
          },
        });

        if (
          offering.type === VendorOfferingType.PRODUCT &&
          offering.inventoryMode === VendorInventoryMode.BASIC_AVAILABILITY &&
          typeof (tx as any).vendorOffering?.update === 'function'
        ) {
          await tx.vendorOffering.update({
            where: { id: offeringId },
            data: { inventoryMode: VendorInventoryMode.FULL_INVENTORY },
          });
        }

        if (initialQty > 0) {
          await tx.vendorStockMovement.create({
            data: {
              inventoryId: inv.id,
              type: VendorStockMovementType.IN,
              qtyDelta: initialQty,
              balanceAfter: initialQty,
              referenceType: 'INITIAL_STOCK',
              reason: 'Initial inventory balance',
              actorUserId: user.id,
            },
          });
        }

        return inv;
      });

      return this.withDerivedFields(created);
    } catch (err) {
      if (
        err instanceof Prisma.PrismaClientKnownRequestError &&
        err.code === 'P2002'
      ) {
        throw new ConflictException(
          'Inventory record already exists for this offering and location.',
        );
      }
      throw err;
    }
  }

  async adjustStock(
    inventoryId: string,
    user: AuthenticatedOrgUser,
    dto: AdjustVendorInventoryDto,
    accessCtx?: VendorAccessContext,
  ) {
    if (dto.qtyDelta === 0) {
      throw new BadRequestException('qtyDelta must be non-zero.');
    }
    if (!dto.reason || !dto.reason.trim()) {
      throw new BadRequestException('A reason is required for every stock adjustment.');
    }
    if (
      dto.type === VendorStockMovementType.IN &&
      dto.qtyDelta <= 0
    ) {
      throw new BadRequestException('IN stock movement requires positive qtyDelta.');
    }
    if (
      dto.type === VendorStockMovementType.OUT &&
      dto.qtyDelta >= 0
    ) {
      throw new BadRequestException('OUT stock movement requires negative qtyDelta.');
    }
    if (
      (dto.referenceType === 'STOCK_RECEIVED' ||
        dto.referenceType === 'MANUAL_INCREASE') &&
      dto.qtyDelta <= 0
    ) {
      throw new BadRequestException(
        `${dto.referenceType} requires a positive quantity adjustment.`,
      );
    }
    if (
      (dto.referenceType === 'MANUAL_DECREASE' ||
        dto.referenceType === 'DAMAGED_STOCK' ||
        dto.referenceType === 'EXPIRED_STOCK') &&
      dto.qtyDelta >= 0
    ) {
      throw new BadRequestException(
        `${dto.referenceType} requires a negative quantity adjustment.`,
      );
    }

    const invMeta = await this.prisma.vendorInventory.findUnique({
      where: { id: inventoryId },
      include: {
        offering: { select: { id: true, profileId: true, deletedAt: true } },
      },
    });
    if (!invMeta || invMeta.offering.deletedAt) {
      throw new NotFoundException('Vendor inventory record not found.');
    }

    this.assertBranchAccess(invMeta.locationId ?? null, accessCtx);

    await this.accessService.assertStaffHasProfileAccess(
      invMeta.offering.profileId,
      user,
      { locationId: invMeta.locationId ?? undefined },
    );

    const { saved, previousQty } = await this.prisma.$transaction(async (tx) => {
      let currentOnHand = invMeta.onHandQty;
      let currentReserved = invMeta.reservedQty;

      if (typeof (tx as any).$queryRaw === 'function') {
        const locked = await tx.$queryRaw<
          Array<{ id: string; onHandQty: number; reservedQty: number }>
        >`SELECT id, "onHandQty", "reservedQty" FROM "VendorInventory" WHERE id = ${inventoryId} FOR UPDATE`;
        if (!locked[0]) {
          throw new NotFoundException('Vendor inventory record not found.');
        }
        currentOnHand = locked[0].onHandQty;
        currentReserved = locked[0].reservedQty;
      }

      const newOnHandQty = currentOnHand + dto.qtyDelta;
      if (newOnHandQty < 0 || newOnHandQty < currentReserved) {
        throw new BadRequestException(
          `Insufficient stock: resulting onHandQty (${newOnHandQty}) cannot be less than reservedQty (${currentReserved}).`,
        );
      }

      const updatedRow = await tx.vendorInventory.update({
        where: { id: inventoryId },
        data: { onHandQty: newOnHandQty },
      });

      await tx.vendorStockMovement.create({
        data: {
          inventoryId,
          type: dto.type,
          qtyDelta: dto.qtyDelta,
          balanceAfter: newOnHandQty,
          referenceType: dto.referenceType ?? null,
          referenceId: dto.referenceId ?? null,
          reason: dto.reason.trim(),
          actorUserId: user.id,
        },
      });

      return { saved: updatedRow, previousQty: currentOnHand };
    });

    return {
      ...this.withDerivedFields(saved),
      previousQty,
    };
  }

  async updateThreshold(
    inventoryId: string,
    user: AuthenticatedOrgUser,
    dto: UpdateInventoryThresholdDto,
    accessCtx?: VendorAccessContext,
  ) {
    const invMeta = await this.prisma.vendorInventory.findUnique({
      where: { id: inventoryId },
      include: {
        offering: { select: { id: true, profileId: true, deletedAt: true } },
      },
    });
    if (!invMeta || invMeta.offering.deletedAt) {
      throw new NotFoundException('Vendor inventory record not found.');
    }

    this.assertBranchAccess(invMeta.locationId ?? null, accessCtx);

    await this.accessService.assertStaffHasProfileAccess(
      invMeta.offering.profileId,
      user,
      { locationId: invMeta.locationId ?? undefined },
    );

    const updated = await this.prisma.vendorInventory.update({
      where: { id: inventoryId },
      data: { lowStockThreshold: dto.lowStockThreshold ?? null },
    });

    return this.withDerivedFields(updated);
  }
}
