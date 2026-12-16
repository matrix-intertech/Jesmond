import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
} from '@nestjs/common';
import { AccountStatus, FoodOrderStatus, UserRole } from '@prisma/client';
import { OrdersService } from './orders.service';

interface InMemoryOrder {
  id: string;
  organizationId: string;
  branchId: string;
  status: FoodOrderStatus;
  items: any[];
  branch: { name: string };
  user: { firstName: string; lastName: string; phone: string };
}

interface InMemoryHistory {
  foodOrderId: string;
  fromStatus: FoodOrderStatus;
  toStatus: FoodOrderStatus;
  changedByUserId: string;
  createdAt: Date;
}

interface InMemoryMembership {
  organizationId: string;
  userId: string;
  role: string;
  deletedAt: Date | null;
  retailBranchId: string | null;
  branches: Array<{ branchId: string }>;
  user: { accountStatus: AccountStatus; deletedAt: Date | null };
}

/**
 * In-memory PostgreSQL transactional harness simulating `SELECT ... FOR UPDATE`
 * per-order row locking, conditional `updateMany`, and full transaction rollback.
 * (Concurrency is verified with this deterministic in-memory lock harness rather
 * than a live PostgreSQL instance.)
 */
function createTransactionalHarness(seed?: {
  orders?: InMemoryOrder[];
  memberships?: InMemoryMembership[];
  failHistoryOnOrderId?: string;
}) {
  let orders: InMemoryOrder[] = (seed?.orders ?? []).map((o) => ({ ...o }));
  let histories: InMemoryHistory[] = [];
  const memberships: InMemoryMembership[] = (seed?.memberships ?? []).map(
    (m) => ({
      ...m,
      branches: [...m.branches],
      user: { ...m.user },
    }),
  );

  // Per-order mutex queue to simulate PostgreSQL row-level FOR UPDATE locking
  const rowLocks = new Map<string, Promise<void>>();
  const acquireLock = async (orderId: string): Promise<() => void> => {
    while (rowLocks.has(orderId)) {
      await rowLocks.get(orderId);
    }
    let release!: () => void;
    const lockPromise = new Promise<void>((resolve) => {
      release = resolve;
    });
    rowLocks.set(orderId, lockPromise);
    return () => {
      rowLocks.delete(orderId);
      release();
    };
  };

  const makeClient = (
    stateOrders: InMemoryOrder[],
    stateHistories: InMemoryHistory[],
    trackLock?: (orderId: string) => Promise<void>,
  ) => ({
    orgStaff: {
      findFirst: jest.fn(async ({ where }: any) => {
        const match = memberships.find(
          (m) =>
            m.organizationId === where.organizationId &&
            m.userId === where.userId &&
            m.deletedAt === null,
        );
        return match ?? null;
      }),
    },
    foodOrder: {
      findMany: jest.fn(async ({ where }: any) => {
        return stateOrders.filter((o) => {
          if (o.organizationId !== where.organizationId) return false;
          if (where.status && o.status !== where.status) return false;
          if (typeof where.branchId === 'string') {
            return o.branchId === where.branchId;
          }
          if (where.branchId?.in) {
            return where.branchId.in.includes(o.branchId);
          }
          return true;
        });
      }),
      count: jest.fn(async ({ where }: any) => {
        return stateOrders.filter((o) => {
          if (o.organizationId !== where.organizationId) return false;
          if (where.status && o.status !== where.status) return false;
          if (typeof where.branchId === 'string') {
            return o.branchId === where.branchId;
          }
          if (where.branchId?.in) {
            return where.branchId.in.includes(o.branchId);
          }
          return true;
        }).length;
      }),
      findUnique: jest.fn(async ({ where }: any) => {
        const found = stateOrders.find((o) => o.id === where.id);
        if (!found) return null;
        return {
          ...found,
          statusHistory: stateHistories
            .filter((h) => h.foodOrderId === found.id)
            .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime()),
        };
      }),
      updateMany: jest.fn(async ({ where, data }: any) => {
        let count = 0;
        for (const o of stateOrders) {
          if (
            o.id === where.id &&
            o.organizationId === where.organizationId &&
            o.status === where.status
          ) {
            o.status = data.status;
            count += 1;
          }
        }
        return { count };
      }),
    },
    foodOrderStatusHistory: {
      create: jest.fn(async ({ data }: any) => {
        if (
          seed?.failHistoryOnOrderId &&
          data.foodOrderId === seed.failHistoryOnOrderId
        ) {
          throw new Error('Simulated history insert failure');
        }
        const entry: InMemoryHistory = {
          foodOrderId: data.foodOrderId,
          fromStatus: data.fromStatus,
          toStatus: data.toStatus,
          changedByUserId: data.changedByUserId,
          createdAt: new Date(),
        };
        stateHistories.push(entry);
        return entry;
      }),
    },
    $queryRaw: jest.fn(async (sqlObj: any) => {
      const values: string[] = sqlObj?.values ?? [];
      const orderId = values[0];
      if (orderId && trackLock) {
        await trackLock(orderId);
      }
      return [{ id: orderId }];
    }),
  });

  const rootClient = makeClient(orders, histories);
  const prisma: any = {
    ...rootClient,
    $transaction: jest.fn(async (cb: (tx: any) => Promise<any>) => {
      const heldReleases: Array<() => void> = [];
      let txOrders = orders.map((o) => ({ ...o }));
      let txHistories = histories.map((h) => ({ ...h }));
      let baseHistoryCount = histories.length;
      const modifiedOrderIds = new Set<string>();

      const tx = makeClient(txOrders, txHistories, async (orderId: string) => {
        const release = await acquireLock(orderId);
        heldReleases.push(release);
        modifiedOrderIds.add(orderId);
        txOrders.splice(
          0,
          txOrders.length,
          ...orders.map((o) => ({ ...o })),
        );
        txHistories.splice(
          0,
          txHistories.length,
          ...histories.map((h) => ({ ...h })),
        );
        baseHistoryCount = histories.length;
      });

      try {
        const result = await cb(tx);
        for (const txOrder of txOrders) {
          if (modifiedOrderIds.has(txOrder.id)) {
            const idx = orders.findIndex((o) => o.id === txOrder.id);
            if (idx >= 0) {
              orders[idx] = txOrder;
            }
          }
        }
        const addedHistories = txHistories.slice(baseHistoryCount);
        histories.push(...addedHistories);
        return result;
      } finally {
        for (const release of heldReleases) {
          release();
        }
      }
    }),
    getCommittedOrders: () => orders,
    getCommittedHistories: () => histories,
  };

  return prisma;
}

describe('DEF-004: Food Business Orders Branch Isolation & Atomic Concurrency', () => {
  const ORG_ID = 'org-food-1';
  const OTHER_ORG_ID = 'org-food-2';
  const BRANCH_MAIN = 'branch-main';
  const BRANCH_NORTH = 'branch-north';

  const ORDER_MAIN = 'order-main-1';
  const ORDER_NORTH = 'order-north-1';
  const ORDER_OTHER_ORG = 'order-other-org-1';

  const STAFF_MAIN = 'user-staff-main';
  const STAFF_LEGACY_MAIN = 'user-staff-legacy-main';
  const STAFF_UNASSIGNED = 'user-staff-unassigned';
  const STAFF_INACTIVE = 'user-staff-inactive';
  const STAFF_DELETED = 'user-staff-deleted';
  const ORG_ADMIN = 'user-org-admin';
  const PLATFORM_ADMIN = 'user-platform-super-admin';

  const buildBaseHarness = (overrides?: {
    orders?: InMemoryOrder[];
    failHistoryOnOrderId?: string;
  }) =>
    createTransactionalHarness({
      orders: overrides?.orders ?? [
        {
          id: ORDER_MAIN,
          organizationId: ORG_ID,
          branchId: BRANCH_MAIN,
          status: FoodOrderStatus.PENDING,
          items: [],
          branch: { name: 'Main Branch' },
          user: { firstName: 'Alice', lastName: 'Customer', phone: '0400000001' },
        },
        {
          id: ORDER_NORTH,
          organizationId: ORG_ID,
          branchId: BRANCH_NORTH,
          status: FoodOrderStatus.PENDING,
          items: [],
          branch: { name: 'North Branch' },
          user: { firstName: 'Bob', lastName: 'Customer', phone: '0400000002' },
        },
        {
          id: ORDER_OTHER_ORG,
          organizationId: OTHER_ORG_ID,
          branchId: 'branch-external',
          status: FoodOrderStatus.PENDING,
          items: [],
          branch: { name: 'External Branch' },
          user: { firstName: 'Eve', lastName: 'Customer', phone: '0400000003' },
        },
      ],
      memberships: [
        {
          organizationId: ORG_ID,
          userId: STAFF_MAIN,
          role: 'ORG_STAFF',
          deletedAt: null,
          retailBranchId: null,
          branches: [{ branchId: BRANCH_MAIN }],
          user: { accountStatus: AccountStatus.ACTIVE, deletedAt: null },
        },
        {
          organizationId: ORG_ID,
          userId: STAFF_LEGACY_MAIN,
          role: 'ORG_STAFF',
          deletedAt: null,
          retailBranchId: BRANCH_MAIN,
          branches: [],
          user: { accountStatus: AccountStatus.ACTIVE, deletedAt: null },
        },
        {
          organizationId: ORG_ID,
          userId: STAFF_UNASSIGNED,
          role: 'ORG_STAFF',
          deletedAt: null,
          retailBranchId: null,
          branches: [],
          user: { accountStatus: AccountStatus.ACTIVE, deletedAt: null },
        },
        {
          organizationId: ORG_ID,
          userId: STAFF_INACTIVE,
          role: 'ORG_STAFF',
          deletedAt: null,
          retailBranchId: null,
          branches: [{ branchId: BRANCH_MAIN }],
          user: { accountStatus: AccountStatus.DEACTIVATED, deletedAt: null },
        },
        {
          organizationId: ORG_ID,
          userId: STAFF_DELETED,
          role: 'ORG_STAFF',
          deletedAt: new Date(),
          retailBranchId: null,
          branches: [{ branchId: BRANCH_MAIN }],
          user: { accountStatus: AccountStatus.ACTIVE, deletedAt: null },
        },
        {
          organizationId: ORG_ID,
          userId: ORG_ADMIN,
          role: 'ADMIN',
          deletedAt: null,
          retailBranchId: null,
          branches: [],
          user: { accountStatus: AccountStatus.ACTIVE, deletedAt: null },
        },
      ],
      failHistoryOnOrderId: overrides?.failHistoryOnOrderId,
    });

  describe('Part A: Food Business Order Branch Isolation', () => {
    it('Main Branch ORG_STAFF listing without branchId sees only Main Branch orders', async () => {
      const prisma = buildBaseHarness();
      const service = new OrdersService(prisma);

      const res = await service.getBusinessOrders(
        ORG_ID,
        1,
        20,
        undefined,
        undefined,
        STAFF_MAIN,
        UserRole.BUSINESS_USER,
      );

      expect(res.data.map((o: any) => o.id)).toEqual([ORDER_MAIN]);
      expect(res.meta.total).toBe(1);
    });

    it('Main Branch ORG_STAFF listing with branchId=Main Branch is allowed', async () => {
      const prisma = buildBaseHarness();
      const service = new OrdersService(prisma);

      const res = await service.getBusinessOrders(
        ORG_ID,
        1,
        20,
        undefined,
        BRANCH_MAIN,
        STAFF_MAIN,
        UserRole.BUSINESS_USER,
      );

      expect(res.data.map((o: any) => o.id)).toEqual([ORDER_MAIN]);
    });

    it('Main Branch ORG_STAFF listing with branchId=North Branch is denied (ForbiddenException)', async () => {
      const prisma = buildBaseHarness();
      const service = new OrdersService(prisma);

      await expect(
        service.getBusinessOrders(
          ORG_ID,
          1,
          20,
          undefined,
          BRANCH_NORTH,
          STAFF_MAIN,
          UserRole.BUSINESS_USER,
        ),
      ).rejects.toThrow(ForbiddenException);
    });

    it('Main Branch ORG_STAFF can read Main Branch order but is denied North Branch order', async () => {
      const prisma = buildBaseHarness();
      const service = new OrdersService(prisma);

      const allowed = await service.getBusinessOrder(
        ORDER_MAIN,
        ORG_ID,
        STAFF_MAIN,
        UserRole.BUSINESS_USER,
      );
      expect(allowed.id).toBe(ORDER_MAIN);

      await expect(
        service.getBusinessOrder(
          ORDER_NORTH,
          ORG_ID,
          STAFF_MAIN,
          UserRole.BUSINESS_USER,
        ),
      ).rejects.toThrow(ForbiddenException);
    });

    it('Main Branch ORG_STAFF can update Main Branch order but is denied updating North Branch order', async () => {
      const prisma = buildBaseHarness();
      const service = new OrdersService(prisma);

      await expect(
        service.updateOrderStatus(
          ORDER_NORTH,
          ORG_ID,
          FoodOrderStatus.ACCEPTED,
          STAFF_MAIN,
          UserRole.BUSINESS_USER,
        ),
      ).rejects.toThrow(ForbiddenException);

      expect(
        prisma.getCommittedOrders().find((o: any) => o.id === ORDER_NORTH)
          .status,
      ).toBe(FoodOrderStatus.PENDING);
      expect(prisma.getCommittedHistories()).toHaveLength(0);

      const updated = await service.updateOrderStatus(
        ORDER_MAIN,
        ORG_ID,
        FoodOrderStatus.ACCEPTED,
        STAFF_MAIN,
        UserRole.BUSINESS_USER,
      );
      expect(updated?.status).toBe(FoodOrderStatus.ACCEPTED);
    });

    it('supports legacy retailBranchId fallback when branchAssignments is empty', async () => {
      const prisma = buildBaseHarness();
      const service = new OrdersService(prisma);

      const mainOrder = await service.getBusinessOrder(
        ORDER_MAIN,
        ORG_ID,
        STAFF_LEGACY_MAIN,
        UserRole.BUSINESS_USER,
      );
      expect(mainOrder.id).toBe(ORDER_MAIN);

      await expect(
        service.getBusinessOrder(
          ORDER_NORTH,
          ORG_ID,
          STAFF_LEGACY_MAIN,
          UserRole.BUSINESS_USER,
        ),
      ).rejects.toThrow(ForbiddenException);
    });

    it('denies unassigned ORG_STAFF (branchIds: []) across list, read, and status update', async () => {
      const prisma = buildBaseHarness();
      const service = new OrdersService(prisma);

      await expect(
        service.getBusinessOrders(
          ORG_ID,
          1,
          20,
          undefined,
          undefined,
          STAFF_UNASSIGNED,
          UserRole.BUSINESS_USER,
        ),
      ).rejects.toThrow(ForbiddenException);

      await expect(
        service.getBusinessOrder(
          ORDER_MAIN,
          ORG_ID,
          STAFF_UNASSIGNED,
          UserRole.BUSINESS_USER,
        ),
      ).rejects.toThrow(ForbiddenException);

      await expect(
        service.updateOrderStatus(
          ORDER_MAIN,
          ORG_ID,
          FoodOrderStatus.ACCEPTED,
          STAFF_UNASSIGNED,
          UserRole.BUSINESS_USER,
        ),
      ).rejects.toThrow(ForbiddenException);
    });

    it('denies cross-organization order read and status update', async () => {
      const prisma = buildBaseHarness();
      const service = new OrdersService(prisma);

      await expect(
        service.getBusinessOrder(
          ORDER_OTHER_ORG,
          ORG_ID,
          ORG_ADMIN,
          UserRole.BUSINESS_USER,
        ),
      ).rejects.toThrow(BadRequestException);

      await expect(
        service.updateOrderStatus(
          ORDER_OTHER_ORG,
          ORG_ID,
          FoodOrderStatus.ACCEPTED,
          ORG_ADMIN,
          UserRole.BUSINESS_USER,
        ),
      ).rejects.toThrow(BadRequestException);
    });

    it('denies inactive, soft-deleted, and missing-userId callers', async () => {
      const prisma = buildBaseHarness();
      const service = new OrdersService(prisma);

      await expect(
        service.getBusinessOrders(
          ORG_ID,
          1,
          20,
          undefined,
          undefined,
          STAFF_INACTIVE,
          UserRole.BUSINESS_USER,
        ),
      ).rejects.toThrow(ForbiddenException);

      await expect(
        service.getBusinessOrders(
          ORG_ID,
          1,
          20,
          undefined,
          undefined,
          STAFF_DELETED,
          UserRole.BUSINESS_USER,
        ),
      ).rejects.toThrow(ForbiddenException);

      await expect(
        service.getBusinessOrders(
          ORG_ID,
          1,
          20,
          undefined,
          undefined,
          undefined,
          UserRole.BUSINESS_USER,
        ),
      ).rejects.toThrow(ForbiddenException);
    });

    it('preserves org-wide access for Organization ADMIN and platform SUPER_ADMIN', async () => {
      const prisma = buildBaseHarness();
      const service = new OrdersService(prisma);

      const adminList = await service.getBusinessOrders(
        ORG_ID,
        1,
        20,
        undefined,
        undefined,
        ORG_ADMIN,
        UserRole.BUSINESS_USER,
      );
      expect(adminList.data.map((o: any) => o.id)).toEqual([
        ORDER_MAIN,
        ORDER_NORTH,
      ]);

      const superAdminOrder = await service.getBusinessOrder(
        ORDER_NORTH,
        ORG_ID,
        PLATFORM_ADMIN,
        UserRole.SUPER_ADMIN,
      );
      expect(superAdminOrder.id).toBe(ORDER_NORTH);
    });
  });

  describe('Part B: Atomic Status Transitions & Concurrency (In-Memory Row-Lock Harness)', () => {
    it('allows only one of two simultaneous identical transitions (PENDING -> ACCEPTED)', async () => {
      const prisma = buildBaseHarness();
      const service = new OrdersService(prisma);

      const results = await Promise.allSettled([
        service.updateOrderStatus(
          ORDER_MAIN,
          ORG_ID,
          FoodOrderStatus.ACCEPTED,
          ORG_ADMIN,
          UserRole.BUSINESS_USER,
        ),
        service.updateOrderStatus(
          ORDER_MAIN,
          ORG_ID,
          FoodOrderStatus.ACCEPTED,
          STAFF_MAIN,
          UserRole.BUSINESS_USER,
        ),
      ]);

      const fulfilled = results.filter((r) => r.status === 'fulfilled');
      const rejected = results.filter(
        (r): r is PromiseRejectedResult => r.status === 'rejected',
      );

      expect(fulfilled).toHaveLength(1);
      expect(rejected).toHaveLength(1);
      expect(rejected[0].reason).toBeInstanceOf(ConflictException);
      expect(prisma.getCommittedHistories()).toHaveLength(1);
      expect(
        prisma.getCommittedOrders().find((o: any) => o.id === ORDER_MAIN).status,
      ).toBe(FoodOrderStatus.ACCEPTED);
    });

    it('allows only one of two simultaneous incompatible transitions (PREPARING -> READY vs PREPARING -> CANCELLED)', async () => {
      const prisma = buildBaseHarness({
        orders: [
          {
            id: ORDER_MAIN,
            organizationId: ORG_ID,
            branchId: BRANCH_MAIN,
            status: FoodOrderStatus.PREPARING,
            items: [],
            branch: { name: 'Main Branch' },
            user: { firstName: 'Alice', lastName: 'Customer', phone: '0400000001' },
          },
        ],
      });
      const service = new OrdersService(prisma);

      const results = await Promise.allSettled([
        service.updateOrderStatus(
          ORDER_MAIN,
          ORG_ID,
          FoodOrderStatus.READY,
          ORG_ADMIN,
          UserRole.BUSINESS_USER,
        ),
        service.updateOrderStatus(
          ORDER_MAIN,
          ORG_ID,
          FoodOrderStatus.CANCELLED,
          STAFF_MAIN,
          UserRole.BUSINESS_USER,
        ),
      ]);

      const fulfilled = results.filter((r) => r.status === 'fulfilled');
      const rejected = results.filter(
        (r): r is PromiseRejectedResult => r.status === 'rejected',
      );

      expect(fulfilled).toHaveLength(1);
      expect(rejected).toHaveLength(1);
      expect(
        rejected[0].reason instanceof ConflictException ||
          rejected[0].reason instanceof BadRequestException,
      ).toBe(true);
      expect(prisma.getCommittedHistories()).toHaveLength(1);
    });

    it('rejects stale/repeated and terminal-state transitions with ConflictException (409)', async () => {
      const prisma = buildBaseHarness();
      const service = new OrdersService(prisma);

      await service.updateOrderStatus(
        ORDER_MAIN,
        ORG_ID,
        FoodOrderStatus.ACCEPTED,
        ORG_ADMIN,
        UserRole.BUSINESS_USER,
      );

      // Repeated retry
      await expect(
        service.updateOrderStatus(
          ORDER_MAIN,
          ORG_ID,
          FoodOrderStatus.ACCEPTED,
          ORG_ADMIN,
          UserRole.BUSINESS_USER,
        ),
      ).rejects.toThrow(ConflictException);

      // Terminal CANCELLED state
      await service.updateOrderStatus(
        ORDER_NORTH,
        ORG_ID,
        FoodOrderStatus.CANCELLED,
        ORG_ADMIN,
        UserRole.BUSINESS_USER,
      );

      await expect(
        service.updateOrderStatus(
          ORDER_NORTH,
          ORG_ID,
          FoodOrderStatus.ACCEPTED,
          ORG_ADMIN,
          UserRole.BUSINESS_USER,
        ),
      ).rejects.toThrow(ConflictException);
    });

    it('rejects structurally invalid transition on non-terminal order with BadRequestException (400)', async () => {
      const prisma = buildBaseHarness();
      const service = new OrdersService(prisma);

      await expect(
        service.updateOrderStatus(
          ORDER_MAIN,
          ORG_ID,
          FoodOrderStatus.READY,
          ORG_ADMIN,
          UserRole.BUSINESS_USER,
        ),
      ).rejects.toThrow(BadRequestException);
    });

    it('executes concurrent updates on different orders independently without interference', async () => {
      const prisma = buildBaseHarness();
      const service = new OrdersService(prisma);

      const [resMain, resNorth] = await Promise.all([
        service.updateOrderStatus(
          ORDER_MAIN,
          ORG_ID,
          FoodOrderStatus.ACCEPTED,
          ORG_ADMIN,
          UserRole.BUSINESS_USER,
        ),
        service.updateOrderStatus(
          ORDER_NORTH,
          ORG_ID,
          FoodOrderStatus.CANCELLED,
          ORG_ADMIN,
          UserRole.BUSINESS_USER,
        ),
      ]);

      expect(resMain?.status).toBe(FoodOrderStatus.ACCEPTED);
      expect(resNorth?.status).toBe(FoodOrderStatus.CANCELLED);
      expect(prisma.getCommittedHistories()).toHaveLength(2);
    });

    it('rolls back FoodOrder status update when FoodOrderStatusHistory creation fails', async () => {
      const prisma = buildBaseHarness({ failHistoryOnOrderId: ORDER_MAIN });
      const service = new OrdersService(prisma);

      await expect(
        service.updateOrderStatus(
          ORDER_MAIN,
          ORG_ID,
          FoodOrderStatus.ACCEPTED,
          ORG_ADMIN,
          UserRole.BUSINESS_USER,
        ),
      ).rejects.toThrow('Simulated history insert failure');

      expect(
        prisma.getCommittedOrders().find((o: any) => o.id === ORDER_MAIN).status,
      ).toBe(FoodOrderStatus.PENDING);
      expect(prisma.getCommittedHistories()).toHaveLength(0);
    });
  });
});
