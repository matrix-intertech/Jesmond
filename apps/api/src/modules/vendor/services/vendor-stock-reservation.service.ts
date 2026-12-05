import {
  BadRequestException,
  ConflictException,
  Injectable,
} from '@nestjs/common';
import {
  Prisma,
  VendorInventoryMode,
  VendorOfferingType,
  VendorStockMovementType,
  VendorStockReservationStatus,
} from '@prisma/client';

export interface ReservableOrderItem {
  id: string;
  offeringId: string | null;
  isCustomItem?: boolean;
  offeringName: string;
  offeringType: VendorOfferingType;
  inventoryMode: VendorInventoryMode;
  inventoryId: string | null;
  quantity: number;
}

@Injectable()
export class VendorStockReservationService {
  async reserveForOrderItems(
    tx: Prisma.TransactionClient,
    orderId: string,
    items: ReservableOrderItem[],
  ) {
    const trackedItems = items
      .filter(
        (item) =>
          !item.isCustomItem &&
          item.offeringId !== null &&
          item.offeringType === VendorOfferingType.PRODUCT &&
          item.inventoryMode === VendorInventoryMode.FULL_INVENTORY &&
          item.inventoryId !== null,
      )
      .sort((a, b) => a.inventoryId!.localeCompare(b.inventoryId!));

    if (trackedItems.length === 0) {
      return [];
    }

    // Aggregate quantities per inventoryId in case multiple lines reference the same inventory
    const qtyByInventory = new Map<string, number>();
    for (const item of trackedItems) {
      qtyByInventory.set(
        item.inventoryId!,
        (qtyByInventory.get(item.inventoryId!) ?? 0) + item.quantity,
      );
    }

    const sortedInventoryIds = Array.from(qtyByInventory.keys()).sort();
    for (const inventoryId of sortedInventoryIds) {
      const neededQty = qtyByInventory.get(inventoryId)!;
      let currentOnHand = 0;
      let currentReserved = 0;

      if (typeof (tx as any).$queryRaw === 'function') {
        const locked = await tx.$queryRaw<
          Array<{ id: string; onHandQty: number; reservedQty: number }>
        >`
          SELECT id, "onHandQty", "reservedQty"
          FROM "VendorInventory"
          WHERE id = ${inventoryId}
          FOR UPDATE
        `;
        if (!locked[0]) {
          throw new BadRequestException(
            `Inventory record ${inventoryId} not found.`,
          );
        }
        currentOnHand = locked[0].onHandQty;
        currentReserved = locked[0].reservedQty;
      } else {
        const inv = await tx.vendorInventory.findUnique({
          where: { id: inventoryId },
        });
        if (!inv) {
          throw new BadRequestException(
            `Inventory record ${inventoryId} not found.`,
          );
        }
        currentOnHand = inv.onHandQty;
        currentReserved = inv.reservedQty;
      }

      const availableQty = currentOnHand - currentReserved;
      if (availableQty < neededQty) {
        throw new ConflictException(
          `Insufficient available stock for inventory ${inventoryId}: available=${availableQty}, requested=${neededQty}.`,
        );
      }

      await tx.vendorInventory.update({
        where: { id: inventoryId },
        data: { reservedQty: currentReserved + neededQty },
      });
    }

    const reservations = [];
    for (const item of trackedItems) {
      reservations.push(
        await tx.vendorStockReservation.create({
          data: {
            orderId,
            orderItemId: item.id,
            inventoryId: item.inventoryId!,
            quantity: item.quantity,
            status: VendorStockReservationStatus.ACTIVE,
          },
        }),
      );
    }

    return reservations;
  }

  async releaseForOrder(tx: Prisma.TransactionClient, orderId: string) {
    let activeReservations: Array<{
      id: string;
      inventoryId: string;
      quantity: number;
    }> = [];

    if (typeof (tx as any).$queryRaw === 'function') {
      activeReservations = await tx.$queryRaw<
        Array<{ id: string; inventoryId: string; quantity: number }>
      >`
        SELECT id, "inventoryId", quantity
        FROM "VendorStockReservation"
        WHERE "orderId" = ${orderId} AND status = 'ACTIVE'
        ORDER BY "inventoryId" ASC
        FOR UPDATE
      `;
    } else {
      activeReservations = await tx.vendorStockReservation.findMany({
        where: { orderId, status: VendorStockReservationStatus.ACTIVE },
        orderBy: { inventoryId: 'asc' },
        select: { id: true, inventoryId: true, quantity: true },
      });
    }

    if (activeReservations.length === 0) {
      return [];
    }

    const qtyByInventory = new Map<string, number>();
    for (const r of activeReservations) {
      qtyByInventory.set(
        r.inventoryId,
        (qtyByInventory.get(r.inventoryId) ?? 0) + r.quantity,
      );
    }

    for (const inventoryId of Array.from(qtyByInventory.keys()).sort()) {
      const releaseQty = qtyByInventory.get(inventoryId)!;
      let currentReserved = 0;

      if (typeof (tx as any).$queryRaw === 'function') {
        const locked = await tx.$queryRaw<
          Array<{ id: string; reservedQty: number }>
        >`
          SELECT id, "reservedQty"
          FROM "VendorInventory"
          WHERE id = ${inventoryId}
          FOR UPDATE
        `;
        currentReserved = locked[0]?.reservedQty ?? 0;
      } else {
        const inv = await tx.vendorInventory.findUnique({
          where: { id: inventoryId },
        });
        currentReserved = inv?.reservedQty ?? 0;
      }

      if (currentReserved < releaseQty) {
        throw new ConflictException(
          `Cannot release ${releaseQty} units from inventory ${inventoryId}; only ${currentReserved} reserved.`,
        );
      }

      await tx.vendorInventory.update({
        where: { id: inventoryId },
        data: { reservedQty: currentReserved - releaseQty },
      });
    }

    const now = new Date();
    await tx.vendorStockReservation.updateMany({
      where: {
        id: { in: activeReservations.map((r) => r.id) },
        status: VendorStockReservationStatus.ACTIVE,
      },
      data: {
        status: VendorStockReservationStatus.RELEASED,
        releasedAt: now,
      },
    });

    return activeReservations;
  }

  async consumeForOrder(
    tx: Prisma.TransactionClient,
    params: { orderId: string; orderNumber: string; actorUserId: string },
  ) {
    let activeReservations: Array<{
      id: string;
      inventoryId: string;
      quantity: number;
    }> = [];

    if (typeof (tx as any).$queryRaw === 'function') {
      activeReservations = await tx.$queryRaw<
        Array<{ id: string; inventoryId: string; quantity: number }>
      >`
        SELECT id, "inventoryId", quantity
        FROM "VendorStockReservation"
        WHERE "orderId" = ${params.orderId} AND status = 'ACTIVE'
        ORDER BY "inventoryId" ASC
        FOR UPDATE
      `;
    } else {
      activeReservations = await tx.vendorStockReservation.findMany({
        where: {
          orderId: params.orderId,
          status: VendorStockReservationStatus.ACTIVE,
        },
        orderBy: { inventoryId: 'asc' },
        select: { id: true, inventoryId: true, quantity: true },
      });
    }

    if (activeReservations.length === 0) {
      return [];
    }

    const qtyByInventory = new Map<string, number>();
    for (const r of activeReservations) {
      qtyByInventory.set(
        r.inventoryId,
        (qtyByInventory.get(r.inventoryId) ?? 0) + r.quantity,
      );
    }

    for (const inventoryId of Array.from(qtyByInventory.keys()).sort()) {
      const consumeQty = qtyByInventory.get(inventoryId)!;
      let currentOnHand = 0;
      let currentReserved = 0;

      if (typeof (tx as any).$queryRaw === 'function') {
        const locked = await tx.$queryRaw<
          Array<{ id: string; onHandQty: number; reservedQty: number }>
        >`
          SELECT id, "onHandQty", "reservedQty"
          FROM "VendorInventory"
          WHERE id = ${inventoryId}
          FOR UPDATE
        `;
        currentOnHand = locked[0]?.onHandQty ?? 0;
        currentReserved = locked[0]?.reservedQty ?? 0;
      } else {
        const inv = await tx.vendorInventory.findUnique({
          where: { id: inventoryId },
        });
        currentOnHand = inv?.onHandQty ?? 0;
        currentReserved = inv?.reservedQty ?? 0;
      }

      if (currentOnHand < consumeQty || currentReserved < consumeQty) {
        throw new ConflictException(
          `Cannot consume ${consumeQty} units from inventory ${inventoryId}: onHand=${currentOnHand}, reserved=${currentReserved}.`,
        );
      }

      const newOnHandQty = currentOnHand - consumeQty;
      const newReservedQty = currentReserved - consumeQty;

      await tx.vendorInventory.update({
        where: { id: inventoryId },
        data: {
          onHandQty: newOnHandQty,
          reservedQty: newReservedQty,
        },
      });

      await tx.vendorStockMovement.create({
        data: {
          inventoryId,
          type: VendorStockMovementType.OUT,
          qtyDelta: -consumeQty,
          balanceAfter: newOnHandQty,
          referenceType: 'VENDOR_ORDER',
          referenceId: params.orderId,
          reason: `Procurement order completed: ${params.orderNumber}`,
          actorUserId: params.actorUserId,
        },
      });
    }

    const now = new Date();
    await tx.vendorStockReservation.updateMany({
      where: {
        id: { in: activeReservations.map((r) => r.id) },
        status: VendorStockReservationStatus.ACTIVE,
      },
      data: {
        status: VendorStockReservationStatus.CONSUMED,
        consumedAt: now,
      },
    });

    return activeReservations;
  }
}
