import { ForbiddenException, UnauthorizedException } from '@nestjs/common';
import {
  AccountStatus,
  BusinessVerificationStatus,
  OrgStatus,
  UserRole,
} from '@prisma/client';
import {
  buildExportedCredentialsPayload,
  DEMO_EMAILS,
  DEMO_IDS,
  validateOrderCollisions,
} from '../../../../../../packages/db/prisma/seed-demo-food-kds';
import { JwtStrategy } from '../../auth/strategies/jwt.strategy';
import { BuyerAccessService } from '../../buyer/services/buyer-access.service';
import { MenuService } from '../menu/menu.service';
import { OrdersService } from './orders.service';

describe('Demo Food KDS Seed Safety & Authorization Validation', () => {
  it('detects and fails closed on Order ID collision with mismatching orderNumber or organizationId', () => {
    const result = validateOrderCollisions([
      {
        id: DEMO_IDS.ORDER_NEW,
        orderNumber: 'ORD-REAL-9999',
        organizationId: 'other-org-id',
      },
    ]);

    expect(result.collisions).toHaveLength(1);
    expect(result.collisions[0]).toContain(DEMO_IDS.ORDER_NEW);
    expect(result.existingOrderIds.size).toBe(0);
  });

  it('detects and fails closed on Order Number collision with mismatching id or organizationId', () => {
    const result = validateOrderCollisions([
      {
        id: 'unrelated-order-uuid',
        orderNumber: 'DEMO-KDS-101',
        organizationId: DEMO_IDS.ORG,
      },
    ]);

    expect(result.collisions).toHaveLength(1);
    expect(result.collisions[0]).toContain('DEMO-KDS-101');
    expect(result.existingOrderIds.size).toBe(0);
  });

  it('exports only Admin and Kitchen Staff credentials and never exports customer credentials', () => {
    const exported = buildExportedCredentialsPayload({
      adminEmail: DEMO_EMAILS.ADMIN,
      adminPassword: 'admin-secret-value',
      kitchenEmail: DEMO_EMAILS.KITCHEN,
      kitchenPassword: 'kitchen-secret-value',
      customerEmail: DEMO_EMAILS.CUSTOMER,
      customerPassword: 'customer-secret-value',
    } as any);

    expect(exported.adminEmail).toBe(DEMO_EMAILS.ADMIN);
    expect(exported.adminPassword).toBe('admin-secret-value');
    expect(exported.kitchenEmail).toBe(DEMO_EMAILS.KITCHEN);
    expect(exported.kitchenPassword).toBe('kitchen-secret-value');
    expect((exported as any).customerEmail).toBeUndefined();
    expect((exported as any).customerPassword).toBeUndefined();
  });

  it('rejects deactivated demo customer authentication in JwtStrategy', async () => {
    const prismaMock: any = {
      user: {
        findUnique: jest.fn(async () => ({
          id: DEMO_IDS.CUSTOMER_USER,
          email: DEMO_EMAILS.CUSTOMER,
          role: UserRole.STUDENT,
          accountStatus: AccountStatus.DEACTIVATED,
          deletedAt: null,
          staffRoles: [],
        })),
      },
    };
    const configMock: any = {
      get: jest.fn(() => 'test-jwt-secret'),
    };
    const strategy = new JwtStrategy(prismaMock, configMock);

    await expect(
      strategy.validate(
        { headers: {} },
        { sub: DEMO_IDS.CUSTOMER_USER, email: DEMO_EMAILS.CUSTOMER },
      ),
    ).rejects.toThrow(UnauthorizedException);
  });

  it('hides demo Food organization with isPubliclyVisible=false from public branch menu', async () => {
    const prismaMock: any = {
      retailBranch: {
        findUnique: jest.fn(async () => ({
          id: DEMO_IDS.BRANCH,
          isActive: true,
          organization: {
            isPubliclyVisible: false,
            deletedAt: null,
          },
        })),
      },
      foodMenu: { findMany: jest.fn() },
    };
    const menuService = new MenuService(prismaMock);

    const menus = await menuService.getPublicMenu(DEMO_IDS.BRANCH);
    expect(menus).toEqual([]);
    expect(prismaMock.foodMenu.findMany).not.toHaveBeenCalled();
  });

  it('blocks real procurement orders for PENDING + NOT_SUBMITTED demo Food org', async () => {
    const prismaMock: any = {
      orgStaff: {
        findFirst: jest.fn(async () => ({
          id: 'staff-admin-1',
          userId: DEMO_IDS.ADMIN_USER,
          organizationId: DEMO_IDS.ORG,
          role: UserRole.ADMIN,
          permissions: ['*'],
          deletedAt: null,
          retailBranchId: DEMO_IDS.BRANCH,
          branches: [{ branchId: DEMO_IDS.BRANCH }],
        })),
      },
      organization: {
        findUnique: jest.fn(async () => ({
          id: DEMO_IDS.ORG,
          name: 'Jesmond Kitchen Demo Bistro',
          abn: null,
          type: 'RETAIL',
          businessCategory: 'FOOD',
          status: OrgStatus.PENDING,
          deletedAt: null,
          profileCompletion: {
            overallStatus: BusinessVerificationStatus.NOT_SUBMITTED,
            isCompleted: false,
          },
          vendorAccount: null,
        })),
      },
    };
    const buyerAccess = new BuyerAccessService(prismaMock);

    const ctx = await buyerAccess.resolveBuyerContext({
      id: DEMO_IDS.ADMIN_USER,
      email: DEMO_EMAILS.ADMIN,
      role: UserRole.ORG_STAFF,
      organizationId: DEMO_IDS.ORG,
    } as any);
    expect(ctx.eligibility.canPlaceVendorOrders).toBe(false);
    expect(ctx.eligibility.canSubmitRfqAndProcure).toBe(false);
    expect(ctx.eligibility.orgStatus).toBe(OrgStatus.PENDING);
    expect(ctx.eligibility.verificationStatus).toBe(
      BusinessVerificationStatus.NOT_SUBMITTED,
    );
  });

  it('allows Food ADMIN & assigned Kitchen STAFF on KDS while denying unassigned ORG_STAFF even when org is PENDING', async () => {
    const prismaMock: any = {
      orgStaff: {
        findFirst: jest.fn(async ({ where }: any) => {
          if (where.userId === DEMO_IDS.ADMIN_USER) {
            return {
              role: UserRole.ADMIN,
              retailBranchId: DEMO_IDS.BRANCH,
              branches: [{ branchId: DEMO_IDS.BRANCH }],
              user: { accountStatus: AccountStatus.ACTIVE, deletedAt: null },
            };
          }
          if (where.userId === DEMO_IDS.KITCHEN_USER) {
            return {
              role: UserRole.ORG_STAFF,
              retailBranchId: DEMO_IDS.BRANCH,
              branches: [{ branchId: DEMO_IDS.BRANCH }],
              user: { accountStatus: AccountStatus.ACTIVE, deletedAt: null },
            };
          }
          return {
            role: UserRole.ORG_STAFF,
            retailBranchId: null,
            branches: [],
            user: { accountStatus: AccountStatus.ACTIVE, deletedAt: null },
          };
        }),
      },
      foodOrder: {
        findMany: jest.fn(async () => [{ id: DEMO_IDS.ORDER_NEW }]),
        count: jest.fn(async () => 1),
      },
    };
    const ordersService = new OrdersService(prismaMock);

    const adminRes = await ordersService.getBusinessOrders(
      DEMO_IDS.ORG,
      1,
      20,
      undefined,
      undefined,
      DEMO_IDS.ADMIN_USER,
      UserRole.ORG_STAFF,
    );
    expect(adminRes.data).toHaveLength(1);

    const staffRes = await ordersService.getBusinessOrders(
      DEMO_IDS.ORG,
      1,
      20,
      undefined,
      undefined,
      DEMO_IDS.KITCHEN_USER,
      UserRole.ORG_STAFF,
    );
    expect(staffRes.data).toHaveLength(1);

    await expect(
      ordersService.getBusinessOrders(
        DEMO_IDS.ORG,
        1,
        20,
        undefined,
        undefined,
        'unassigned-staff-id',
        UserRole.ORG_STAFF,
      ),
    ).rejects.toThrow(ForbiddenException);
  });
});
