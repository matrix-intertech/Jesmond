import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { AccountStatus, BusinessCategory, OrgType, UserRole } from '@prisma/client';
import request from 'supertest';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../../auth/guards/roles.guard';
import { OrgTypesGuard } from '../../auth/guards/org-types.guard';
import { BusinessCapabilityGuard } from '../../auth/guards/business-capability.guard';
import { SubscriptionGuard } from '../../subscriptions/guards/subscription.guard';
import { PrismaService } from '../../prisma/prisma.service';
import { InventoryController } from './inventory.controller';
import { InventoryService } from './inventory.service';
import { InventoryImportExportService } from './inventory-import-export.service';
import { RetailPermissionGuard } from '../auth/guards/retail-permission.guard';

describe('DEF-001 — Retail Inventory Branch Isolation (HTTP + Guard + Service)', () => {
  let app: INestApplication;
  let currentReqUser: any;
  let prismaMock: any;

  const ORG_A = 'org-retail-a';
  const ORG_B = 'org-retail-b';
  const BRANCH_MAIN = 'branch-a-main';
  const BRANCH_NORTH = 'branch-a-north';
  const BRANCH_B_MAIN = 'branch-b-main';

  const branches = [
    { id: BRANCH_MAIN, organizationId: ORG_A, name: 'Main Branch' },
    { id: BRANCH_NORTH, organizationId: ORG_A, name: 'North Branch' },
    { id: BRANCH_B_MAIN, organizationId: ORG_B, name: 'Retail B Main' },
  ];

  let staffMemberships: any[];

  beforeEach(async () => {
    staffMemberships = [
      {
        id: 'staff-main',
        userId: 'user-main',
        organizationId: ORG_A,
        role: UserRole.ORG_STAFF,
        permissions: ['INVENTORY_VIEW', 'INVENTORY_ADJUST'],
        retailBranchId: BRANCH_MAIN,
        deletedAt: null,
        branches: [{ branchId: BRANCH_MAIN }],
        user: { accountStatus: AccountStatus.ACTIVE, deletedAt: null },
      },
      {
        id: 'staff-north',
        userId: 'user-north',
        organizationId: ORG_A,
        role: UserRole.ORG_STAFF,
        permissions: ['INVENTORY_VIEW', 'INVENTORY_ADJUST'],
        retailBranchId: BRANCH_NORTH,
        deletedAt: null,
        branches: [{ branchId: BRANCH_NORTH }],
        user: { accountStatus: AccountStatus.ACTIVE, deletedAt: null },
      },
      {
        id: 'staff-unassigned',
        userId: 'user-unassigned',
        organizationId: ORG_A,
        role: UserRole.ORG_STAFF,
        permissions: ['*'],
        retailBranchId: null,
        deletedAt: null,
        branches: [],
        user: { accountStatus: AccountStatus.ACTIVE, deletedAt: null },
      },
      {
        id: 'staff-inactive',
        userId: 'user-inactive',
        organizationId: ORG_A,
        role: UserRole.ORG_STAFF,
        permissions: ['INVENTORY_VIEW'],
        retailBranchId: BRANCH_MAIN,
        deletedAt: null,
        branches: [{ branchId: BRANCH_MAIN }],
        user: { accountStatus: AccountStatus.DEACTIVATED, deletedAt: null },
      },
      {
        id: 'staff-deleted',
        userId: 'user-deleted',
        organizationId: ORG_A,
        role: UserRole.ORG_STAFF,
        permissions: ['INVENTORY_VIEW'],
        retailBranchId: BRANCH_MAIN,
        deletedAt: new Date('2026-01-01T00:00:00Z'),
        branches: [{ branchId: BRANCH_MAIN }],
        user: { accountStatus: AccountStatus.ACTIVE, deletedAt: null },
      },
      {
        id: 'staff-admin',
        userId: 'user-admin',
        organizationId: ORG_A,
        role: UserRole.ADMIN,
        permissions: ['*'],
        retailBranchId: BRANCH_MAIN,
        deletedAt: null,
        branches: [{ branchId: BRANCH_MAIN }, { branchId: BRANCH_NORTH }],
        user: { accountStatus: AccountStatus.ACTIVE, deletedAt: null },
      },
    ];

    prismaMock = {
      retailBranch: {
        findFirst: jest.fn(async ({ where }: any) =>
          branches.find(
            (b) => b.id === where.id && b.organizationId === where.organizationId,
          ) ?? null,
        ),
      },
      orgStaff: {
        findUnique: jest.fn(async ({ where }: any) =>
          staffMemberships.find(
            (s) =>
              s.userId === where.userId_organizationId.userId &&
              s.organizationId === where.userId_organizationId.organizationId,
          ) ?? null,
        ),
        findFirst: jest.fn(async ({ where }: any) =>
          staffMemberships.find(
            (s) =>
              s.userId === where.userId &&
              s.organizationId === where.organizationId &&
              (where.deletedAt === undefined || s.deletedAt === where.deletedAt),
          ) ?? null,
        ),
      },
      inventory: {
        findMany: jest.fn(async ({ where }: any) => [
          { id: `inv-${where.branchId}`, branchId: where.branchId, quantity: 10 },
        ]),
        findUnique: jest.fn(async () => ({ quantity: 10 })),
        upsert: jest.fn(async ({ where, create, update }: any) => ({
          id: `inv-${where.branchId_productId.branchId}`,
          branchId: where.branchId_productId.branchId,
          productId: where.branchId_productId.productId,
          quantity: update?.quantity ?? create?.quantity ?? 15,
        })),
      },
      product: {
        findFirst: jest.fn(async ({ where }: any) =>
          where.organizationId === ORG_A
            ? { id: where.id, organizationId: ORG_A }
            : null,
        ),
      },
      inventoryMovement: {
        findMany: jest.fn(async () => []),
        create: jest.fn(async ({ data }: any) => ({ id: 'mov-1', ...data })),
      },
      auditLog: {
        create: jest.fn(async ({ data }: any) => ({ id: 'audit-1', ...data })),
      },
    };
    prismaMock.$transaction = jest.fn(async (cb: any) => cb(prismaMock));

    const moduleRef = await Test.createTestingModule({
      controllers: [InventoryController],
      providers: [
        InventoryService,
        InventoryImportExportService,
        { provide: PrismaService, useValue: prismaMock },
      ],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue({
        canActivate: (ctx: any) => {
          ctx.switchToHttp().getRequest().user = currentReqUser;
          return true;
        },
      })
      .overrideGuard(RolesGuard)
      .useValue({ canActivate: () => true })
      .overrideGuard(OrgTypesGuard)
      .useValue({ canActivate: () => true })
      .overrideGuard(BusinessCapabilityGuard)
      .useValue({ canActivate: () => true })
      .overrideGuard(SubscriptionGuard)
      .useValue({ canActivate: () => true })
      .compile();

    app = moduleRef.createNestApplication();
    await app.init();
  });

  afterEach(async () => {
    await app.close();
  });

  const setUser = (userId: string, role: UserRole = UserRole.ORG_STAFF, orgId = ORG_A) => {
    currentReqUser = {
      id: userId,
      role,
      organizationId: orgId,
      orgType: OrgType.RETAIL,
      businessCategory: BusinessCategory.RETAIL,
    };
  };

  it('allows Main Branch staff on Main Branch and denies North Branch', async () => {
    setUser('user-main');
    const ok = await request(app.getHttpServer()).get(`/retail/inventory/${BRANCH_MAIN}`).expect(200);
    expect(ok.body).toHaveLength(1);
    expect(ok.body[0].branchId).toBe(BRANCH_MAIN);

    prismaMock.inventory.findMany.mockClear();
    await request(app.getHttpServer()).get(`/retail/inventory/${BRANCH_NORTH}`).expect(403);
    expect(prismaMock.inventory.findMany).not.toHaveBeenCalled();
  });

  it('allows North Branch staff on North Branch and denies Main Branch', async () => {
    setUser('user-north');
    const ok = await request(app.getHttpServer()).get(`/retail/inventory/${BRANCH_NORTH}`).expect(200);
    expect(ok.body[0].branchId).toBe(BRANCH_NORTH);

    prismaMock.inventory.findMany.mockClear();
    await request(app.getHttpServer()).get(`/retail/inventory/${BRANCH_MAIN}`).expect(403);
    expect(prismaMock.inventory.findMany).not.toHaveBeenCalled();
  });

  it('denies unassigned ORG_STAFF (even with wildcard [*]) on Main and North branches', async () => {
    setUser('user-unassigned');
    await request(app.getHttpServer()).get(`/retail/inventory/${BRANCH_MAIN}`).expect(403);
    await request(app.getHttpServer()).get(`/retail/inventory/${BRANCH_NORTH}`).expect(403);
    expect(prismaMock.inventory.findMany).not.toHaveBeenCalled();
  });

  it('denies Retail A staff from accessing Retail B branch inventory', async () => {
    setUser('user-main');
    await request(app.getHttpServer()).get(`/retail/inventory/${BRANCH_B_MAIN}`).expect(403);
    expect(prismaMock.inventory.findMany).not.toHaveBeenCalled();
  });

  it('denies inactive and soft-deleted memberships', async () => {
    setUser('user-inactive');
    await request(app.getHttpServer()).get(`/retail/inventory/${BRANCH_MAIN}`).expect(403);

    setUser('user-deleted');
    await request(app.getHttpServer()).get(`/retail/inventory/${BRANCH_MAIN}`).expect(403);
    expect(prismaMock.inventory.findMany).not.toHaveBeenCalled();
  });

  it('preserves Retail ADMIN access across all organization branches and blocks cross-org', async () => {
    setUser('user-admin');
    await request(app.getHttpServer()).get(`/retail/inventory/${BRANCH_MAIN}`).expect(200);
    await request(app.getHttpServer()).get(`/retail/inventory/${BRANCH_NORTH}`).expect(200);
    await request(app.getHttpServer()).get(`/retail/inventory/${BRANCH_B_MAIN}`).expect(403);
  });

  it('preserves platform SUPER_ADMIN and PLATFORM_ADMIN (ADMIN) access when operating with organization context, and rejects without org context', async () => {
    setUser('super-admin-1', UserRole.SUPER_ADMIN, ORG_A);
    currentReqUser.orgStaff = { role: UserRole.ADMIN, permissions: ['*'] };
    await request(app.getHttpServer()).get(`/retail/inventory/${BRANCH_MAIN}`).expect(200);
    await request(app.getHttpServer()).get(`/retail/inventory/${BRANCH_NORTH}`).expect(200);

    setUser('platform-admin-1', UserRole.ADMIN, ORG_A);
    currentReqUser.orgStaff = { role: UserRole.ADMIN, permissions: ['*'] };
    await request(app.getHttpServer()).get(`/retail/inventory/${BRANCH_MAIN}`).expect(200);

    // Without organization context, RetailPermissionGuard rejects as before
    setUser('platform-admin-1', UserRole.ADMIN, undefined as any);
    await request(app.getHttpServer()).get(`/retail/inventory/${BRANCH_MAIN}`).expect(403);
  });

  describe('POST /retail/inventory/:branchId/receive (receiveStock)', () => {
    const PAYLOAD = { productId: 'prod-a-1', quantity: 5, referenceNumber: 'PO-1' };

    it('allows Main Branch staff to receive stock for Main Branch and denies North Branch', async () => {
      setUser('user-main');
      await request(app.getHttpServer())
        .post(`/retail/inventory/${BRANCH_MAIN}/receive`)
        .send(PAYLOAD)
        .expect(201);
      expect(prismaMock.inventory.upsert).toHaveBeenCalledTimes(1);
      expect(prismaMock.inventoryMovement.create).toHaveBeenCalledTimes(1);

      prismaMock.inventory.upsert.mockClear();
      prismaMock.inventoryMovement.create.mockClear();
      await request(app.getHttpServer())
        .post(`/retail/inventory/${BRANCH_NORTH}/receive`)
        .send(PAYLOAD)
        .expect(403);
      expect(prismaMock.inventory.upsert).not.toHaveBeenCalled();
      expect(prismaMock.inventoryMovement.create).not.toHaveBeenCalled();
    });

    it('denies unassigned ORG_STAFF and cross-organization branch on receiveStock without mutating DB', async () => {
      setUser('user-unassigned');
      await request(app.getHttpServer())
        .post(`/retail/inventory/${BRANCH_MAIN}/receive`)
        .send(PAYLOAD)
        .expect(403);
      await request(app.getHttpServer())
        .post(`/retail/inventory/${BRANCH_NORTH}/receive`)
        .send(PAYLOAD)
        .expect(403);

      setUser('user-main');
      await request(app.getHttpServer())
        .post(`/retail/inventory/${BRANCH_B_MAIN}/receive`)
        .send(PAYLOAD)
        .expect(403);

      expect(prismaMock.inventory.upsert).not.toHaveBeenCalled();
      expect(prismaMock.inventoryMovement.create).not.toHaveBeenCalled();
    });

    it('preserves Organization ADMIN receiveStock access across all organization branches', async () => {
      setUser('user-admin');
      await request(app.getHttpServer())
        .post(`/retail/inventory/${BRANCH_MAIN}/receive`)
        .send(PAYLOAD)
        .expect(201);
      await request(app.getHttpServer())
        .post(`/retail/inventory/${BRANCH_NORTH}/receive`)
        .send(PAYLOAD)
        .expect(201);
      expect(prismaMock.inventory.upsert).toHaveBeenCalledTimes(2);
    });
  });
});
