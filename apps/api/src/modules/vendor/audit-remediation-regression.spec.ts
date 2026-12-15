import { ForbiddenException, INestApplication } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { VendorConversationContextType } from '@prisma/client';
import request from 'supertest';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { BuyerAccessGuard } from '../buyer/guards/buyer-access.guard';
import {
  BUYER_PERMISSIONS,
  BuyerAccessService,
} from '../buyer/services/buyer-access.service';
import { PrismaService } from '../prisma/prisma.service';
import { BuyerMessagingController } from './controllers/buyer-messaging.controller';
import { BuyerPaymentsReviewsController } from './controllers/buyer-payments-reviews.controller';
import { BuyerRfqController } from './controllers/buyer-rfq.controller';
import { BuyerInvoicesController } from './controllers/vendor-invoices.controller';
import {
  BuyerFinancialBranchGuard,
  BuyerInvoiceBranchGuard,
  BuyerMessagingBranchGuard,
} from './guards/buyer-adjacent-branch.guard';
import { BuyerRfqBranchGuard } from './guards/buyer-rfq-branch.guard';
import { VendorConversationAccessService } from './services/vendor-conversation-access.service';
import { VendorInvoicesService } from './services/vendor-invoices.service';
import { VendorMessagingService } from './services/vendor-messaging.service';
import { VendorPaymentsService } from './services/vendor-payments.service';
import { VendorQuotationsService } from './services/vendor-quotations.service';
import { VendorReviewsService } from './services/vendor-reviews.service';
import { VendorRfqService } from './services/vendor-rfq.service';

describe('QA Audit Remediation Regressions (HIGH-1, MEDIUM-1, MEDIUM-2, MEDIUM-3, LOW-1)', () => {
  describe('PHASE 2: NestJS Guard Pipeline — HIGH-1 & MEDIUM-1', () => {
    let app: INestApplication;
    let currentUser: any;
    let prisma: any;
    let rfqService: any;
    let messagingService: any;
    let paymentsService: any;
    let reviewsService: any;
    let invoicesService: any;

    const BUYER_ORG = 'org-buyer-1';
    const OTHER_ORG = 'org-other-2';
    const BRANCH_1 = '11111111-1111-4111-8111-111111111111';
    const BRANCH_2 = '22222222-2222-4222-8222-222222222222';
    const RFQ_1 = '33333333-3333-4333-8333-333333333333';
    const ATT_1 = '44444444-4444-4444-8444-444444444444';
    const ORDER_1 = '55555555-5555-4555-8555-555555555555';

    beforeEach(async () => {
      currentUser = {
        id: 'user-buyer-1',
        organizationId: BUYER_ORG,
        role: 'ORG_STAFF',
      };

      prisma = {
        vendorEmployee: { findFirst: jest.fn().mockResolvedValue(null) },
        organization: {
          findUnique: jest.fn().mockResolvedValue({
            id: BUYER_ORG,
            name: 'Buyer Org',
            abn: '12345678901',
            type: 'RETAIL',
            businessCategory: 'RETAIL',
            status: 'VERIFIED',
            deletedAt: null,
            profileCompletion: {
              overallStatus: 'VERIFIED',
              isCompleted: true,
            },
            vendorAccount: null,
          }),
        },
        orgStaff: {
          findFirst: jest.fn().mockResolvedValue({
            id: 'staff-1',
            role: 'ORG_STAFF',
            permissions: [
              BUYER_PERMISSIONS.MARKETPLACE_VIEW,
              BUYER_PERMISSIONS.ORDERS_CREATE,
            ],
            retailBranchId: null,
            branches: [{ branchId: BRANCH_1 }],
          }),
        },
        businessProfileCompletion: {
          findUnique: jest.fn().mockResolvedValue({
            overallStatus: 'VERIFIED',
            isCompleted: true,
          }),
        },
        vendorRfq: {
          findFirst: jest.fn().mockResolvedValue({ buyerBranchId: BRANCH_1 }),
        },
        vendorOrder: {
          findFirst: jest.fn().mockResolvedValue({ buyerBranchId: BRANCH_1 }),
        },
        vendorConversation: {
          findFirst: jest.fn(),
        },
        vendorInvoice: {
          findFirst: jest.fn(),
        },
        vendorOrderPayment: {
          findUnique: jest.fn(),
        },
        vendorReview: {
          findUnique: jest.fn(),
        },
      };

      rfqService = {
        uploadAttachment: jest.fn().mockResolvedValue({ id: ATT_1 }),
        deleteAttachment: jest.fn().mockResolvedValue({ success: true }),
        getBuyerAttachmentDownloadUrl: jest
          .fn()
          .mockResolvedValue({ id: ATT_1, downloadUrl: 'https://signed.url' }),
      };
      messagingService = {
        listConversations: jest.fn().mockResolvedValue({ items: [], total: 0 }),
      };
      paymentsService = {
        recordPayment: jest.fn().mockResolvedValue({ id: 'pay-1' }),
        listBuyerOrderPayments: jest.fn().mockResolvedValue([]),
      };
      reviewsService = {
        submitReview: jest.fn().mockResolvedValue({ id: 'rev-1' }),
      };
      invoicesService = {
        listBuyerInvoices: jest.fn().mockResolvedValue([]),
      };

      const moduleRef = await Test.createTestingModule({
        controllers: [
          BuyerRfqController,
          BuyerMessagingController,
          BuyerPaymentsReviewsController,
          BuyerInvoicesController,
        ],
        providers: [
          Reflector,
          RolesGuard,
          BuyerAccessGuard,
          BuyerAccessService,
          BuyerRfqBranchGuard,
          BuyerMessagingBranchGuard,
          BuyerFinancialBranchGuard,
          BuyerInvoiceBranchGuard,
          { provide: PrismaService, useValue: prisma },
          { provide: VendorRfqService, useValue: rfqService },
          { provide: VendorQuotationsService, useValue: {} },
          { provide: VendorMessagingService, useValue: messagingService },
          { provide: VendorPaymentsService, useValue: paymentsService },
          { provide: VendorReviewsService, useValue: reviewsService },
          { provide: VendorInvoicesService, useValue: invoicesService },
        ],
      })
        .overrideGuard(JwtAuthGuard)
        .useValue({
          canActivate: (ctx: any) => {
            const req = ctx.switchToHttp().getRequest();
            req.user = currentUser;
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

    it('HIGH-1: enforces VendorEmployee isolation, buyer verification, permissions, org ownership, and branch scoping on RFQ attachments', async () => {
      // 1. Authorized verified buyer with ORDERS_CREATE + matching branch succeeds on upload, delete, download
      await request(app.getHttpServer())
        .post(`/buyer/vendor/rfqs/${RFQ_1}/attachments`)
        .expect(201);
      await request(app.getHttpServer())
        .delete(`/buyer/vendor/rfqs/${RFQ_1}/attachments/${ATT_1}`)
        .expect(200);
      await request(app.getHttpServer())
        .get(`/buyer/vendor/rfqs/${RFQ_1}/attachments/${ATT_1}/download`)
        .expect(200);

      // 2. Unverified buyer (PENDING org): blocked on upload & delete (403), allowed on download (200)
      prisma.organization.findUnique.mockResolvedValueOnce({
        id: BUYER_ORG,
        name: 'Buyer Org',
        businessCategory: 'RETAIL',
        status: 'PENDING',
        deletedAt: null,
        profileCompletion: { overallStatus: 'PENDING_REVIEW', isCompleted: true },
        vendorAccount: null,
      });
      await request(app.getHttpServer())
        .post(`/buyer/vendor/rfqs/${RFQ_1}/attachments`)
        .expect(403);

      prisma.organization.findUnique.mockResolvedValueOnce({
        id: BUYER_ORG,
        name: 'Buyer Org',
        businessCategory: 'RETAIL',
        status: 'PENDING',
        deletedAt: null,
        profileCompletion: { overallStatus: 'PENDING_REVIEW', isCompleted: true },
        vendorAccount: null,
      });
      await request(app.getHttpServer())
        .delete(`/buyer/vendor/rfqs/${RFQ_1}/attachments/${ATT_1}`)
        .expect(403);

      prisma.organization.findUnique.mockResolvedValueOnce({
        id: BUYER_ORG,
        name: 'Buyer Org',
        businessCategory: 'RETAIL',
        status: 'PENDING',
        deletedAt: null,
        profileCompletion: { overallStatus: 'PENDING_REVIEW', isCompleted: true },
        vendorAccount: null,
      });
      await request(app.getHttpServer())
        .get(`/buyer/vendor/rfqs/${RFQ_1}/attachments/${ATT_1}/download`)
        .expect(200);

      // 3. Buyer with MARKETPLACE_VIEW only (missing ORDERS_CREATE): blocked on upload (403)
      prisma.orgStaff.findFirst.mockResolvedValueOnce({
        id: 'staff-1',
        role: 'ORG_STAFF',
        permissions: [BUYER_PERMISSIONS.MARKETPLACE_VIEW],
        retailBranchId: null,
        branches: [{ branchId: BRANCH_1 }],
      });
      await request(app.getHttpServer())
        .post(`/buyer/vendor/rfqs/${RFQ_1}/attachments`)
        .expect(403);

      // 4. Wrong organization (RFQ not found in caller org) -> 404
      prisma.vendorRfq.findFirst.mockResolvedValueOnce(null);
      await request(app.getHttpServer())
        .get(`/buyer/vendor/rfqs/${RFQ_1}/attachments/${ATT_1}/download`)
        .expect(404);

      // 5. Wrong branch -> 403
      prisma.vendorRfq.findFirst.mockResolvedValueOnce({
        buyerBranchId: BRANCH_2,
      });
      await request(app.getHttpServer())
        .get(`/buyer/vendor/rfqs/${RFQ_1}/attachments/${ATT_1}/download`)
        .expect(403);

      // 6. VendorEmployee (without explicit buyer.* permission) blocked -> 403
      prisma.orgStaff.findFirst.mockResolvedValueOnce({
        id: 'staff-1',
        role: 'ORG_STAFF',
        permissions: ['RETAIL_DASHBOARD_VIEW'],
        retailBranchId: null,
        branches: [{ branchId: BRANCH_1 }],
      });
      prisma.organization.findUnique.mockResolvedValueOnce({
        id: BUYER_ORG,
        name: 'Buyer Org',
        businessCategory: 'RETAIL',
        status: 'VERIFIED',
        deletedAt: null,
        profileCompletion: { overallStatus: 'VERIFIED', isCompleted: true },
        vendorAccount: {
          id: 'va-1',
          employees: [{ id: 've-1', isOwner: false, status: 'ACTIVE' }],
        },
      });
      await request(app.getHttpServer())
        .get(`/buyer/vendor/rfqs/${RFQ_1}/attachments/${ATT_1}/download`)
        .expect(403);
    });

    it('MEDIUM-1: enforces VendorEmployee isolation and method-level ORDERS_CREATE override on adjacent buyer controllers', async () => {
      // 1. VendorEmployee (with only RETAIL_DASHBOARD_VIEW, no explicit buyer.*) blocked across BuyerMessaging, BuyerInvoices, BuyerPaymentsReviews
      prisma.orgStaff.findFirst.mockResolvedValue({
        id: 'staff-1',
        role: 'ORG_STAFF',
        permissions: ['RETAIL_DASHBOARD_VIEW'],
        retailBranchId: null,
        branches: [{ branchId: BRANCH_1 }],
      });
      prisma.organization.findUnique.mockResolvedValue({
        id: BUYER_ORG,
        name: 'Buyer Org',
        businessCategory: 'RETAIL',
        status: 'VERIFIED',
        deletedAt: null,
        profileCompletion: { overallStatus: 'VERIFIED', isCompleted: true },
        vendorAccount: {
          id: 'va-1',
          employees: [{ id: 've-1', isOwner: false, status: 'ACTIVE' }],
        },
      });
      await request(app.getHttpServer())
        .get('/buyer/vendor/conversations')
        .expect(403);
      await request(app.getHttpServer())
        .get('/procurement/invoices')
        .expect(403);
      await request(app.getHttpServer())
        .get(`/buyer/vendor/orders/${ORDER_1}/payments`)
        .expect(403);
      await request(app.getHttpServer())
        .post(`/buyer/vendor/orders/${ORDER_1}/payments`)
        .send({})
        .expect(403);

      prisma.organization.findUnique.mockResolvedValue({
        id: BUYER_ORG,
        name: 'Buyer Org',
        businessCategory: 'RETAIL',
        status: 'VERIFIED',
        deletedAt: null,
        profileCompletion: { overallStatus: 'VERIFIED', isCompleted: true },
        vendorAccount: null,
      });

      // 2. User with MARKETPLACE_VIEW only can read, but is denied mutating routes requiring ORDERS_CREATE
      prisma.orgStaff.findFirst.mockResolvedValue({
        id: 'staff-1',
        role: 'ORG_STAFF',
        permissions: [BUYER_PERMISSIONS.MARKETPLACE_VIEW],
        retailBranchId: null,
        branches: [{ branchId: BRANCH_1 }],
      });
      await request(app.getHttpServer())
        .get('/buyer/vendor/conversations')
        .expect(200);
      await request(app.getHttpServer())
        .get('/procurement/invoices')
        .expect(200);
      await request(app.getHttpServer())
        .get(`/buyer/vendor/orders/${ORDER_1}/payments`)
        .expect(200);
      await request(app.getHttpServer())
        .post(`/buyer/vendor/orders/${ORDER_1}/payments`)
        .send({})
        .expect(403);
      await request(app.getHttpServer())
        .post(`/buyer/vendor/orders/${ORDER_1}/reviews`)
        .send({})
        .expect(403);

      // 3. User with ORDERS_CREATE + matching branch succeeds on POST payment
      prisma.orgStaff.findFirst.mockResolvedValue({
        id: 'staff-1',
        role: 'ORG_STAFF',
        permissions: [
          BUYER_PERMISSIONS.MARKETPLACE_VIEW,
          BUYER_PERMISSIONS.ORDERS_CREATE,
        ],
        retailBranchId: null,
        branches: [{ branchId: BRANCH_1 }],
      });
      await request(app.getHttpServer())
        .post(`/buyer/vendor/orders/${ORDER_1}/payments`)
        .send({})
        .expect(201);

      // 4. Wrong organization user cannot bypass with OTHER_ORG
      currentUser = {
        id: 'user-other',
        organizationId: OTHER_ORG,
        role: 'ORG_STAFF',
      };
      prisma.orgStaff.findFirst.mockResolvedValueOnce(null);
      await request(app.getHttpServer())
        .get('/procurement/invoices')
        .expect(403);
    });
  });

  describe('LOW-1: VendorConversationAccessService.assertCanAccessConversation', () => {
    const makeAccessService = (prisma: any, vendorAccess: any = {}) =>
      new VendorConversationAccessService(prisma, {
        assertStaffHasProfileAccess: jest.fn().mockResolvedValue(undefined),
        assertOrgAdminOrVendorAdmin: jest.fn(),
        ...vendorAccess,
      });

    const generalConv = {
      id: 'conv-gen-1',
      contextType: 'GENERAL',
      buyerOrganizationId: 'buyer-org',
      vendorAccountId: 'va-1',
      profileId: 'prof-1',
      locationId: null,
      orderId: null,
      rfqId: null,
      rfqRecipientId: null,
      status: 'ACTIVE',
      lastMessageAt: null,
      archivedAt: null,
      archivedByUserId: null,
      createdAt: new Date(),
      updatedAt: new Date(),
      vendorAccount: { id: 'va-1', organizationId: 'vendor-org' },
    };

    it('denies branchless ORG_STAFF on buyer-side GENERAL conversations', async () => {
      const prisma: any = {
        orgStaff: {
          findFirst: jest.fn().mockResolvedValue({
            id: 'staff-1',
            role: 'ORG_STAFF',
            permissions: [BUYER_PERMISSIONS.MARKETPLACE_VIEW],
            retailBranchId: null,
            branches: [],
          }),
        },
        vendorConversation: {
          findUnique: jest.fn().mockResolvedValue(generalConv),
        },
        vendorConversationParticipant: {
          findUnique: jest.fn().mockResolvedValue(null),
        },
      };
      const service = makeAccessService(prisma);

      await expect(
        service.assertCanAccessConversation('conv-gen-1', {
          id: 'u1',
          organizationId: 'buyer-org',
          role: 'ORG_STAFF',
        } as any),
      ).rejects.toThrow(ForbiddenException);
    });

    it('allows branch-assigned ORG_STAFF on GENERAL conversations and enforces branch scope on ORDER conversations', async () => {
      const prisma: any = {
        orgStaff: {
          findFirst: jest.fn().mockResolvedValue({
            id: 'staff-1',
            role: 'ORG_STAFF',
            permissions: [BUYER_PERMISSIONS.MARKETPLACE_VIEW],
            retailBranchId: null,
            branches: [{ branchId: 'branch-1' }],
          }),
        },
        vendorConversation: {
          findUnique: jest
            .fn()
            .mockResolvedValueOnce(generalConv)
            .mockResolvedValueOnce({
              ...generalConv,
              id: 'conv-ord-1',
              contextType: 'ORDER',
              orderId: 'order-1',
            })
            .mockResolvedValueOnce({
              ...generalConv,
              id: 'conv-ord-2',
              contextType: 'ORDER',
              orderId: 'order-2',
            }),
        },
        vendorOrder: {
          findFirst: jest
            .fn()
            .mockResolvedValueOnce({ buyerBranchId: 'branch-1' })
            .mockResolvedValueOnce({ buyerBranchId: 'branch-2' }),
        },
        vendorConversationParticipant: {
          findUnique: jest.fn().mockResolvedValue(null),
        },
      };
      const service = makeAccessService(prisma);
      const user = {
        id: 'u1',
        organizationId: 'buyer-org',
        role: 'ORG_STAFF',
      } as any;

      const genRes = await service.assertCanAccessConversation('conv-gen-1', user);
      expect(genRes.callerSide).toBe('BUYER');

      const ord1Res = await service.assertCanAccessConversation('conv-ord-1', user);
      expect(ord1Res.callerSide).toBe('BUYER');

      await expect(
        service.assertCanAccessConversation('conv-ord-2', user),
      ).rejects.toThrow(ForbiddenException);
    });

    it('preserves ADMIN access on GENERAL conversations even without branch assignment', async () => {
      const prisma: any = {
        orgStaff: {
          findFirst: jest.fn().mockResolvedValue({
            id: 'staff-admin',
            role: 'ADMIN',
            permissions: [],
            retailBranchId: null,
            branches: [],
          }),
        },
        vendorConversation: {
          findUnique: jest.fn().mockResolvedValue(generalConv),
        },
        vendorConversationParticipant: {
          findUnique: jest.fn().mockResolvedValue(null),
        },
      };
      const service = makeAccessService(prisma);

      const res = await service.assertCanAccessConversation('conv-gen-1', {
        id: 'u-admin',
        organizationId: 'buyer-org',
        role: 'ADMIN',
      } as any);
      expect(res.callerSide).toBe('BUYER');
    });

    it('preserves authorized vendor access and denies wrong organization', async () => {
      const assertStaffHasProfileAccess = jest.fn().mockResolvedValue(undefined);
      const prisma: any = {
        orgStaff: {
          findFirst: jest.fn().mockResolvedValue({ id: 'staff-v1' }),
        },
        vendorConversation: {
          findUnique: jest.fn().mockResolvedValue(generalConv),
        },
        vendorConversationParticipant: {
          findUnique: jest.fn().mockResolvedValue(null),
        },
      };
      const service = makeAccessService(prisma, { assertStaffHasProfileAccess });

      const vendorRes = await service.assertCanAccessConversation('conv-gen-1', {
        id: 'u-vendor',
        organizationId: 'vendor-org',
        role: 'ORG_STAFF',
      } as any);
      expect(vendorRes.callerSide).toBe('VENDOR');
      expect(assertStaffHasProfileAccess).toHaveBeenCalledWith(
        'prof-1',
        expect.objectContaining({ id: 'u-vendor' }),
        { locationId: undefined },
      );

      await expect(
        service.assertCanAccessConversation('conv-gen-1', {
          id: 'u-stranger',
          organizationId: 'stranger-org',
          role: 'ORG_STAFF',
        } as any),
      ).rejects.toThrow(ForbiddenException);
    });
  });

  describe('MEDIUM-2: Branchless ORG_STAFF denied GENERAL conversations & notifications', () => {
    it('denies POST /buyer/vendor/conversations (GENERAL) and GET :id (GENERAL) for branchless ORG_STAFF in BuyerMessagingBranchGuard', async () => {
      const prisma: any = {
        orgStaff: {
          findFirst: jest.fn().mockResolvedValue({
            id: 'staff-1',
            role: 'ORG_STAFF',
            permissions: [BUYER_PERMISSIONS.MARKETPLACE_VIEW],
            retailBranchId: null,
            branches: [],
          }),
        },
        vendorConversation: {
          findFirst: jest.fn().mockResolvedValue({
            orderId: null,
            rfqId: null,
          }),
        },
      };
      const guard = new BuyerMessagingBranchGuard(prisma);
      const makeCtx = (req: any) =>
        ({
          switchToHttp: () => ({ getRequest: () => req }),
        }) as any;

      await expect(
        guard.canActivate(
          makeCtx({
            user: { id: 'u1', organizationId: 'org-1', role: 'ORG_STAFF' },
            method: 'POST',
            params: {},
            body: { profileId: 'prof-1' },
          }),
        ),
      ).rejects.toThrow(ForbiddenException);

      await expect(
        guard.canActivate(
          makeCtx({
            user: { id: 'u1', organizationId: 'org-1', role: 'ORG_STAFF' },
            method: 'GET',
            params: { id: 'conv-general-1' },
            body: {},
          }),
        ),
      ).rejects.toThrow(ForbiddenException);

      // GET list returns true at guard level (service returns empty list)
      await expect(
        guard.canActivate(
          makeCtx({
            user: { id: 'u1', organizationId: 'org-1', role: 'ORG_STAFF' },
            method: 'GET',
            params: {},
            body: {},
          }),
        ),
      ).resolves.toBe(true);
    });

    it('denies GENERAL conversation creation and returns empty list in VendorMessagingService for branchless ORG_STAFF', async () => {
      const prisma: any = {
        orgStaff: {
          findFirst: jest.fn().mockResolvedValue({
            id: 'staff-1',
            role: 'ORG_STAFF',
            permissions: [BUYER_PERMISSIONS.MARKETPLACE_VIEW],
            retailBranchId: null,
            branches: [],
          }),
        },
        vendorBusinessProfile: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'prof-1',
            vendorAccountId: 'va-1',
            deletedAt: null,
            isActive: true,
            vendorAccount: { organizationId: 'vendor-org', status: 'APPROVED' },
          }),
        },
        vendorConversation: {
          findMany: jest.fn(),
          count: jest.fn(),
        },
      };
      const accessService: any = {
        assertActiveOrgStaff: jest.fn().mockResolvedValue('org-1'),
      };
      const vendorAccess: any = {
        assertOrgScope: jest.fn().mockResolvedValue('org-1'),
      };
      const service = new VendorMessagingService(
        prisma,
        {} as any,
        vendorAccess,
        accessService,
        {} as any,
      );

      await expect(
        service.createOrGetConversation(
          { id: 'u1', organizationId: 'org-1', role: 'ORG_STAFF' } as any,
          'BUYER',
          {
            contextType: VendorConversationContextType.GENERAL,
            profileId: 'prof-1',
          } as any,
        ),
      ).rejects.toThrow(ForbiddenException);

      const listRes = await service.listConversations(
        { id: 'u1', organizationId: 'org-1', role: 'ORG_STAFF' } as any,
        'BUYER',
        { page: 1, limit: 20 } as any,
      );
      expect(listRes).toEqual({ items: [], total: 0, page: 1, limit: 20 });
      expect(prisma.vendorConversation.findMany).not.toHaveBeenCalled();
    });
  });

  describe('MEDIUM-3: BuyerAccessService resolves live DB branches instead of stale JWT branchIds', () => {
    it('ignores stale JWT user.branchIds and uses DB OrgStaff.branches + retailBranchId', async () => {
      const prisma: any = {
        vendorEmployee: { findFirst: jest.fn().mockResolvedValue(null) },
        organization: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'org-1',
            name: 'Buyer Org',
            category: 'RETAIL',
            status: 'VERIFIED',
            deletedAt: null,
          }),
        },
        orgStaff: {
          findFirst: jest.fn().mockResolvedValue({
            id: 'staff-1',
            role: 'ORG_STAFF',
            permissions: [BUYER_PERMISSIONS.MARKETPLACE_VIEW],
            retailBranchId: null,
            branches: [], // DB assignment was revoked!
          }),
        },
        businessProfileCompletion: {
          findUnique: jest.fn().mockResolvedValue({
            overallStatus: 'VERIFIED',
            isCompleted: true,
          }),
        },
      };
      const service = new BuyerAccessService(prisma);

      await expect(
        service.resolveBuyerContext(
          {
            id: 'u1',
            organizationId: 'org-1',
            role: 'ORG_STAFF',
            branchIds: ['stale-branch-1'],
          },
          { requestedBranchId: 'stale-branch-1' },
        ),
      ).rejects.toThrow(ForbiddenException);
    });
  });
});
