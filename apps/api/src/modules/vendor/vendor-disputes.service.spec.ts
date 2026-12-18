import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import {
  VendorDisputeWorkflowStatus,
  VendorInvoiceDisputeCategory,
  VendorInvoiceStatus,
  VendorOfflinePaymentMethod,
  VendorOrderPaymentStatus,
  VendorPaymentDisputeCategory,
} from '@prisma/client';
import { VendorAccessService } from './services/vendor-access.service';
import { VendorInvoicesService } from './services/vendor-invoices.service';
import { VendorPaymentsService } from './services/vendor-payments.service';

describe('Vendor Payment & Invoice Dispute Management', () => {
  const vendorOrgId = 'org-vendor-1';
  const otherVendorAccountId = 'va-other';
  const vendorAccountId = 'va-1';
  const buyerOrgId = 'org-buyer-1';
  const otherBuyerOrgId = 'org-buyer-2';
  const profileId = 'prof-1';
  const orderId = 'ord-1';
  const paymentId = 'pay-1';
  const invoiceId = 'inv-1';

  const vendorUser = {
    id: 'user-vendor',
    email: 'vendor@test.local',
    role: 'ORG_STAFF',
    organizationId: vendorOrgId,
    orgRole: 'ADMIN',
    permissions: ['*'],
  } as any;

  const buyerUser = {
    id: 'user-buyer',
    email: 'buyer@test.local',
    role: 'ORG_STAFF',
    organizationId: buyerOrgId,
    orgRole: 'ADMIN',
    permissions: ['*'],
  } as any;

  function makeNotificationsMock() {
    return {
      notifyOrganizationAdmins: jest.fn().mockResolvedValue(undefined),
    } as any;
  }

  describe('Payment Disputes', () => {
    function makePaymentPrisma() {
      const p: any = {
        $transaction: jest.fn(async (cb: any) => cb(p)),
        $queryRaw: jest.fn().mockResolvedValue([]),
        user: {
          findMany: jest.fn().mockResolvedValue([
            { id: vendorUser.id, firstName: 'Sam', lastName: 'Vendor' },
            { id: buyerUser.id, firstName: 'Pat', lastName: 'Buyer' },
          ]),
        },
        vendorOrderPayment: {
          findUnique: jest.fn(),
          update: jest.fn(),
        },
        vendorPaymentDispute: {
          findFirst: jest.fn().mockResolvedValue(null),
          create: jest.fn(),
          update: jest.fn(),
        },
        vendorPaymentDisputeHistory: {
          create: jest.fn().mockResolvedValue({ id: 'pdh-1' }),
        },
        vendorOrderPaymentStatusHistory: {
          create: jest.fn().mockResolvedValue({ id: 'psh-1' }),
        },
        vendorBusinessProfile: {
          findUnique: jest.fn().mockResolvedValue({
            id: profileId,
            deletedAt: null,
            vendorAccount: { id: vendorAccountId, organizationId: vendorOrgId },
            categories: [],
            locations: [],
          }),
        },
        auditLog: { create: jest.fn().mockResolvedValue({ id: 'al-1' }) },
      };
      return p;
    }

    it('creates a payment dispute on PENDING_VERIFICATION payment, notifies buyer, and preserves amountMinor', async () => {
      const prisma = makePaymentPrisma();
      const notifications = makeNotificationsMock();
      const service = new VendorPaymentsService(
        prisma,
        { uploadVendorPaymentProof: jest.fn(), getSignedDownloadUrl: jest.fn() } as any,
        new VendorAccessService(prisma),
        notifications,
      );

      prisma.vendorOrderPayment.findUnique.mockResolvedValue({
        id: paymentId,
        orderId,
        buyerOrganizationId: buyerOrgId,
        vendorAccountId,
        amountMinor: 5000,
        currency: 'AUD',
        status: VendorOrderPaymentStatus.PENDING_VERIFICATION,
        order: { id: orderId, orderNumber: 'VO-101', profileId, locationId: null },
      });
      prisma.vendorOrderPayment.update.mockResolvedValue({
        id: paymentId,
        orderId,
        buyerOrganizationId: buyerOrgId,
        vendorAccountId,
        amountMinor: 5000,
        currency: 'AUD',
        status: VendorOrderPaymentStatus.DISPUTED,
      });
      prisma.vendorPaymentDispute.create.mockResolvedValue({
        id: 'disp-pay-1',
        paymentId,
        category: VendorPaymentDisputeCategory.TRANSACTION_REFERENCE_MISMATCH,
        reason: 'Reference not found',
        status: VendorDisputeWorkflowStatus.OPEN,
      });

      const res = await service.disputePayment(vendorUser, vendorAccountId, paymentId, {
        category: VendorPaymentDisputeCategory.TRANSACTION_REFERENCE_MISMATCH,
        reason: 'Reference not found',
        description: 'Checked ANZ statement',
      });

      expect(res.status).toBe(VendorOrderPaymentStatus.DISPUTED);
      expect(res.amountMinor).toBe(5000);
      expect(res.activeDispute?.status).toBe(VendorDisputeWorkflowStatus.OPEN);
      expect(notifications.notifyOrganizationAdmins).toHaveBeenCalledWith(
        expect.objectContaining({
          organizationId: buyerOrgId,
          idempotencyPrefix: `vendor-pay-disp:${paymentId}`,
        }),
      );
    });

    it('rejects disputing CONFIRMED payments, duplicate disputes, and cross-vendor access', async () => {
      const prisma = makePaymentPrisma();
      const service = new VendorPaymentsService(
        prisma,
        { getSignedDownloadUrl: jest.fn() } as any,
        new VendorAccessService(prisma),
        makeNotificationsMock(),
      );

      prisma.vendorOrderPayment.findUnique.mockResolvedValue({
        id: paymentId,
        orderId,
        buyerOrganizationId: buyerOrgId,
        vendorAccountId,
        amountMinor: 5000,
        status: VendorOrderPaymentStatus.CONFIRMED,
        order: { id: orderId, orderNumber: 'VO-101', profileId, locationId: null },
      });
      await expect(
        service.disputePayment(vendorUser, vendorAccountId, paymentId, {
          reason: 'Cannot dispute confirmed',
        }),
      ).rejects.toThrow(BadRequestException);

      // Cross-vendor denial
      await expect(
        service.disputePayment(vendorUser, otherVendorAccountId, paymentId, {
          reason: 'Wrong vendor',
        }),
      ).rejects.toThrow(NotFoundException);

      // Duplicate active dispute prevention
      prisma.vendorOrderPayment.findUnique.mockResolvedValue({
        id: paymentId,
        orderId,
        buyerOrganizationId: buyerOrgId,
        vendorAccountId,
        amountMinor: 5000,
        status: VendorOrderPaymentStatus.PENDING_VERIFICATION,
        order: { id: orderId, orderNumber: 'VO-101', profileId, locationId: null },
      });
      prisma.vendorPaymentDispute.findFirst.mockResolvedValue({ id: 'existing-active' });
      await expect(
        service.disputePayment(vendorUser, vendorAccountId, paymentId, {
          reason: 'Duplicate attempt',
        }),
      ).rejects.toThrow(ConflictException);
    });

    it('supports UNDER_REVIEW -> buyer RESPONDED -> RESOLVED lifecycle with audit history', async () => {
      const prisma = makePaymentPrisma();
      const notifications = makeNotificationsMock();
      const service = new VendorPaymentsService(
        prisma,
        { getSignedDownloadUrl: jest.fn() } as any,
        new VendorAccessService(prisma),
        notifications,
      );

      prisma.vendorOrderPayment.findUnique.mockResolvedValue({
        id: paymentId,
        orderId,
        buyerOrganizationId: buyerOrgId,
        vendorAccountId,
        order: { id: orderId, orderNumber: 'VO-101', profileId, locationId: null },
        vendorAccount: { organizationId: vendorOrgId },
      });

      // 1. OPEN -> UNDER_REVIEW
      prisma.vendorPaymentDispute.findFirst.mockResolvedValue({
        id: 'disp-1',
        paymentId,
        status: VendorDisputeWorkflowStatus.OPEN,
      });
      prisma.vendorPaymentDispute.update.mockResolvedValue({
        id: 'disp-1',
        paymentId,
        status: VendorDisputeWorkflowStatus.UNDER_REVIEW,
        raisedByUserId: vendorUser.id,
        history: [{ id: 'h1', newStatus: VendorDisputeWorkflowStatus.UNDER_REVIEW, actorUserId: vendorUser.id }],
      });
      const underReview = await service.markPaymentDisputeUnderReview(
        vendorUser,
        vendorAccountId,
        paymentId,
        {},
      );
      expect(underReview.status).toBe(VendorDisputeWorkflowStatus.UNDER_REVIEW);

      // 2. UNDER_REVIEW -> buyer RESPONDED
      prisma.vendorPaymentDispute.findFirst.mockResolvedValue({
        id: 'disp-1',
        paymentId,
        status: VendorDisputeWorkflowStatus.UNDER_REVIEW,
      });
      prisma.vendorPaymentDispute.update.mockResolvedValue({
        id: 'disp-1',
        paymentId,
        status: VendorDisputeWorkflowStatus.RESPONDED,
        buyerResponse: 'Attached corrected EFT receipt #991',
        respondedByUserId: buyerUser.id,
        respondedAt: new Date('2026-12-18T10:00:00Z'),
        raisedByUserId: vendorUser.id,
        history: [],
      });
      const responded = await service.respondToPaymentDispute(buyerUser, paymentId, {
        response: 'Attached corrected EFT receipt #991',
      });
      expect(responded.status).toBe(VendorDisputeWorkflowStatus.RESPONDED);
      expect(responded.buyerResponse).toBe('Attached corrected EFT receipt #991');

      // 3. RESPONDED -> vendor RESOLVED
      prisma.vendorPaymentDispute.findFirst.mockResolvedValue({
        id: 'disp-1',
        paymentId,
        status: VendorDisputeWorkflowStatus.RESPONDED,
      });
      prisma.vendorPaymentDispute.update.mockResolvedValue({
        id: 'disp-1',
        paymentId,
        status: VendorDisputeWorkflowStatus.RESOLVED,
        resolutionReason: 'Verified with buyer EFT #991',
        resolvedByUserId: vendorUser.id,
        raisedByUserId: vendorUser.id,
        history: [],
      });
      const resolved = await service.resolvePaymentDispute(
        vendorUser,
        vendorAccountId,
        paymentId,
        { resolution: 'RESOLVED', reason: 'Verified with buyer EFT #991' },
      );
      expect(resolved.status).toBe(VendorDisputeWorkflowStatus.RESOLVED);
      expect(resolved.resolutionReason).toBe('Verified with buyer EFT #991');
    });
  });

  describe('Invoice Disputes', () => {
    function makeInvoicePrisma() {
      const p: any = {
        $transaction: jest.fn(async (cb: any) => cb(p)),
        $queryRaw: jest.fn().mockResolvedValue([]),
        user: {
          findMany: jest.fn().mockResolvedValue([
            { id: vendorUser.id, firstName: 'Sam', lastName: 'Vendor' },
            { id: buyerUser.id, firstName: 'Pat', lastName: 'Buyer' },
          ]),
        },
        vendorAccount: {
          findUnique: jest.fn().mockResolvedValue({
            id: vendorAccountId,
            status: 'APPROVED',
          }),
        },
        vendorInvoice: {
          findUnique: jest.fn(),
        },
        vendorInvoiceDispute: {
          findFirst: jest.fn().mockResolvedValue(null),
          create: jest.fn(),
          update: jest.fn(),
        },
        vendorInvoiceDisputeHistory: {
          create: jest.fn().mockResolvedValue({ id: 'idh-1' }),
        },
        vendorBusinessProfile: {
          findUnique: jest.fn().mockResolvedValue({
            id: profileId,
            deletedAt: null,
            vendorAccount: { id: vendorAccountId, organizationId: vendorOrgId },
            categories: [],
            locations: [],
          }),
        },
        auditLog: { create: jest.fn().mockResolvedValue({ id: 'al-2' }) },
      };
      return p;
    }

    it('allows buyer to raise dispute on SUBMITTED/PARTIALLY_PAID/PAID invoices without altering invoice totals', async () => {
      const prisma = makeInvoicePrisma();
      const notifications = makeNotificationsMock();
      const service = new VendorInvoicesService(
        prisma,
        new VendorAccessService(prisma),
        notifications,
      );

      prisma.vendorInvoice.findUnique.mockResolvedValue({
        id: invoiceId,
        invoiceNumber: 'INV-2026-100',
        orderId,
        buyerOrganizationId: buyerOrgId,
        vendorAccountId,
        status: VendorInvoiceStatus.PARTIALLY_PAID,
        totalMinor: 10000,
        vendorAccount: { organizationId: vendorOrgId },
      });
      prisma.vendorInvoiceDispute.create.mockResolvedValue({
        id: 'inv-disp-1',
        invoiceId,
        category: VendorInvoiceDisputeCategory.INCORRECT_QUANTITY,
        reason: 'Delivered 8 boxes instead of 10',
        disputedAmountMinor: 2000,
        status: VendorDisputeWorkflowStatus.OPEN,
        raisedByUserId: buyerUser.id,
        history: [],
      });

      const created = await service.raiseBuyerInvoiceDispute(buyerUser, invoiceId, {
        category: VendorInvoiceDisputeCategory.INCORRECT_QUANTITY,
        reason: 'Delivered 8 boxes instead of 10',
        disputedAmountMinor: 2000,
      });

      expect(created.status).toBe(VendorDisputeWorkflowStatus.OPEN);
      expect(created.disputedAmountMinor).toBe(2000);
      expect(notifications.notifyOrganizationAdmins).toHaveBeenCalledWith(
        expect.objectContaining({
          organizationId: vendorOrgId,
          idempotencyPrefix: 'vendor-inv-disp:inv-disp-1',
        }),
      );
    });

    it('blocks DRAFT and CANCELLED invoice disputes, duplicate disputes, and non-buyer initiation', async () => {
      const prisma = makeInvoicePrisma();
      const service = new VendorInvoicesService(
        prisma,
        new VendorAccessService(prisma),
        makeNotificationsMock(),
      );

      // DRAFT rejected
      prisma.vendorInvoice.findUnique.mockResolvedValue({
        id: invoiceId,
        invoiceNumber: 'INV-DRAFT',
        buyerOrganizationId: buyerOrgId,
        status: VendorInvoiceStatus.DRAFT,
        totalMinor: 10000,
        vendorAccount: { organizationId: vendorOrgId },
      });
      await expect(
        service.raiseBuyerInvoiceDispute(buyerUser, invoiceId, {
          category: VendorInvoiceDisputeCategory.OTHER,
          reason: 'Draft dispute',
        }),
      ).rejects.toThrow(BadRequestException);

      // CANCELLED rejected
      prisma.vendorInvoice.findUnique.mockResolvedValue({
        id: invoiceId,
        invoiceNumber: 'INV-CAN',
        buyerOrganizationId: buyerOrgId,
        status: VendorInvoiceStatus.CANCELLED,
        totalMinor: 10000,
        vendorAccount: { organizationId: vendorOrgId },
      });
      await expect(
        service.raiseBuyerInvoiceDispute(buyerUser, invoiceId, {
          category: VendorInvoiceDisputeCategory.OTHER,
          reason: 'Cancelled dispute',
        }),
      ).rejects.toThrow(BadRequestException);

      // Vendor or another buyer cannot raise dispute
      prisma.vendorInvoice.findUnique.mockResolvedValue({
        id: invoiceId,
        invoiceNumber: 'INV-SUB',
        buyerOrganizationId: buyerOrgId,
        status: VendorInvoiceStatus.SUBMITTED,
        totalMinor: 10000,
        vendorAccount: { organizationId: vendorOrgId },
      });
      await expect(
        service.raiseBuyerInvoiceDispute(vendorUser, invoiceId, {
          category: VendorInvoiceDisputeCategory.OTHER,
          reason: 'Vendor impersonation',
        }),
      ).rejects.toThrow(ForbiddenException);
      await expect(
        service.raiseBuyerInvoiceDispute(
          { ...buyerUser, organizationId: otherBuyerOrgId },
          invoiceId,
          { category: VendorInvoiceDisputeCategory.OTHER, reason: 'Other buyer' },
        ),
      ).rejects.toThrow(ForbiddenException);

      // Duplicate active dispute rejected
      prisma.vendorInvoiceDispute.findFirst.mockResolvedValue({ id: 'active-inv-disp' });
      await expect(
        service.raiseBuyerInvoiceDispute(buyerUser, invoiceId, {
          category: VendorInvoiceDisputeCategory.OTHER,
          reason: 'Duplicate invoice dispute',
        }),
      ).rejects.toThrow(ConflictException);
    });

    it('supports vendor response and resolution on invoice disputes', async () => {
      const prisma = makeInvoicePrisma();
      const notifications = makeNotificationsMock();
      const service = new VendorInvoicesService(
        prisma,
        new VendorAccessService(prisma),
        notifications,
      );

      prisma.vendorInvoice.findUnique.mockResolvedValue({
        id: invoiceId,
        invoiceNumber: 'INV-2026-100',
        orderId,
        buyerOrganizationId: buyerOrgId,
        vendorAccountId,
        status: VendorInvoiceStatus.SUBMITTED,
        totalMinor: 10000,
        vendorAccount: { organizationId: vendorOrgId },
        order: { profileId, locationId: null },
      });

      prisma.vendorInvoiceDispute.findFirst.mockResolvedValue({
        id: 'inv-disp-1',
        invoiceId,
        status: VendorDisputeWorkflowStatus.OPEN,
      });
      prisma.vendorInvoiceDispute.update.mockResolvedValue({
        id: 'inv-disp-1',
        invoiceId,
        status: VendorDisputeWorkflowStatus.RESPONDED,
        vendorResponse: 'Remaining 2 boxes dispatched on docket #55',
        respondedByUserId: vendorUser.id,
        respondedAt: new Date('2026-12-18T11:00:00Z'),
        raisedByUserId: buyerUser.id,
        history: [],
      });

      const responded = await service.respondToInvoiceDispute(vendorUser, invoiceId, {
        response: 'Remaining 2 boxes dispatched on docket #55',
      });
      expect(responded.status).toBe(VendorDisputeWorkflowStatus.RESPONDED);
      expect(responded.vendorResponse).toBe('Remaining 2 boxes dispatched on docket #55');

      prisma.vendorInvoiceDispute.findFirst.mockResolvedValue({
        id: 'inv-disp-1',
        invoiceId,
        status: VendorDisputeWorkflowStatus.RESPONDED,
      });
      prisma.vendorInvoiceDispute.update.mockResolvedValue({
        id: 'inv-disp-1',
        invoiceId,
        status: VendorDisputeWorkflowStatus.RESOLVED,
        resolutionReason: 'Buyer confirmed receipt of remaining boxes',
        resolvedByUserId: buyerUser.id,
        raisedByUserId: buyerUser.id,
        history: [],
      });

      const resolved = await service.resolveInvoiceDispute(
        buyerUser,
        'BUYER',
        invoiceId,
        {
          resolution: 'RESOLVED',
          reason: 'Buyer confirmed receipt of remaining boxes',
        },
      );
      expect(resolved.status).toBe(VendorDisputeWorkflowStatus.RESOLVED);
    });
  });
});
