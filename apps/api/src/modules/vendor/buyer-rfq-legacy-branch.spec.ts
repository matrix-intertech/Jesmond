import { ForbiddenException, INestApplication } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { BuyerAccessGuard, BUYER_PERMISSIONS } from '../buyer/guards/buyer-access.guard';
import {
  BUYER_PERMISSIONS as ACCESS_PERMS,
  BuyerAccessService,
} from '../buyer/services/buyer-access.service';
import { PrismaService } from '../prisma/prisma.service';
import { BuyerRfqController } from './controllers/buyer-rfq.controller';
import { BuyerRfqBranchGuard } from './guards/buyer-rfq-branch.guard';
import { VendorQuotationsService } from './services/vendor-quotations.service';
import { VendorRfqService } from './services/vendor-rfq.service';

describe('Buyer RFQ Branch Isolation & Legacy NULL-Branch Visibility', () => {
  let app: INestApplication;
  let currentUser: any;
  let rfqsStore: any[];
  let quotesStore: any[];
  let staffStore: Record<string, any>;
  let branchesStore: Array<{ id: string; organizationId: string; name: string; isActive: boolean }>;
  let prisma: any;

  const ORG_1 = 'org-retail-1';
  const ORG_2 = 'org-retail-2';
  const BRANCH_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const BRANCH_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  const RFQ_A = '11111111-1111-4111-8111-111111111111';
  const RFQ_B = '22222222-2222-4222-8222-222222222222';
  const RFQ_LEGACY = '33333333-3333-4333-8333-333333333333';
  const QUOTE_A = '44444444-4444-4444-8444-444444444444';
  const QUOTE_B = '55555555-5555-4555-8555-555555555555';
  const QUOTE_LEGACY = '66666666-6666-4666-8666-666666666666';

  const USER_BRANCH_A = { id: 'user-a', organizationId: ORG_1, role: 'ORG_STAFF' };
  const USER_BRANCH_B = { id: 'user-b', organizationId: ORG_1, role: 'ORG_STAFF' };
  const USER_UNASSIGNED = { id: 'user-none', organizationId: ORG_1, role: 'ORG_STAFF' };
  const USER_ADMIN = { id: 'user-admin', organizationId: ORG_1, role: 'ADMIN' };
  const USER_WILDCARD = { id: 'user-wild', organizationId: ORG_1, role: 'ORG_STAFF' };
  const USER_OTHER_ORG = { id: 'user-org2', organizationId: ORG_2, role: 'ADMIN' };

  beforeEach(async () => {
    currentUser = USER_BRANCH_A;
    branchesStore = [
      { id: BRANCH_A, organizationId: ORG_1, name: 'Branch A', isActive: true },
      { id: BRANCH_B, organizationId: ORG_1, name: 'Branch B', isActive: true },
    ];
    rfqsStore = [
      {
        id: RFQ_A,
        rfqNumber: 'RFQ-A',
        title: 'Branch A RFQ',
        status: 'QUOTED',
        buyerOrganizationId: ORG_1,
        buyerBranchId: BRANCH_A,
        createdByUserId: USER_BRANCH_A.id,
        createdAt: new Date('2026-12-15T01:00:00Z'),
        buyerBranch: { id: BRANCH_A, name: 'Branch A' },
        _count: { items: 1, recipients: 1, quotations: 1 },
      },
      {
        id: RFQ_B,
        rfqNumber: 'RFQ-B',
        title: 'Branch B RFQ',
        status: 'QUOTED',
        buyerOrganizationId: ORG_1,
        buyerBranchId: BRANCH_B,
        createdByUserId: USER_BRANCH_B.id,
        createdAt: new Date('2026-12-15T01:00:00Z'),
        buyerBranch: { id: BRANCH_B, name: 'Branch B' },
        _count: { items: 1, recipients: 1, quotations: 1 },
      },
      {
        id: RFQ_LEGACY,
        rfqNumber: 'RFQ-LEG',
        title: 'Legacy Unbranched RFQ',
        status: 'QUOTED',
        buyerOrganizationId: ORG_1,
        buyerBranchId: null,
        // Even though USER_BRANCH_A created it and currently has Branch A,
        // historical branch ownership is not reliably established in DB.
        createdByUserId: USER_BRANCH_A.id,
        createdAt: new Date('2026-12-10T01:00:00Z'),
        buyerBranch: null,
        _count: { items: 1, recipients: 1, quotations: 1 },
      },
    ];
    quotesStore = [
      {
        id: QUOTE_A,
        rfqId: RFQ_A,
        quoteNumber: 'QT-A',
        status: 'SUBMITTED',
        buyerOrganizationId: ORG_1,
        totalMinor: 1000,
      },
      {
        id: QUOTE_B,
        rfqId: RFQ_B,
        quoteNumber: 'QT-B',
        status: 'SUBMITTED',
        buyerOrganizationId: ORG_1,
        totalMinor: 2000,
      },
      {
        id: QUOTE_LEGACY,
        rfqId: RFQ_LEGACY,
        quoteNumber: 'QT-LEG',
        status: 'SUBMITTED',
        buyerOrganizationId: ORG_1,
        totalMinor: 3000,
      },
    ];
    staffStore = {
      [`${USER_BRANCH_A.id}:${ORG_1}`]: {
        id: 'staff-a',
        role: 'ORG_STAFF',
        permissions: [ACCESS_PERMS.MARKETPLACE_VIEW, ACCESS_PERMS.ORDERS_CREATE],
        retailBranchId: null,
        branches: [{ branchId: BRANCH_A }],
      },
      [`${USER_BRANCH_B.id}:${ORG_1}`]: {
        id: 'staff-b',
        role: 'ORG_STAFF',
        permissions: [ACCESS_PERMS.MARKETPLACE_VIEW, ACCESS_PERMS.ORDERS_CREATE],
        retailBranchId: null,
        branches: [{ branchId: BRANCH_B }],
      },
      [`${USER_UNASSIGNED.id}:${ORG_1}`]: {
        id: 'staff-none',
        role: 'ORG_STAFF',
        permissions: [ACCESS_PERMS.MARKETPLACE_VIEW, ACCESS_PERMS.ORDERS_CREATE],
        retailBranchId: null,
        branches: [],
      },
      [`${USER_ADMIN.id}:${ORG_1}`]: {
        id: 'staff-admin',
        role: 'ADMIN',
        permissions: [],
        retailBranchId: null,
        branches: [],
      },
      [`${USER_WILDCARD.id}:${ORG_1}`]: {
        id: 'staff-wild',
        role: 'ORG_STAFF',
        permissions: ['*'],
        retailBranchId: null,
        branches: [],
      },
      [`${USER_OTHER_ORG.id}:${ORG_2}`]: {
        id: 'staff-org2',
        role: 'ADMIN',
        permissions: ['*'],
        retailBranchId: null,
        branches: [],
      },
    };

    prisma = {
      $transaction: jest.fn((fn: any) => fn(prisma)),
      $queryRaw: jest.fn().mockResolvedValue([]),
      organization: {
        findUnique: jest.fn(({ where }: any) =>
          Promise.resolve({
            id: where.id,
            name: where.id,
            abn: '12345678901',
            type: 'RETAIL',
            businessCategory: 'RETAIL',
            status: 'VERIFIED',
            deletedAt: null,
            profileCompletion: { overallStatus: 'VERIFIED', isCompleted: true },
            vendorAccount: null,
          }),
        ),
      },
      orgStaff: {
        findFirst: jest.fn(({ where }: any) =>
          Promise.resolve(staffStore[`${where.userId}:${where.organizationId}`] ?? null),
        ),
      },
      retailBranch: {
        findFirst: jest.fn(({ where }: any) =>
          Promise.resolve(
            branchesStore.find(
              (b) =>
                b.id === where.id &&
                b.organizationId === where.organizationId &&
                b.isActive,
            ) ?? null,
          ),
        ),
        findMany: jest.fn(({ where }: any) =>
          Promise.resolve(
            branchesStore.filter((b) => b.organizationId === where.organizationId),
          ),
        ),
      },
      vendorRfq: {
        findFirst: jest.fn(({ where }: any) =>
          Promise.resolve(
            rfqsStore.find(
              (r) =>
                r.id === where.id &&
                r.buyerOrganizationId === where.buyerOrganizationId,
            ) ?? null,
          ),
        ),
        findUnique: jest.fn(({ where }: any) =>
          Promise.resolve(rfqsStore.find((r) => r.id === where.id) ?? null),
        ),
        findMany: jest.fn(({ where }: any) => {
          const allowedBranches: string[] | undefined = where.buyerBranchId?.in;
          return Promise.resolve(
            rfqsStore.filter((r) => {
              if (r.buyerOrganizationId !== where.buyerOrganizationId) return false;
              if (allowedBranches !== undefined) {
                return Boolean(r.buyerBranchId && allowedBranches.includes(r.buyerBranchId));
              }
              return true;
            }),
          );
        }),
        count: jest.fn(({ where }: any) => {
          const allowedBranches: string[] | undefined = where.buyerBranchId?.in;
          return Promise.resolve(
            rfqsStore.filter((r) => {
              if (r.buyerOrganizationId !== where.buyerOrganizationId) return false;
              if (allowedBranches !== undefined) {
                return Boolean(r.buyerBranchId && allowedBranches.includes(r.buyerBranchId));
              }
              return true;
            }).length,
          );
        }),
        update: jest.fn(({ where, data }: any) => {
          const row = rfqsStore.find((r) => r.id === where.id);
          if (row && data.buyerBranchId) {
            row.buyerBranchId = data.buyerBranchId;
            const br = branchesStore.find((b) => b.id === data.buyerBranchId);
            row.buyerBranch = br ? { id: br.id, name: br.name } : null;
          }
          return Promise.resolve(row);
        }),
      },
      vendorQuotation: {
        findMany: jest.fn(({ where }: any) =>
          Promise.resolve(
            quotesStore.filter(
              (q) =>
                q.rfqId === where.rfqId &&
                q.buyerOrganizationId === where.buyerOrganizationId,
            ),
          ),
        ),
      },
      auditLog: { create: jest.fn().mockResolvedValue({}) },
    };

    const rfqService = new VendorRfqService(prisma, {} as any, {} as any, {} as any);
    jest.spyOn(rfqService as any, 'syncLazyExpiry').mockResolvedValue(undefined);
    const quotationsService = {
      listBuyerQuotationsForRfq: jest.fn(async (user: any, rfqId: string, ctx: any) => {
        await rfqService.getBuyerRfq(user, rfqId, ctx);
        return quotesStore.filter(
          (q) => q.rfqId === rfqId && q.buyerOrganizationId === user.organizationId,
        );
      }),
      acceptAndCreateOrder: jest.fn(async (user: any, rfqId: string, quotationId: string, _dto: any, ctx: any) => {
        await rfqService.getBuyerRfq(user, rfqId, ctx);
        return { order: { id: 'ord-1', orderNumber: 'VO-1' }, quotation: { id: quotationId } };
      }),
    };

    const moduleRef = await Test.createTestingModule({
      controllers: [BuyerRfqController],
      providers: [
        Reflector,
        RolesGuard,
        BuyerAccessGuard,
        BuyerAccessService,
        BuyerRfqBranchGuard,
        { provide: PrismaService, useValue: prisma },
        { provide: VendorRfqService, useValue: rfqService },
        { provide: VendorQuotationsService, useValue: quotationsService },
      ],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue({
        canActivate: (ctx: any) => {
          ctx.switchToHttp().getRequest().user = currentUser;
          return true;
        },
      })
      .compile();

    app = moduleRef.createNestApplication();
    await app.init();
  });

  afterEach(async () => {
    await app.close();
  });

  it('allows Branch A staff to see Branch A RFQs/quotations, hides Branch B and legacy NULL-branch RFQs (even if created by them), and blocks direct routes', async () => {
    currentUser = USER_BRANCH_A;
    const listRes = await request(app.getHttpServer())
      .get('/buyer/vendor/rfqs')
      .expect(200);
    expect(listRes.body.items.map((r: any) => r.id)).toEqual([RFQ_A]);
    expect(listRes.body.items[0]._count.quotations).toBe(1);

    const quotesRes = await request(app.getHttpServer())
      .get(`/buyer/vendor/rfqs/${RFQ_A}/quotations`)
      .expect(200);
    expect(quotesRes.body.map((q: any) => q.id)).toEqual([QUOTE_A]);

    await request(app.getHttpServer())
      .get(`/buyer/vendor/rfqs/${RFQ_B}`)
      .expect(403);
    await request(app.getHttpServer())
      .get(`/buyer/vendor/rfqs/${RFQ_B}/quotations`)
      .expect(403);
    await request(app.getHttpServer())
      .post(`/buyer/vendor/rfqs/${RFQ_B}/quotations/${QUOTE_B}/accept-and-create-order`)
      .send({})
      .expect(403);

    // Creator's current branch does not grant access to NULL-branch legacy RFQ
    await request(app.getHttpServer())
      .get(`/buyer/vendor/rfqs/${RFQ_LEGACY}`)
      .expect(403);
    await request(app.getHttpServer())
      .get(`/buyer/vendor/rfqs/${RFQ_LEGACY}/quotations`)
      .expect(403);
  });

  it('returns empty list and 403 on detail/quotation routes for unassigned ORG_STAFF (even on RFQs they created)', async () => {
    // Also add an RFQ created by USER_UNASSIGNED with buyerBranchId: null
    rfqsStore.push({
      id: '77777777-7777-4777-8777-777777777777',
      rfqNumber: 'RFQ-UNASSIGNED',
      title: 'Unassigned RFQ',
      status: 'QUOTED',
      buyerOrganizationId: ORG_1,
      buyerBranchId: null,
      createdByUserId: USER_UNASSIGNED.id,
      createdAt: new Date(),
      buyerBranch: null,
      _count: { items: 1, recipients: 1, quotations: 1 },
    });

    currentUser = USER_UNASSIGNED;
    const listRes = await request(app.getHttpServer())
      .get('/buyer/vendor/rfqs')
      .expect(200);
    expect(listRes.body.items).toEqual([]);

    await request(app.getHttpServer())
      .get(`/buyer/vendor/rfqs/${RFQ_A}`)
      .expect(403);
    await request(app.getHttpServer())
      .get(`/buyer/vendor/rfqs/${RFQ_LEGACY}`)
      .expect(403);
    await request(app.getHttpServer())
      .get('/buyer/vendor/rfqs/77777777-7777-4777-8777-777777777777/quotations')
      .expect(403);
  });

  it('allows ADMIN to view legacy NULL-branch RFQs/quotations and assign a branch, after which only assigned branch staff can access and accept', async () => {
    currentUser = USER_ADMIN;
    const adminList = await request(app.getHttpServer())
      .get('/buyer/vendor/rfqs')
      .expect(200);
    expect(adminList.body.items.map((r: any) => r.id)).toEqual([
      RFQ_A,
      RFQ_B,
      RFQ_LEGACY,
    ]);

    const adminQuotes = await request(app.getHttpServer())
      .get(`/buyer/vendor/rfqs/${RFQ_LEGACY}/quotations`)
      .expect(200);
    expect(adminQuotes.body.map((q: any) => q.id)).toEqual([QUOTE_LEGACY]);

    // Assign legacy RFQ to Branch A
    await request(app.getHttpServer())
      .patch(`/buyer/vendor/rfqs/${RFQ_LEGACY}/buyer-branch`)
      .send({ buyerBranchId: BRANCH_A })
      .expect(200);

    // Branch A staff can now see legacy RFQ, view quotation, and accept it
    currentUser = USER_BRANCH_A;
    const staffAList = await request(app.getHttpServer())
      .get('/buyer/vendor/rfqs')
      .expect(200);
    expect(staffAList.body.items.map((r: any) => r.id)).toEqual([
      RFQ_A,
      RFQ_LEGACY,
    ]);
    await request(app.getHttpServer())
      .get(`/buyer/vendor/rfqs/${RFQ_LEGACY}/quotations`)
      .expect(200);
    await request(app.getHttpServer())
      .post(`/buyer/vendor/rfqs/${RFQ_LEGACY}/quotations/${QUOTE_LEGACY}/accept-and-create-order`)
      .send({})
      .expect(201);

    // Branch B staff remains denied
    currentUser = USER_BRANCH_B;
    await request(app.getHttpServer())
      .get(`/buyer/vendor/rfqs/${RFQ_LEGACY}`)
      .expect(403);

    // Cross-organization user remains denied
    currentUser = USER_OTHER_ORG;
    await request(app.getHttpServer())
      .get(`/buyer/vendor/rfqs/${RFQ_A}`)
      .expect(404);
  });

  it('allows ORG_STAFF with wildcard [*] permission to view legacy NULL-branch RFQs and assign a branch', async () => {
    currentUser = USER_WILDCARD;
    const wildList = await request(app.getHttpServer())
      .get('/buyer/vendor/rfqs')
      .expect(200);
    expect(wildList.body.items.map((r: any) => r.id)).toEqual([
      RFQ_A,
      RFQ_B,
      RFQ_LEGACY,
    ]);

    await request(app.getHttpServer())
      .patch(`/buyer/vendor/rfqs/${RFQ_LEGACY}/buyer-branch`)
      .send({ buyerBranchId: BRANCH_B })
      .expect(200);

    currentUser = USER_BRANCH_B;
    await request(app.getHttpServer())
      .get(`/buyer/vendor/rfqs/${RFQ_LEGACY}`)
      .expect(200);
  });

  it('fails closed when buyerContext is missing and enforces branch authorization in real VendorQuotationsService', async () => {
    const rfqService = new VendorRfqService(prisma, {} as any, {} as any, {} as any);
    jest.spyOn(rfqService as any, 'syncLazyExpiry').mockResolvedValue(undefined);
    const realQuotationsService = new VendorQuotationsService(
      prisma,
      {} as any,
      rfqService,
      {} as any,
      { notifyOrganizationAdmins: jest.fn().mockResolvedValue(undefined) } as any,
    );

    // 1. Missing buyerContext fails closed for all 6 service methods
    await expect(
      (rfqService as any).listBuyerRfqs(USER_BRANCH_A, {}),
    ).rejects.toThrow(ForbiddenException);
    await expect(
      (rfqService as any).getBuyerRfq(USER_BRANCH_A, RFQ_A),
    ).rejects.toThrow(ForbiddenException);
    await expect(
      (realQuotationsService as any).listBuyerQuotationsForRfq(USER_BRANCH_A, RFQ_A),
    ).rejects.toThrow(ForbiddenException);
    await expect(
      (realQuotationsService as any).getBuyerQuotationAndMarkViewed(
        USER_BRANCH_A,
        RFQ_A,
        QUOTE_A,
      ),
    ).rejects.toThrow(ForbiddenException);
    await expect(
      (realQuotationsService as any).rejectQuotation(USER_BRANCH_A, RFQ_A, QUOTE_A, {
        reason: 'Denied',
      }),
    ).rejects.toThrow(ForbiddenException);
    await expect(
      (realQuotationsService as any).acceptAndCreateOrder(
        USER_BRANCH_A,
        RFQ_A,
        QUOTE_A,
        {},
      ),
    ).rejects.toThrow(ForbiddenException);

    // 2. Real VendorQuotationsService enforces branch scope on getBuyerQuotationAndMarkViewed & rejectQuotation
    const branchACtx: any = {
      userId: USER_BRANCH_A.id,
      organizationId: ORG_1,
      orgRole: 'ORG_STAFF',
      permissions: [ACCESS_PERMS.MARKETPLACE_VIEW, ACCESS_PERMS.ORDERS_CREATE],
      branchIds: [BRANCH_A],
    };
    const unassignedCtx: any = {
      userId: USER_UNASSIGNED.id,
      organizationId: ORG_1,
      orgRole: 'ORG_STAFF',
      permissions: [ACCESS_PERMS.MARKETPLACE_VIEW, ACCESS_PERMS.ORDERS_CREATE],
      branchIds: [],
    };

    prisma.vendorQuotation.findUnique = jest.fn().mockResolvedValue({
      ...quotesStore[1],
      statusHistory: [],
      vendorAccount: { organizationId: 'vendor-org' },
      items: [],
    });

    // Branch A staff cannot view or reject Branch B quotation
    await expect(
      realQuotationsService.getBuyerQuotationAndMarkViewed(
        USER_BRANCH_A,
        RFQ_B,
        QUOTE_B,
        branchACtx,
      ),
    ).rejects.toThrow(ForbiddenException);
    await expect(
      realQuotationsService.rejectQuotation(
        USER_BRANCH_A,
        RFQ_B,
        QUOTE_B,
        { reason: 'Cross branch' },
        branchACtx,
      ),
    ).rejects.toThrow(ForbiddenException);

    // Unassigned ORG_STAFF cannot view legacy NULL-branch quotation
    await expect(
      realQuotationsService.getBuyerQuotationAndMarkViewed(
        USER_UNASSIGNED,
        RFQ_LEGACY,
        QUOTE_LEGACY,
        unassignedCtx,
      ),
    ).rejects.toThrow(ForbiddenException);
  });
});
