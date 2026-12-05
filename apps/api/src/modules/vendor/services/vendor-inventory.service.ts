import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, VendorStockMovementType } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import {
  AdjustVendorInventoryDto,
  CreateVendorInventoryDto,
  UpdateInventoryThresholdDto,
} from '../dto/vendor-catalogue.dto';
import { VendorAccessService } from './vendor-access.service';
import { AuthenticatedOrgUser } from './vendor-onboarding.service';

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
    return {
      ...inv,
      availableQty,
      isOutOfStock: availableQty <= 0,
      isLowStock:
        inv.lowStockThreshold !== null && availableQty <= inv.lowStockThreshold,
    };
  }

  async getInventoryForOffering(
    offeringId: string,
    user: AuthenticatedOrgUser,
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

    const rows = await this.prisma.vendorInventory.findMany({
      where: {
        offeringId,
        ...(!scope.hasGlobalProfileAccess
          ? { locationId: { in: scope.allowedLocationIds } }
          : {}),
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
  ) {
    const offering = await this.prisma.vendorOffering.findUnique({
      where: { id: offeringId },
      select: {
        id: true,
        profileId: true,
        unitOfMeasure: true,
        deletedAt: true,
      },
    });
    if (!offering || offering.deletedAt) {
      throw new NotFoundException('Vendor offering not found.');
    }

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
  ) {
    if (dto.qtyDelta === 0) {
      throw new BadRequestException('qtyDelta must be non-zero.');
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

    const invMeta = await this.prisma.vendorInventory.findUnique({
      where: { id: inventoryId },
      include: {
        offering: { select: { id: true, profileId: true, deletedAt: true } },
      },
    });
    if (!invMeta || invMeta.offering.deletedAt) {
      throw new NotFoundException('Vendor inventory record not found.');
    }

    await this.accessService.assertStaffHasProfileAccess(
      invMeta.offering.profileId,
      user,
      { locationId: invMeta.locationId ?? undefined },
    );

    const updated = await this.prisma.$transaction(async (tx) => {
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

      const saved = await tx.vendorInventory.update({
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

      return saved;
    });

    return this.withDerivedFields(updated);
  }

  async updateThreshold(
    inventoryId: string,
    user: AuthenticatedOrgUser,
    dto: UpdateInventoryThresholdDto,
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
