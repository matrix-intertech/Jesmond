import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import {
  UserRole,
  VendorBranchScope,
  VendorEmployeeStatus,
  VendorInventoryMode,
  VendorOfferingType,
  VendorStockMovementType,
  VendorStockReservationStatus,
} from '@prisma/client';
import {
  VENDOR_PERMISSIONS_KEY,
  VendorPermissionGuard,
} from './guards/vendor-permission.guard';
import { VendorInventoryController } from './controllers/vendor-inventory.controller';
import { VendorInventoryService } from './services/vendor-inventory.service';
import { VendorOrdersService } from './services/vendor-orders.service';
import { VendorStockMovementService } from './services/vendor-stock-movement.service';
import { VendorStockReservationService } from './services/vendor-stock-reservation.service';

describe('VendorInventory Management Suite', () => {
  const vendorOrgId = 'org-vendor-1';
  const otherOrgId = 'org-vendor-2';
  const vendorAccountId = 'va-1';
  const profileId = 'prof-1';
  const branchA = 'loc-a';
  const branchB = 'loc-b';
  const offeringId = 'off-1';
  const inventoryId = 'inv-1';

  const adminUser = {
    id: 'user-admin',
    email: 'admin@vendor.test',
    role: UserRole.ORG_STAFF,
    organizationId: vendorOrgId,
    orgRole: UserRole.ADMIN,
    permissions: ['*'],
  } as any;

  const branchAStaffCtx = {
    isOwner: false,
    employeeId: 'emp-a',
    roleSlug: 'staff',
    permissions: ['vendor.catalogue.view', 'vendor.catalogue.update'],
    branchScope: VendorBranchScope.ASSIGNED_BRANCHES,
    assignedLocationIds: [branchA],
  };

  const unassignedStaffCtx = {
    isOwner: false,
    employeeId: 'emp-none',
    roleSlug: 'staff',
    permissions: ['vendor.catalogue.view', 'vendor.catalogue.update'],
    branchScope: VendorBranchScope.ASSIGNED_BRANCHES,
    assignedLocationIds: [],
  };

  function makePrismaMock() {
    const mock: any = {
      vendorAccount: {
        findUnique: jest.fn().mockResolvedValue({
          id: vendorAccountId,
          organizationId: vendorOrgId,
        }),
      },
      vendorInventory: {
        findUnique: jest.fn(),
        findMany: jest.fn().mockResolvedValue([]),
        create: jest.fn(),
        update: jest.fn(),
      },
      vendorOffering: {
        findUnique: jest.fn(),
        findMany: jest.fn().mockResolvedValue([]),
        count: jest.fn().mockResolvedValue(0),
      },
      vendorLocation: {
        findFirst: jest.fn(),
      },
      vendorStockMovement: {
        create: jest.fn(),
        findMany: jest.fn().mockResolvedValue([]),
        count: jest.fn().mockResolvedValue(0),
      },
      $queryRaw: jest.fn(),
      $transaction: jest.fn(),
    };
    mock.$transaction.mockImplementation(async (cb: any) => cb(mock));
    return mock;
  }

  function makeAccessServiceMock() {
    return {
      isPlatformAdmin: jest.fn().mockReturnValue(false),
      assertStaffHasProfileAccess: jest.fn().mockResolvedValue({
        isOrgAdmin: true,
        hasGlobalProfileAccess: true,
        allowedLocationIds: [],
      }),
    } as any;
  }

  it('prevents cross-vendor access to inventory dashboard and movements', async () => {
    const prisma = makePrismaMock();
    const accessService = makeAccessServiceMock();
    const invService = new VendorInventoryService(prisma, accessService);
    const movService = new VendorStockMovementService(prisma, accessService);

    const otherVendorUser = { ...adminUser, organizationId: otherOrgId };

    await expect(
      invService.getInventoryDashboard(vendorAccountId, otherVendorUser, {}),
    ).rejects.toThrow(ForbiddenException);

    await expect(
      movService.listVendorMovements(vendorAccountId, otherVendorUser, {}),
    ).rejects.toThrow(ForbiddenException);
  });

  it('enforces branch isolation for ASSIGNED_BRANCHES staff and blocks unassigned staff', async () => {
    const prisma = makePrismaMock();
    const accessService = makeAccessServiceMock();
    const invService = new VendorInventoryService(prisma, accessService);

    // Unassigned staff receives empty inventory dashboard
    const emptyDash = await invService.getInventoryDashboard(
      vendorAccountId,
      adminUser,
      {},
      unassignedStaffCtx,
    );
    expect(emptyDash.items).toEqual([]);
    expect(emptyDash.summary.totalOnHandUnits).toBe(0);

    // Assigned to branch A cannot query branch B
    await expect(
      invService.getInventoryDashboard(
        vendorAccountId,
        adminUser,
        { locationId: branchB },
        branchAStaffCtx,
      ),
    ).rejects.toThrow(ForbiddenException);

    // Assigned to branch A cannot adjust stock in branch B
    prisma.vendorInventory.findUnique.mockResolvedValue({
      id: inventoryId,
      offeringId,
      locationId: branchB,
      onHandQty: 20,
      reservedQty: 0,
      lowStockThreshold: 5,
      offering: { id: offeringId, profileId, deletedAt: null },
    });

    await expect(
      invService.adjustStock(
        inventoryId,
        adminUser,
        {
          type: VendorStockMovementType.IN,
          qtyDelta: 5,
          referenceType: 'STOCK_RECEIVED',
          reason: 'Restock',
        },
        branchAStaffCtx,
      ),
    ).rejects.toThrow(ForbiddenException);
  });

  it('handles stock increase, decrease, low-stock and out-of-stock status calculations', async () => {
    const prisma = makePrismaMock();
    const accessService = makeAccessServiceMock();
    const invService = new VendorInventoryService(prisma, accessService);

    prisma.vendorInventory.findUnique.mockResolvedValue({
      id: inventoryId,
      offeringId,
      locationId: branchA,
      onHandQty: 10,
      reservedQty: 2,
      lowStockThreshold: 5,
      offering: { id: offeringId, profileId, deletedAt: null },
    });
    prisma.$queryRaw.mockResolvedValue([
      { id: inventoryId, onHandQty: 10, reservedQty: 2 },
    ]);
    prisma.vendorInventory.update.mockResolvedValue({
      id: inventoryId,
      offeringId,
      locationId: branchA,
      onHandQty: 15,
      reservedQty: 2,
      lowStockThreshold: 5,
    });
    prisma.vendorStockMovement.create.mockResolvedValue({ id: 'mov-1' });

    const increased = await invService.adjustStock(
      inventoryId,
      adminUser,
      {
        type: VendorStockMovementType.IN,
        qtyDelta: 5,
        referenceType: 'STOCK_RECEIVED',
        reason: 'Supplier delivery',
      },
      branchAStaffCtx,
    );
    expect(increased.previousQty).toBe(10);
    expect(increased.onHandQty).toBe(15);
    expect(increased.availableQty).toBe(13);
    expect(increased.stockStatus).toBe('IN_STOCK');

    // Decrease into LOW_STOCK (onHand=6, reserved=2 -> available=4 <= threshold 5)
    prisma.vendorInventory.update.mockResolvedValue({
      id: inventoryId,
      offeringId,
      locationId: branchA,
      onHandQty: 6,
      reservedQty: 2,
      lowStockThreshold: 5,
    });
    const lowStock = await invService.adjustStock(
      inventoryId,
      adminUser,
      {
        type: VendorStockMovementType.OUT,
        qtyDelta: -4,
        referenceType: 'DAMAGED_STOCK',
        reason: 'Damaged cartons',
      },
      branchAStaffCtx,
    );
    expect(lowStock.availableQty).toBe(4);
    expect(lowStock.isLowStock).toBe(true);
    expect(lowStock.stockStatus).toBe('LOW_STOCK');

    // Decrease into OUT_OF_STOCK (onHand=2, reserved=2 -> available=0)
    prisma.vendorInventory.update.mockResolvedValue({
      id: inventoryId,
      offeringId,
      locationId: branchA,
      onHandQty: 2,
      reservedQty: 2,
      lowStockThreshold: 5,
    });
    const outOfStock = await invService.adjustStock(
      inventoryId,
      adminUser,
      {
        type: VendorStockMovementType.OUT,
        qtyDelta: -8,
        referenceType: 'EXPIRED_STOCK',
        reason: 'Expired batch',
      },
      branchAStaffCtx,
    );
    expect(outOfStock.availableQty).toBe(0);
    expect(outOfStock.isOutOfStock).toBe(true);
    expect(outOfStock.stockStatus).toBe('OUT_OF_STOCK');
  });

  it('prevents negative stock and prevents reducing on-hand below reservedQty', async () => {
    const prisma = makePrismaMock();
    const accessService = makeAccessServiceMock();
    const invService = new VendorInventoryService(prisma, accessService);

    prisma.vendorInventory.findUnique.mockResolvedValue({
      id: inventoryId,
      offeringId,
      locationId: branchA,
      onHandQty: 10,
      reservedQty: 6,
      lowStockThreshold: 2,
      offering: { id: offeringId, profileId, deletedAt: null },
    });
    prisma.$queryRaw.mockResolvedValue([
      { id: inventoryId, onHandQty: 10, reservedQty: 6 },
    ]);

    // Reducing by 5 leaves 5 < reservedQty 6
    await expect(
      invService.adjustStock(inventoryId, adminUser, {
        type: VendorStockMovementType.OUT,
        qtyDelta: -5,
        referenceType: 'MANUAL_DECREASE',
        reason: 'Attempt over-deduction',
      }),
    ).rejects.toThrow(BadRequestException);
    expect(prisma.vendorInventory.update).not.toHaveBeenCalled();

    // Reducing by 15 leaves -5 < 0
    await expect(
      invService.adjustStock(inventoryId, adminUser, {
        type: VendorStockMovementType.ADJUSTMENT,
        qtyDelta: -15,
        referenceType: 'STOCK_CORRECTION',
        reason: 'Negative test',
      }),
    ).rejects.toThrow(BadRequestException);
  });

  it('serializes concurrent stock adjustments using FOR UPDATE row lock', async () => {
    const prisma = makePrismaMock();
    const accessService = makeAccessServiceMock();
    const invService = new VendorInventoryService(prisma, accessService);

    let dbOnHand = 10;
    prisma.vendorInventory.findUnique.mockResolvedValue({
      id: inventoryId,
      offeringId,
      locationId: branchA,
      onHandQty: 10,
      reservedQty: 0,
      lowStockThreshold: 2,
      offering: { id: offeringId, profileId, deletedAt: null },
    });

    // Simulate serialized transaction lock where second call sees updated dbOnHand
    let lockChain = Promise.resolve();
    prisma.$transaction.mockImplementation((cb: any) => {
      const next = lockChain.then(async () => {
        const tx = {
          $queryRaw: jest.fn(async () => [
            { id: inventoryId, onHandQty: dbOnHand, reservedQty: 0 },
          ]),
          vendorBusinessPrice: {
          findFirst: jest.fn().mockResolvedValue(null),
        },
        vendorPriceTier: {
          findFirst: jest.fn().mockResolvedValue(null),
          findMany: jest.fn().mockResolvedValue([]),
        },
        vendorInventory: {
            update: jest.fn(async ({ data }: any) => {
              dbOnHand = data.onHandQty;
              return {
                id: inventoryId,
                onHandQty: dbOnHand,
                reservedQty: 0,
                lowStockThreshold: 2,
              };
            }),
          },
          vendorStockMovement: {
            create: jest.fn().mockResolvedValue({ id: 'mov' }),
          },
        };
        return cb(tx);
      });
      lockChain = next.catch(() => undefined);
      return next;
    });

    const [r1, r2] = await Promise.allSettled([
      invService.adjustStock(inventoryId, adminUser, {
        type: VendorStockMovementType.OUT,
        qtyDelta: -7,
        referenceType: 'MANUAL_DECREASE',
        reason: 'Concurrent pick 1',
      }),
      invService.adjustStock(inventoryId, adminUser, {
        type: VendorStockMovementType.OUT,
        qtyDelta: -7,
        referenceType: 'MANUAL_DECREASE',
        reason: 'Concurrent pick 2',
      }),
    ]);

    expect(r1.status).toBe('fulfilled');
    expect(r2.status).toBe('rejected');
    expect(dbOnHand).toBe(3);
  });

  it('returns movement history with previousQty and actor details', async () => {
    const prisma = makePrismaMock();
    const accessService = makeAccessServiceMock();
    const movService = new VendorStockMovementService(prisma, accessService);

    prisma.vendorStockMovement.findMany.mockResolvedValue([
      {
        id: 'mov-1',
        inventoryId,
        type: VendorStockMovementType.IN,
        qtyDelta: 12,
        balanceAfter: 22,
        referenceType: 'STOCK_RECEIVED',
        reason: 'Delivery #900',
        actorUserId: adminUser.id,
        actorUser: {
          id: adminUser.id,
          firstName: 'Alex',
          lastName: 'Vendor',
          email: adminUser.email,
        },
        createdAt: new Date(),
      },
    ]);
    prisma.vendorStockMovement.count.mockResolvedValue(1);

    const res = await movService.listVendorMovements(
      vendorAccountId,
      adminUser,
      { type: VendorStockMovementType.IN },
    );

    expect(res.items).toHaveLength(1);
    expect(res.items[0].previousQty).toBe(10);
    expect(res.items[0].qtyDelta).toBe(12);
    expect(res.items[0].balanceAfter).toBe(22);
    expect(res.items[0].actorUser?.firstName).toBe('Alex');
  });

  it('blocks unauthorized vendor employees via VendorPermissionGuard', async () => {
    const reflector = new Reflector();
    const prisma = {
      vendorEmployee: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'emp-readonly',
          isOwner: false,
          status: VendorEmployeeStatus.ACTIVE,
          branchScope: VendorBranchScope.ALL_BRANCHES,
          vendorRole: {
            slug: 'viewer',
            permissions: ['vendor.catalogue.view'],
          },
          branches: [],
        }),
      },
    } as any;
    const guard = new VendorPermissionGuard(reflector, prisma);

    // Verify controller metadata requires vendor.catalogue.update on adjustStock
    const requiredForAdjust = Reflect.getMetadata(
      VENDOR_PERMISSIONS_KEY,
      VendorInventoryController.prototype.adjustStock,
    );
    expect(requiredForAdjust).toEqual(['vendor.catalogue.update']);

    const mockContext: any = {
      getHandler: () => VendorInventoryController.prototype.adjustStock,
      getClass: () => VendorInventoryController,
      switchToHttp: () => ({
        getRequest: () => ({
          user: { id: 'user-viewer', role: UserRole.ORG_STAFF },
          vendorAccount: { id: vendorAccountId },
        }),
      }),
    };

    await expect(guard.canActivate(mockContext)).rejects.toThrow(
      ForbiddenException,
    );
  });

  it('handles procurement stock reservation, duplicate transition idempotency, release, and consumption', async () => {
    const resService = new VendorStockReservationService();
    let onHandQty = 20;
    let reservedQty = 0;
    let lastReservedQty = 0;
    let reservationStatus: VendorStockReservationStatus =
      VendorStockReservationStatus.ACTIVE;

    const tx: any = {
      $queryRaw: jest.fn(async (strings: TemplateStringsArray) => {
        const sql = strings.join(' ');
        if (sql.includes('"VendorInventory"')) {
          return [{ id: inventoryId, onHandQty, reservedQty }];
        }
        if (sql.includes('"VendorStockReservation"')) {
          return reservationStatus === VendorStockReservationStatus.ACTIVE
            ? [{ id: 'res-1', inventoryId, quantity: lastReservedQty }]
            : [];
        }
        return [];
      }),
      vendorInventory: {
        update: jest.fn(async ({ data }: any) => {
          if (data.onHandQty !== undefined) onHandQty = data.onHandQty;
          if (data.reservedQty !== undefined) reservedQty = data.reservedQty;
          return { id: inventoryId, onHandQty, reservedQty };
        }),
      },
      vendorStockReservation: {
        create: jest.fn(async ({ data }: any) => {
          reservationStatus = data.status;
          lastReservedQty = data.quantity;
          return { id: 'res-1', ...data };
        }),
        updateMany: jest.fn(async ({ data }: any) => {
          reservationStatus = data.status;
          return { count: 1 };
        }),
      },
      vendorStockMovement: {
        create: jest.fn().mockResolvedValue({ id: 'mov-order' }),
      },
    };

    // 1. Reserve on order acceptance
    const createdRes = await resService.reserveForOrderItems(tx, 'ord-1', [
      {
        id: 'oi-1',
        offeringId,
        offeringName: 'Flour 25kg',
        offeringType: VendorOfferingType.PRODUCT,
        inventoryMode: VendorInventoryMode.FULL_INVENTORY,
        inventoryId,
        quantity: 5,
      },
    ]);
    expect(createdRes).toHaveLength(1);
    expect(reservedQty).toBe(5);
    expect(onHandQty).toBe(20);

    // 2. Consume on order completion
    const consumed = await resService.consumeForOrder(tx, {
      orderId: 'ord-1',
      orderNumber: 'PO-1001',
      actorUserId: adminUser.id,
    });
    expect(consumed).toHaveLength(1);
    expect(onHandQty).toBe(15);
    expect(reservedQty).toBe(0);
    expect(reservationStatus).toBe(VendorStockReservationStatus.CONSUMED);
    expect(tx.vendorStockMovement.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          type: VendorStockMovementType.OUT,
          qtyDelta: -5,
          balanceAfter: 15,
          referenceType: 'VENDOR_ORDER',
          referenceId: 'ord-1',
        }),
      }),
    );

    // 3. Duplicate consume transition is idempotent (no double deduction)
    const duplicateConsume = await resService.consumeForOrder(tx, {
      orderId: 'ord-1',
      orderNumber: 'PO-1001',
      actorUserId: adminUser.id,
    });
    expect(duplicateConsume).toEqual([]);
    expect(onHandQty).toBe(15);

    // 4. Release on cancellation after reserve
    await resService.reserveForOrderItems(tx, 'ord-2', [
      {
        id: 'oi-2',
        offeringId,
        offeringName: 'Flour 25kg',
        offeringType: VendorOfferingType.PRODUCT,
        inventoryMode: VendorInventoryMode.FULL_INVENTORY,
        inventoryId,
        quantity: 4,
      },
    ]);
    expect(reservedQty).toBe(4);
    const released = await resService.releaseForOrder(tx, 'ord-2');
    expect(released).toHaveLength(1);
    expect(reservedQty).toBe(0);
    expect(onHandQty).toBe(15);
    expect(reservationStatus).toBe(VendorStockReservationStatus.RELEASED);

    // 5. Insufficient available stock throws ConflictException
    await expect(
      resService.reserveForOrderItems(tx, 'ord-3', [
        {
          id: 'oi-3',
          offeringId,
          offeringName: 'Flour 25kg',
          offeringType: VendorOfferingType.PRODUCT,
          inventoryMode: VendorInventoryMode.FULL_INVENTORY,
          inventoryId,
          quantity: 99,
        },
      ]),
    ).rejects.toThrow(ConflictException);
  });

  it('enforces exact multi-branch inventory selection on order creation and rejects ambiguous omissions', async () => {
    const invA = {
      id: 'inv-a',
      offeringId,
      locationId: branchA,
      onHandQty: 100,
      reservedQty: 0,
    };
    const invB = {
      id: 'inv-b',
      offeringId,
      locationId: branchB,
      onHandQty: 0,
      reservedQty: 0,
    };

    const makeOrdersTx = (inventories: any[]) => {
      const tx: any = {
        organization: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'org-buyer-1',
            name: 'Buyer Org',
            status: 'VERIFIED',
            deletedAt: null,
            profileCompletion: { overallStatus: 'VERIFIED' },
          }),
        },
        vendorAccount: {
          findUnique: jest.fn().mockResolvedValue({
            id: vendorAccountId,
            organizationId: vendorOrgId,
            status: 'APPROVED',
            allowFirstOrderWithoutRelationship: true,
            organization: { deletedAt: null },
          }),
        },
        vendorBusinessProfile: {
          findFirst: jest.fn().mockResolvedValue({
            id: profileId,
            vendorAccountId,
            isActive: true,
            deletedAt: null,
          }),
        },
        vendorLocation: {
          findFirst: jest.fn().mockImplementation(async ({ where }: any) => ({
            id: where.id,
            profileId,
          })),
        },
        retailBranch: {
          findFirst: jest.fn().mockResolvedValue({ id: 'buyer-branch-1' }),
        },
        vendorOffering: {
          findFirst: jest.fn().mockResolvedValue({
            id: offeringId,
            vendorAccountId,
            profileId,
            name: 'Flour 25kg',
            sku: 'SKU-1',
            type: VendorOfferingType.PRODUCT,
            unitOfMeasure: 'BAG',
            pricingModel: 'FIXED',
            basePriceMinor: 4500,
            currency: 'AUD',
            minOrderQty: 1,
            minOrderValueMinor: null,
            inventoryMode: VendorInventoryMode.FULL_INVENTORY,
            status: 'PUBLISHED',
            isActive: true,
            deletedAt: null,
            priceTiers: [],
            businessPrices: [],
          }),
        },
        vendorBusinessPrice: {
          findFirst: jest.fn().mockResolvedValue(null),
        },
        vendorPriceTier: {
          findFirst: jest.fn().mockResolvedValue(null),
          findMany: jest.fn().mockResolvedValue([]),
        },
        vendorInventory: {
          findFirst: jest.fn().mockImplementation(async ({ where }: any) => {
            if (where.locationId === null) {
              return inventories.find((i) => i.locationId === null) ?? null;
            }
            if (typeof where.locationId === 'string') {
              return inventories.find((i) => i.locationId === where.locationId) ?? null;
            }
            if (where.locationId?.not === null) {
              return inventories.find((i) => i.locationId !== null) ?? null;
            }
            return inventories[0] ?? null;
          }),
          findMany: jest.fn().mockResolvedValue(inventories),
        },
        vendorOrder: {
          create: jest.fn().mockImplementation(async ({ data }: any) => ({
            id: 'ord-multi',
            ...data,
          })),
        },
        vendorOrderStatusHistory: {
          create: jest.fn().mockResolvedValue({}),
        },
        auditLog: {
          create: jest.fn().mockResolvedValue({}),
        },
      };
      return {
        ...tx,
        $transaction: jest.fn(async (cb: any) => cb(tx)),
        tx,
      };
    };

    const makeOrdersService = (prismaObj: any) =>
      new VendorOrdersService(
        prismaObj,
        makeAccessServiceMock(),
        { checkEligibility: jest.fn().mockResolvedValue({ usedFirstOrderAllowance: false, relationship: null }) } as any,
        new VendorStockReservationService(),
        { notifyOrganizationAdmins: jest.fn().mockResolvedValue(undefined) } as any,
      );

    // 1. Supplying branchB when only branchA has inventory must NOT fall back to branchA
    const mock1 = makeOrdersTx([invA]);
    const svc1 = makeOrdersService(mock1);
    await expect(
      svc1.createOrder(
        { id: 'buyer-u', organizationId: 'org-buyer-1', role: UserRole.ORG_STAFF, orgRole: UserRole.ADMIN } as any,
        {
          vendorAccountId,
          profileId,
          locationId: branchB,
          buyerBranchId: 'buyer-branch-1',
          items: [{ offeringId, quantity: 5 }],
        },
      ),
    ).rejects.toThrow(BadRequestException);

    // 2. Omitting locationId when multiple branch inventories exist must NOT pick an arbitrary branch
    const mock2 = makeOrdersTx([invA, invB]);
    const svc2 = makeOrdersService(mock2);
    await expect(
      svc2.createOrder(
        { id: 'buyer-u', organizationId: 'org-buyer-1', role: UserRole.ORG_STAFF, orgRole: UserRole.ADMIN } as any,
        {
          vendorAccountId,
          profileId,
          buyerBranchId: 'buyer-branch-1',
          items: [{ offeringId, quantity: 5 }],
        },
      ),
    ).rejects.toThrow(BadRequestException);

    // 3. Supplying branchA maps to the exact inv-a inventoryId on the created order items
    const mock3 = makeOrdersTx([invA, invB]);
    const svc3 = makeOrdersService(mock3);
    await svc3.createOrder(
      { id: 'buyer-u', organizationId: 'org-buyer-1', role: UserRole.ORG_STAFF, orgRole: UserRole.ADMIN } as any,
      {
        vendorAccountId,
        profileId,
        locationId: branchA,
        buyerBranchId: 'buyer-branch-1',
        items: [{ offeringId, quantity: 5 }],
      },
    );
    expect(mock3.tx.vendorOrder.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          locationId: branchA,
          items: {
            create: [
              expect.objectContaining({
                offeringId,
                inventoryId: 'inv-a',
                quantity: 5,
              }),
            ],
          },
        }),
      }),
    );
  });

  it('transitions BASIC_AVAILABILITY to FULL_INVENTORY only for PRODUCT offerings', async () => {
    const prisma = makePrismaMock();
    const accessService = makeAccessServiceMock();
    const invService = new VendorInventoryService(prisma, accessService);

    prisma.vendorOffering.update = jest.fn().mockResolvedValue({});
    prisma.vendorLocation.findFirst.mockResolvedValue({ id: branchA });
    prisma.vendorInventory.create.mockResolvedValue({
      id: 'inv-new',
      offeringId,
      locationId: branchA,
      onHandQty: 10,
      reservedQty: 0,
      lowStockThreshold: null,
    });

    // PRODUCT with BASIC_AVAILABILITY -> transitions to FULL_INVENTORY
    prisma.vendorOffering.findUnique.mockResolvedValue({
      id: offeringId,
      profileId,
      type: VendorOfferingType.PRODUCT,
      inventoryMode: VendorInventoryMode.BASIC_AVAILABILITY,
      unitOfMeasure: 'UNIT',
      deletedAt: null,
    });
    await invService.createInventory(offeringId, adminUser, {
      locationId: branchA,
      initialQty: 10,
    });
    expect(prisma.vendorOffering.update).toHaveBeenCalledWith({
      where: { id: offeringId },
      data: { inventoryMode: VendorInventoryMode.FULL_INVENTORY },
    });

    // SERVICE with BASIC_AVAILABILITY -> does NOT overwrite inventoryMode
    prisma.vendorOffering.update.mockClear();
    prisma.vendorOffering.findUnique.mockResolvedValue({
      id: 'off-service',
      profileId,
      type: VendorOfferingType.SERVICE,
      inventoryMode: VendorInventoryMode.BASIC_AVAILABILITY,
      unitOfMeasure: 'HOUR',
      deletedAt: null,
    });
    await invService.createInventory('off-service', adminUser, {
      locationId: branchA,
      initialQty: 5,
    });
    expect(prisma.vendorOffering.update).not.toHaveBeenCalled();
  });
});
