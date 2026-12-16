import * as fs from 'fs';
import * as path from 'path';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
} from '@nestjs/common';
import { FoodOrderStatus, PrismaClient, UserRole } from '@prisma/client';
import { OrdersService } from './orders.service';

function loadLocalApiEnv() {
  if (process.env.DATABASE_URL) return;
  const envPath = path.resolve(__dirname, '../../../../.env');
  if (!fs.existsSync(envPath)) return;
  for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const match = line.match(/^\s*DATABASE_URL\s*=\s*"?([^"\r\n]+)"?\s*$/);
    if (match) {
      process.env.DATABASE_URL = match[1];
      break;
    }
  }
}

loadLocalApiEnv();

jest.setTimeout(30000);

describe('DEF-004 Live PostgreSQL Integration Verification', () => {
  const suffix = `${Date.now()}-${Math.floor(Math.random() * 10000)}`;

  let prismaSetup: PrismaClient;
  let prismaA: PrismaClient;
  let prismaB: PrismaClient;
  let serviceA: OrdersService;
  let serviceB: OrdersService;

  const createdOrderIds: string[] = [];
  const createdUserIds: string[] = [];
  const createdBranchIds: string[] = [];
  const createdOrgIds: string[] = [];

  let orgMainId: string;
  let orgOtherId: string;
  let branchMainId: string;
  let branchNorthId: string;
  let branchOtherId: string;
  let customerUserId: string;
  let mainStaffUserId: string;
  let northStaffUserId: string;
  let unassignedStaffUserId: string;
  let orgAdminUserId: string;

  async function createIsolatedOrder(params: {
    organizationId: string;
    branchId: string;
    status: FoodOrderStatus;
    tag: string;
  }) {
    const order = await prismaSetup.foodOrder.create({
      data: {
        orderNumber: `DEF004-${suffix}-${params.tag}`,
        organizationId: params.organizationId,
        branchId: params.branchId,
        userId: customerUserId,
        status: params.status,
        fulfillmentType: 'TAKEAWAY',
        paymentMethod: 'CASH',
        subtotal: 2500,
        total: 2500,
      },
    });
    createdOrderIds.push(order.id);
    return order;
  }

  beforeAll(async () => {
    prismaSetup = new PrismaClient();
    prismaA = new PrismaClient();
    prismaB = new PrismaClient();

    await Promise.all([
      prismaSetup.$connect(),
      prismaA.$connect(),
      prismaB.$connect(),
    ]);

    const dbInfo = await prismaSetup.$queryRaw<
      Array<{ current_database: string }>
    >`SELECT current_database()`;
    expect(dbInfo[0]?.current_database).toBe('jesmond2');

    serviceA = new OrdersService(prismaA as any);
    serviceB = new OrdersService(prismaB as any);

    const orgMain = await prismaSetup.organization.create({
      data: {
        name: `DEF004 QA Food Org ${suffix}`,
        type: 'RETAIL',
        businessCategory: 'FOOD',
        status: 'VERIFIED',
      },
    });
    orgMainId = orgMain.id;
    createdOrgIds.push(orgMainId);

    const orgOther = await prismaSetup.organization.create({
      data: {
        name: `DEF004 QA Other Org ${suffix}`,
        type: 'RETAIL',
        businessCategory: 'FOOD',
        status: 'VERIFIED',
      },
    });
    orgOtherId = orgOther.id;
    createdOrgIds.push(orgOtherId);

    const branchMain = await prismaSetup.retailBranch.create({
      data: { organizationId: orgMainId, name: `Main Branch ${suffix}` },
    });
    branchMainId = branchMain.id;
    createdBranchIds.push(branchMainId);

    const branchNorth = await prismaSetup.retailBranch.create({
      data: { organizationId: orgMainId, name: `North Branch ${suffix}` },
    });
    branchNorthId = branchNorth.id;
    createdBranchIds.push(branchNorthId);

    const branchOther = await prismaSetup.retailBranch.create({
      data: { organizationId: orgOtherId, name: `Other Branch ${suffix}` },
    });
    branchOtherId = branchOther.id;
    createdBranchIds.push(branchOtherId);

    const makeUser = async (tag: string, role: UserRole) => {
      const u = await prismaSetup.user.create({
        data: {
          email: `def004-${tag}-${suffix}@jesmond.local`,
          password: 'qa-hash-not-used-for-login',
          role,
          firstName: 'QA',
          lastName: tag,
          accountStatus: 'ACTIVE',
          emailVerified: true,
        },
      });
      createdUserIds.push(u.id);
      return u;
    };

    customerUserId = (await makeUser('customer', UserRole.STUDENT)).id;
    mainStaffUserId = (await makeUser('main-staff', UserRole.BUSINESS_USER))
      .id;
    northStaffUserId = (await makeUser('north-staff', UserRole.BUSINESS_USER))
      .id;
    unassignedStaffUserId = (
      await makeUser('unassigned-staff', UserRole.BUSINESS_USER)
    ).id;
    orgAdminUserId = (await makeUser('org-admin', UserRole.BUSINESS_USER)).id;

    await prismaSetup.orgStaff.create({
      data: {
        userId: mainStaffUserId,
        organizationId: orgMainId,
        role: UserRole.ORG_STAFF,
        permissions: ['*'],
        branches: { create: [{ branchId: branchMainId }] },
      },
    });

    await prismaSetup.orgStaff.create({
      data: {
        userId: northStaffUserId,
        organizationId: orgMainId,
        role: UserRole.ORG_STAFF,
        permissions: ['*'],
        branches: { create: [{ branchId: branchNorthId }] },
      },
    });

    await prismaSetup.orgStaff.create({
      data: {
        userId: unassignedStaffUserId,
        organizationId: orgMainId,
        role: UserRole.ORG_STAFF,
        permissions: ['*'],
      },
    });

    await prismaSetup.orgStaff.create({
      data: {
        userId: orgAdminUserId,
        organizationId: orgMainId,
        role: UserRole.ADMIN,
        permissions: ['*'],
      },
    });
  });

  afterAll(async () => {
    if (prismaSetup) {
      if (createdOrderIds.length > 0) {
        await prismaSetup.foodOrderStatusHistory.deleteMany({
          where: { foodOrderId: { in: createdOrderIds } },
        });
        await prismaSetup.foodOrder.deleteMany({
          where: { id: { in: createdOrderIds } },
        });
      }
      if (createdOrgIds.length > 0) {
        await prismaSetup.orgStaffBranch.deleteMany({
          where: { staff: { organizationId: { in: createdOrgIds } } },
        });
        await prismaSetup.orgStaff.deleteMany({
          where: { organizationId: { in: createdOrgIds } },
        });
      }
      if (createdBranchIds.length > 0) {
        await prismaSetup.retailBranch.deleteMany({
          where: { id: { in: createdBranchIds } },
        });
      }
      if (createdOrgIds.length > 0) {
        await prismaSetup.organization.deleteMany({
          where: { id: { in: createdOrgIds } },
        });
      }
      if (createdUserIds.length > 0) {
        await prismaSetup.user.deleteMany({
          where: { id: { in: createdUserIds } },
        });
      }
    }

    await Promise.all([
      prismaA?.$disconnect(),
      prismaB?.$disconnect(),
      prismaSetup?.$disconnect(),
    ]);
  });

  describe('Live PostgreSQL Concurrency & Atomicity (Scenarios A-F)', () => {
    it('Scenario A: Identical concurrent transitions (PREPARING -> READY) allow only one winner and create 1 history row', async () => {
      const order = await createIsolatedOrder({
        organizationId: orgMainId,
        branchId: branchMainId,
        status: FoodOrderStatus.PREPARING,
        tag: 'scen-a',
      });

      const beforeHistoryCount = await prismaSetup.foodOrderStatusHistory.count(
        { where: { foodOrderId: order.id } },
      );
      expect(beforeHistoryCount).toBe(0);

      const results = await Promise.allSettled([
        serviceA.updateOrderStatus(
          order.id,
          orgMainId,
          FoodOrderStatus.READY,
          orgAdminUserId,
          UserRole.BUSINESS_USER,
        ),
        serviceB.updateOrderStatus(
          order.id,
          orgMainId,
          FoodOrderStatus.READY,
          mainStaffUserId,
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

      const persisted = await prismaSetup.foodOrder.findUnique({
        where: { id: order.id },
      });
      expect(persisted?.status).toBe(FoodOrderStatus.READY);

      const afterHistoryCount = await prismaSetup.foodOrderStatusHistory.count({
        where: { foodOrderId: order.id },
      });
      expect(afterHistoryCount).toBe(1);
    });

    it('Scenario B: Incompatible concurrent transitions (PREPARING -> READY vs CANCELLED) allow only one valid transition', async () => {
      const order = await createIsolatedOrder({
        organizationId: orgMainId,
        branchId: branchMainId,
        status: FoodOrderStatus.PREPARING,
        tag: 'scen-b',
      });

      const results = await Promise.allSettled([
        serviceA.updateOrderStatus(
          order.id,
          orgMainId,
          FoodOrderStatus.READY,
          orgAdminUserId,
          UserRole.BUSINESS_USER,
        ),
        serviceB.updateOrderStatus(
          order.id,
          orgMainId,
          FoodOrderStatus.CANCELLED,
          mainStaffUserId,
          UserRole.BUSINESS_USER,
        ),
      ]);

      const fulfilled = results.filter(
        (r): r is PromiseFulfilledResult<any> => r.status === 'fulfilled',
      );
      const rejected = results.filter(
        (r): r is PromiseRejectedResult => r.status === 'rejected',
      );

      expect(fulfilled).toHaveLength(1);
      expect(rejected).toHaveLength(1);
      expect(
        rejected[0].reason instanceof ConflictException ||
          rejected[0].reason instanceof BadRequestException,
      ).toBe(true);

      const persisted = await prismaSetup.foodOrder.findUnique({
        where: { id: order.id },
      });
      expect(persisted?.status).toBe(fulfilled[0].value.status);

      const historyCount = await prismaSetup.foodOrderStatusHistory.count({
        where: { foodOrderId: order.id },
      });
      expect(historyCount).toBe(1);
    });

    it('Scenario C: Stale transition after completed transition is rejected and preserves persisted status', async () => {
      const order = await createIsolatedOrder({
        organizationId: orgMainId,
        branchId: branchMainId,
        status: FoodOrderStatus.PENDING,
        tag: 'scen-c',
      });

      await serviceA.updateOrderStatus(
        order.id,
        orgMainId,
        FoodOrderStatus.ACCEPTED,
        orgAdminUserId,
        UserRole.BUSINESS_USER,
      );

      await expect(
        serviceB.updateOrderStatus(
          order.id,
          orgMainId,
          FoodOrderStatus.ACCEPTED,
          mainStaffUserId,
          UserRole.BUSINESS_USER,
        ),
      ).rejects.toThrow(ConflictException);

      await expect(
        serviceB.updateOrderStatus(
          order.id,
          orgMainId,
          FoodOrderStatus.READY,
          mainStaffUserId,
          UserRole.BUSINESS_USER,
        ),
      ).rejects.toThrow(BadRequestException);

      const persisted = await prismaSetup.foodOrder.findUnique({
        where: { id: order.id },
      });
      expect(persisted?.status).toBe(FoodOrderStatus.ACCEPTED);

      const historyCount = await prismaSetup.foodOrderStatusHistory.count({
        where: { foodOrderId: order.id },
      });
      expect(historyCount).toBe(1);
    });

    it('Scenario D: Independent orders update concurrently without blocking each other', async () => {
      const order1 = await createIsolatedOrder({
        organizationId: orgMainId,
        branchId: branchMainId,
        status: FoodOrderStatus.PENDING,
        tag: 'scen-d1',
      });
      const order2 = await createIsolatedOrder({
        organizationId: orgMainId,
        branchId: branchNorthId,
        status: FoodOrderStatus.PENDING,
        tag: 'scen-d2',
      });

      const [res1, res2] = await Promise.all([
        serviceA.updateOrderStatus(
          order1.id,
          orgMainId,
          FoodOrderStatus.ACCEPTED,
          orgAdminUserId,
          UserRole.BUSINESS_USER,
        ),
        serviceB.updateOrderStatus(
          order2.id,
          orgMainId,
          FoodOrderStatus.CANCELLED,
          orgAdminUserId,
          UserRole.BUSINESS_USER,
        ),
      ]);

      expect(res1?.status).toBe(FoodOrderStatus.ACCEPTED);
      expect(res2?.status).toBe(FoodOrderStatus.CANCELLED);

      const [h1, h2] = await Promise.all([
        prismaSetup.foodOrderStatusHistory.count({
          where: { foodOrderId: order1.id },
        }),
        prismaSetup.foodOrderStatusHistory.count({
          where: { foodOrderId: order2.id },
        }),
      ]);
      expect(h1).toBe(1);
      expect(h2).toBe(1);
    });

    it('Scenario E: Transaction rollback on status-history insert failure leaves order status untouched', async () => {
      const order = await createIsolatedOrder({
        organizationId: orgMainId,
        branchId: branchMainId,
        status: FoodOrderStatus.PENDING,
        tag: 'scen-e',
      });

      // Trigger real PostgreSQL FK violation on FoodOrderStatusHistory.changedByUserId
      // after tx.foodOrder.updateMany executes inside the same $transaction.
      const nonExistentUserId = '00000000-0000-4000-8000-000000000999';
      await expect(
        serviceA.updateOrderStatus(
          order.id,
          orgMainId,
          FoodOrderStatus.ACCEPTED,
          nonExistentUserId,
          UserRole.SUPER_ADMIN,
        ),
      ).rejects.toThrow();

      const persisted = await prismaSetup.foodOrder.findUnique({
        where: { id: order.id },
      });
      expect(persisted?.status).toBe(FoodOrderStatus.PENDING);

      const historyCount = await prismaSetup.foodOrderStatusHistory.count({
        where: { foodOrderId: order.id },
      });
      expect(historyCount).toBe(0);
    });

    it('Scenario F: Duplicate transition request returns ConflictException with no duplicate history entry', async () => {
      const order = await createIsolatedOrder({
        organizationId: orgMainId,
        branchId: branchMainId,
        status: FoodOrderStatus.PENDING,
        tag: 'scen-f',
      });

      await serviceA.updateOrderStatus(
        order.id,
        orgMainId,
        FoodOrderStatus.ACCEPTED,
        mainStaffUserId,
        UserRole.BUSINESS_USER,
      );

      await expect(
        serviceB.updateOrderStatus(
          order.id,
          orgMainId,
          FoodOrderStatus.ACCEPTED,
          mainStaffUserId,
          UserRole.BUSINESS_USER,
        ),
      ).rejects.toThrow(ConflictException);

      const historyCount = await prismaSetup.foodOrderStatusHistory.count({
        where: { foodOrderId: order.id },
      });
      expect(historyCount).toBe(1);
    });
  });

  describe('Live PostgreSQL Branch Authorization Integration Checks', () => {
    it('enforces strict Main/North/Unassigned/Cross-Org isolation and preserves ADMIN access', async () => {
      const mainOrder = await createIsolatedOrder({
        organizationId: orgMainId,
        branchId: branchMainId,
        status: FoodOrderStatus.PENDING,
        tag: 'auth-main',
      });
      const northOrder = await createIsolatedOrder({
        organizationId: orgMainId,
        branchId: branchNorthId,
        status: FoodOrderStatus.PENDING,
        tag: 'auth-north',
      });
      const otherOrgOrder = await createIsolatedOrder({
        organizationId: orgOtherId,
        branchId: branchOtherId,
        status: FoodOrderStatus.PENDING,
        tag: 'auth-other',
      });

      // Main Branch staff: cannot read or update North Branch order
      await expect(
        serviceA.getBusinessOrder(
          northOrder.id,
          orgMainId,
          mainStaffUserId,
          UserRole.BUSINESS_USER,
        ),
      ).rejects.toThrow(ForbiddenException);

      await expect(
        serviceA.updateOrderStatus(
          northOrder.id,
          orgMainId,
          FoodOrderStatus.ACCEPTED,
          mainStaffUserId,
          UserRole.BUSINESS_USER,
        ),
      ).rejects.toThrow(ForbiddenException);

      // North Branch staff: cannot read or update Main Branch order
      await expect(
        serviceA.getBusinessOrder(
          mainOrder.id,
          orgMainId,
          northStaffUserId,
          UserRole.BUSINESS_USER,
        ),
      ).rejects.toThrow(ForbiddenException);

      await expect(
        serviceA.updateOrderStatus(
          mainOrder.id,
          orgMainId,
          FoodOrderStatus.ACCEPTED,
          northStaffUserId,
          UserRole.BUSINESS_USER,
        ),
      ).rejects.toThrow(ForbiddenException);

      // Unassigned staff: cannot access either branch
      await expect(
        serviceA.getBusinessOrders(
          orgMainId,
          1,
          20,
          undefined,
          undefined,
          unassignedStaffUserId,
          UserRole.BUSINESS_USER,
        ),
      ).rejects.toThrow(ForbiddenException);

      await expect(
        serviceA.getBusinessOrder(
          mainOrder.id,
          orgMainId,
          unassignedStaffUserId,
          UserRole.BUSINESS_USER,
        ),
      ).rejects.toThrow(ForbiddenException);

      await expect(
        serviceA.updateOrderStatus(
          northOrder.id,
          orgMainId,
          FoodOrderStatus.ACCEPTED,
          unassignedStaffUserId,
          UserRole.BUSINESS_USER,
        ),
      ).rejects.toThrow(ForbiddenException);

      // Cross-organization access denied
      await expect(
        serviceA.getBusinessOrder(
          otherOrgOrder.id,
          orgMainId,
          orgAdminUserId,
          UserRole.BUSINESS_USER,
        ),
      ).rejects.toThrow(BadRequestException);

      await expect(
        serviceA.updateOrderStatus(
          otherOrgOrder.id,
          orgMainId,
          FoodOrderStatus.ACCEPTED,
          orgAdminUserId,
          UserRole.BUSINESS_USER,
        ),
      ).rejects.toThrow(BadRequestException);

      // Verify denied mutations left all 3 orders in PENDING with 0 history rows
      const [hMain, hNorth, hOther] = await Promise.all([
        prismaSetup.foodOrderStatusHistory.count({
          where: { foodOrderId: mainOrder.id },
        }),
        prismaSetup.foodOrderStatusHistory.count({
          where: { foodOrderId: northOrder.id },
        }),
        prismaSetup.foodOrderStatusHistory.count({
          where: { foodOrderId: otherOrgOrder.id },
        }),
      ]);
      expect(hMain).toBe(0);
      expect(hNorth).toBe(0);
      expect(hOther).toBe(0);

      // Organization ADMIN retains org-wide access across Main & North branches
      const adminList = await serviceA.getBusinessOrders(
        orgMainId,
        1,
        50,
        undefined,
        undefined,
        orgAdminUserId,
        UserRole.BUSINESS_USER,
      );
      const adminOrderIds = adminList.data.map((o: any) => o.id);
      expect(adminOrderIds).toContain(mainOrder.id);
      expect(adminOrderIds).toContain(northOrder.id);
      expect(adminOrderIds).not.toContain(otherOrgOrder.id);

      const updatedMain = await serviceA.updateOrderStatus(
        mainOrder.id,
        orgMainId,
        FoodOrderStatus.ACCEPTED,
        orgAdminUserId,
        UserRole.BUSINESS_USER,
      );
      const updatedNorth = await serviceB.updateOrderStatus(
        northOrder.id,
        orgMainId,
        FoodOrderStatus.ACCEPTED,
        orgAdminUserId,
        UserRole.BUSINESS_USER,
      );
      expect(updatedMain?.status).toBe(FoodOrderStatus.ACCEPTED);
      expect(updatedNorth?.status).toBe(FoodOrderStatus.ACCEPTED);
    });
  });
});
