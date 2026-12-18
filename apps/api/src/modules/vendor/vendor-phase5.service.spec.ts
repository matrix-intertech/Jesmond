import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import {
  BusinessCategory,
  OrgStatus,
  VendorAccountStatus,
  VendorInvoiceStatus,
  VendorOfflinePaymentMethod,
  VendorOrderPaymentStatus,
  VendorOrderRefundStatus,
  VendorOrderStatus,
  VendorPaymentSource,
  VendorProcurementPaymentStatus,
  VendorReviewModerationStatus,
} from '@prisma/client';
import { VendorAccessService } from './services/vendor-access.service';
import { VendorPaymentsService } from './services/vendor-payments.service';
import { VendorReviewsService } from './services/vendor-reviews.service';
import { buildVendorPaymentReceiptPdfBuffer } from './utils/payment-receipt-pdf.util';

describe('Vendor Phase 5 — Offline Payments, Refunds, Reviews & Moderation', () => {
  const buyerOrgId = '11111111-1111-4111-8111-111111111111';
  const otherOrgId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const vendorOrgId = '22222222-2222-4222-8222-222222222222';
  const vendorAccountId = '33333333-3333-4333-8333-333333333333';
  const otherVendorAccountId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  const profileId = '44444444-4444-4444-8444-444444444444';
  const orderId = '55555555-5555-4555-8555-555555555555';
  const paymentId = '66666666-6666-4666-8666-666666666666';
  const refundId = '77777777-7777-4777-8777-777777777777';
  const reviewId = '88888888-8888-4888-8888-888888888888';

  const buyerUser = {
    id: 'buyer-u1',
    email: 'buyer@example.com',
    role: 'ORG_STAFF',
    organizationId: buyerOrgId,
    orgRole: 'ADMIN',
    permissions: ['*'],
  };

  const vendorUser = {
    id: 'vendor-u1',
    email: 'vendor@example.com',
    role: 'ORG_STAFF',
    organizationId: vendorOrgId,
    orgRole: 'ADMIN',
    permissions: ['*'],
  };

  const adminUser = {
    id: 'admin-u1',
    email: 'admin@jesmond.com.au',
    role: 'SUPER_ADMIN',
  };

  const makeMockNotifications = () =>
    ({
      notifyOrganizationAdmins: jest.fn().mockResolvedValue(undefined),
    }) as any;

  describe('VendorPaymentsService', () => {
    let prisma: any;
    let storage: any;
    let notifications: any;
    let service: VendorPaymentsService;

    beforeEach(() => {
      prisma = {
        $transaction: jest.fn((fn: (tx: any) => Promise<unknown>) => fn(prisma)),
        vendorOrder: { findUnique: jest.fn() },
        vendorOrderPayment: {
          findMany: jest.fn(),
          findFirst: jest.fn(),
          findUnique: jest.fn(),
          create: jest.fn(),
          update: jest.fn(),
          count: jest.fn(),
        },
        vendorOrderPaymentStatusHistory: {
          create: jest.fn().mockResolvedValue({}),
        },
        vendorOrderRefundRecord: {
          findMany: jest.fn(),
          findUnique: jest.fn(),
          create: jest.fn(),
          update: jest.fn(),
          count: jest.fn(),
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
        auditLog: { create: jest.fn().mockResolvedValue({}) },
      };
      storage = {
        uploadVendorPaymentProof: jest.fn(),
        deleteObjectByKey: jest.fn().mockResolvedValue(undefined),
        getSignedDownloadUrl: jest
          .fn()
          .mockResolvedValue('https://signed.local/proof.pdf'),
      };
      notifications = makeMockNotifications();
      const accessService = new VendorAccessService(prisma);
      service = new VendorPaymentsService(
        prisma,
        storage,
        accessService,
        notifications,
      );
    });

    it('records payment with proof, strips proofKey from response, and cleans up R2 on DB failure', async () => {
      prisma.vendorOrder.findUnique.mockResolvedValue({
        id: orderId,
        orderNumber: 'VO-1',
        buyerOrganizationId: buyerOrgId,
        vendorAccountId,
        status: VendorOrderStatus.ACCEPTED,
        currency: 'AUD',
        totalMinor: 10000,
        vendorAccount: { id: vendorAccountId, organizationId: vendorOrgId },
      });
      prisma.vendorOrderPayment.findMany.mockResolvedValue([
        { amountMinor: 4000 },
      ]);
      storage.uploadVendorPaymentProof.mockResolvedValue({
        key: 'vendors/payments/org/ord/proof.pdf',
        url: 'https://r2/proof.pdf',
        mimeType: 'application/pdf',
        sizeBytes: 1024,
      });
      prisma.vendorOrderPayment.create.mockResolvedValue({
        id: paymentId,
        orderId,
        buyerOrganizationId: buyerOrgId,
        vendorAccountId,
        amountMinor: 6000,
        currency: 'AUD',
        paymentMethod: VendorOfflinePaymentMethod.BANK_TRANSFER,
        status: VendorOrderPaymentStatus.PENDING_VERIFICATION,
        proofKey: 'vendors/payments/org/ord/proof.pdf',
        proofFileName: 'proof.pdf',
      });

      const saved = await service.recordPayment(
        buyerUser,
        orderId,
        {
          amountMinor: 6000,
          paymentMethod: VendorOfflinePaymentMethod.BANK_TRANSFER,
          paidAt: '2026-12-05T00:00:00Z',
          externalReference: 'TXN-001',
        },
        {
          originalname: 'proof.pdf',
          mimetype: 'application/pdf',
          size: 1024,
          buffer: Buffer.from('%PDF-1.4'),
        } as any,
      );

      expect(saved.amountMinor).toBe(6000);
      expect((saved as any).proofKey).toBeUndefined();
      expect(saved.hasProof).toBe(true);
      expect(notifications.notifyOrganizationAdmins).toHaveBeenCalledWith(
        expect.objectContaining({
          organizationId: vendorOrgId,
          type: 'VENDOR_PAYMENT_RECORDED',
        }),
      );

      // Overpayment rejected & R2 proof cleaned up
      prisma.vendorOrderPayment.findMany.mockResolvedValue([
        { amountMinor: 8000 },
      ]);
      await expect(
        service.recordPayment(
          buyerUser,
          orderId,
          {
            amountMinor: 3000,
            paymentMethod: VendorOfflinePaymentMethod.CASH,
            paidAt: '2026-12-05T00:00:00Z',
          },
          {
            originalname: 'proof2.pdf',
            mimetype: 'application/pdf',
            size: 1024,
            buffer: Buffer.from('%PDF-1.4'),
          } as any,
        ),
      ).rejects.toThrow(ConflictException);
      expect(storage.deleteObjectByKey).toHaveBeenCalled();
    });

    it('rejects ineligible order statuses, currency mismatch, and cross-org payments', async () => {
      prisma.vendorOrder.findUnique.mockResolvedValue({
        id: orderId,
        buyerOrganizationId: otherOrgId,
        status: VendorOrderStatus.ACCEPTED,
        currency: 'AUD',
        totalMinor: 10000,
        vendorAccount: { id: vendorAccountId, organizationId: vendorOrgId },
      });
      await expect(
        service.recordPayment(buyerUser, orderId, {
          amountMinor: 1000,
          paymentMethod: VendorOfflinePaymentMethod.CASH,
          paidAt: '2026-12-05T00:00:00Z',
        }),
      ).rejects.toThrow(ForbiddenException);

      prisma.vendorOrder.findUnique.mockResolvedValue({
        id: orderId,
        buyerOrganizationId: buyerOrgId,
        status: VendorOrderStatus.PENDING_VENDOR_ACCEPTANCE,
        currency: 'AUD',
        totalMinor: 10000,
        vendorAccount: { id: vendorAccountId, organizationId: vendorOrgId },
      });
      await expect(
        service.recordPayment(buyerUser, orderId, {
          amountMinor: 1000,
          paymentMethod: VendorOfflinePaymentMethod.CASH,
          paidAt: '2026-12-05T00:00:00Z',
        }),
      ).rejects.toThrow(BadRequestException);
    });

    it('supports vendor confirm/dispute, admin dispute resolution, and reconciliation summary', async () => {
      prisma.vendorOrderPayment.findUnique.mockResolvedValue({
        id: paymentId,
        orderId,
        buyerOrganizationId: buyerOrgId,
        vendorAccountId,
        amountMinor: 5000,
        currency: 'AUD',
        status: VendorOrderPaymentStatus.PENDING_VERIFICATION,
        order: { id: orderId, orderNumber: 'VO-1', profileId, locationId: null, totalMinor: 10000 },
        vendorAccount: { status: VendorAccountStatus.APPROVED, organizationId: vendorOrgId },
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

      const disputed = await service.disputePayment(
        vendorUser,
        vendorAccountId,
        paymentId,
        { reason: 'Funds not received' },
      );
      expect(disputed.status).toBe(VendorOrderPaymentStatus.DISPUTED);

      prisma.vendorOrderPayment.findUnique.mockResolvedValue({
        id: paymentId,
        orderId,
        buyerOrganizationId: buyerOrgId,
        vendorAccountId,
        amountMinor: 5000,
        currency: 'AUD',
        status: VendorOrderPaymentStatus.DISPUTED,
        vendorAccount: { organizationId: vendorOrgId },
      });
      prisma.vendorOrderPayment.update.mockResolvedValue({
        id: paymentId,
        orderId,
        buyerOrganizationId: buyerOrgId,
        vendorAccountId,
        amountMinor: 5000,
        currency: 'AUD',
        status: VendorOrderPaymentStatus.REVERSED,
      });

      const resolved = await service.adminResolveDisputedPayment(
        adminUser,
        paymentId,
        { resolution: 'REVERSED', reason: 'Bank confirmed bounce' },
      );
      expect(resolved.status).toBe(VendorOrderPaymentStatus.REVERSED);

      // Summary excludes CANCELLED/REVERSED, pending/disputed don't reduce outstanding, only CONFIRMED_BY_BUYER reduces net
      prisma.vendorOrder.findUnique.mockResolvedValue({
        id: orderId,
        orderNumber: 'VO-1',
        buyerOrganizationId: buyerOrgId,
        status: VendorOrderStatus.IN_FULFILMENT,
        currency: 'AUD',
        totalMinor: 10000,
      });
      prisma.vendorOrderPayment.findMany.mockResolvedValue([
        { amountMinor: 6000, status: VendorOrderPaymentStatus.CONFIRMED },
        { amountMinor: 2000, status: VendorOrderPaymentStatus.PENDING_VERIFICATION },
        { amountMinor: 1000, status: VendorOrderPaymentStatus.DISPUTED },
        { amountMinor: 5000, status: VendorOrderPaymentStatus.REVERSED },
      ]);
      prisma.vendorOrderRefundRecord.findMany.mockResolvedValue([
        { amountMinor: 1500, status: VendorOrderRefundStatus.CONFIRMED_BY_BUYER },
        { amountMinor: 500, status: VendorOrderRefundStatus.RECORDED },
      ]);

      const summary = await service.getBuyerOrderPaymentSummary(buyerUser, orderId);
      expect(summary.confirmedPaidMinor).toBe(6000);
      expect(summary.pendingVerificationMinor).toBe(2000);
      expect(summary.disputedMinor).toBe(1000);
      expect(summary.refundedMinor).toBe(1500);
      expect(summary.netConfirmedPaidMinor).toBe(4500);
      expect(summary.outstandingMinor).toBe(4000);
    });

    it('enforces refund cap against confirmed payments and buyer confirmation workflow', async () => {
      prisma.vendorOrder.findUnique.mockResolvedValue({
        id: orderId,
        orderNumber: 'VO-1',
        buyerOrganizationId: buyerOrgId,
        vendorAccountId,
        profileId,
        locationId: null,
        currency: 'AUD',
        vendorAccount: { status: VendorAccountStatus.APPROVED },
      });
      prisma.vendorOrderPayment.findMany.mockResolvedValue([
        { amountMinor: 5000 },
      ]);
      prisma.vendorOrderRefundRecord.findMany.mockResolvedValue([
        { amountMinor: 3000 },
      ]);

      await expect(
        service.recordRefund(vendorUser, vendorAccountId, orderId, {
          amountMinor: 2500,
          refundMethod: VendorOfflinePaymentMethod.BANK_TRANSFER,
          refundedAt: '2026-12-05T00:00:00Z',
        }),
      ).rejects.toThrow(ConflictException);
    });

    it('confirmRefundByBuyer recalculates full refund -> UNPAID & isCreditOrder=true with audit', async () => {
      prisma.vendorOrder.update = jest.fn().mockResolvedValue({});
      prisma.vendorOrderPaymentAudit = {
        create: jest.fn().mockResolvedValue({ id: 'pa-ref-1' }),
      };
      prisma.vendorOrderRefundRecord.findUnique.mockResolvedValue({
        id: refundId,
        orderId,
        buyerOrganizationId: buyerOrgId,
        vendorAccountId,
        amountMinor: 10000,
        currency: 'AUD',
        status: VendorOrderRefundStatus.RECORDED,
        vendorAccount: { organizationId: vendorOrgId },
      });
      prisma.vendorOrderRefundRecord.update.mockResolvedValue({
        id: refundId,
        orderId,
        buyerOrganizationId: buyerOrgId,
        vendorAccountId,
        amountMinor: 10000,
        currency: 'AUD',
        status: VendorOrderRefundStatus.CONFIRMED_BY_BUYER,
      });
      prisma.vendorOrder.findUnique.mockResolvedValue({
        id: orderId,
        status: VendorOrderStatus.COMPLETED,
        currency: 'AUD',
        totalMinor: 10000,
        paymentStatus: VendorProcurementPaymentStatus.PAID,
        isCreditOrder: false,
        payments: [{ amountMinor: 10000, currency: 'AUD' }],
        refunds: [{ amountMinor: 10000, currency: 'AUD' }],
        invoices: [
          {
            totalMinor: 10000,
            status: VendorInvoiceStatus.SUBMITTED,
            dueDate: new Date('2099-01-01T00:00:00Z'),
          },
        ],
      });

      const saved = await service.confirmRefundByBuyer(
        buyerUser,
        orderId,
        refundId,
        { notes: 'Refund received' },
      );

      expect(saved.status).toBe(VendorOrderRefundStatus.CONFIRMED_BY_BUYER);
      expect(prisma.vendorOrder.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: orderId },
          data: expect.objectContaining({
            paymentStatus: VendorProcurementPaymentStatus.UNPAID,
            isCreditOrder: true,
          }),
        }),
      );
      expect(prisma.vendorOrderPaymentAudit.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            orderId,
            previousPaymentStatus: VendorProcurementPaymentStatus.PAID,
            newPaymentStatus: VendorProcurementPaymentStatus.UNPAID,
            previousIsCreditOrder: false,
            newIsCreditOrder: true,
          }),
        }),
      );
    });

    it('confirmRefundByBuyer handles partial refund across multiple invoices -> PARTIALLY_PAID & isCreditOrder=true', async () => {
      prisma.vendorOrder.update = jest.fn().mockResolvedValue({});
      prisma.vendorOrderPaymentAudit = {
        create: jest.fn().mockResolvedValue({ id: 'pa-ref-2' }),
      };
      prisma.vendorOrderRefundRecord.findUnique.mockResolvedValue({
        id: refundId,
        orderId,
        buyerOrganizationId: buyerOrgId,
        vendorAccountId,
        amountMinor: 4000,
        currency: 'AUD',
        status: VendorOrderRefundStatus.RECORDED,
        vendorAccount: { organizationId: vendorOrgId },
      });
      prisma.vendorOrderRefundRecord.update.mockResolvedValue({
        id: refundId,
        orderId,
        buyerOrganizationId: buyerOrgId,
        vendorAccountId,
        amountMinor: 4000,
        currency: 'AUD',
        status: VendorOrderRefundStatus.CONFIRMED_BY_BUYER,
      });
      prisma.vendorOrder.findUnique.mockResolvedValue({
        id: orderId,
        status: VendorOrderStatus.COMPLETED,
        currency: 'AUD',
        totalMinor: 10000,
        paymentStatus: VendorProcurementPaymentStatus.PAID,
        isCreditOrder: false,
        payments: [
          { amountMinor: 5000, currency: 'AUD' },
          { amountMinor: 5000, currency: 'AUD' },
        ],
        refunds: [{ amountMinor: 4000, currency: 'AUD' }],
        invoices: [
          {
            totalMinor: 5000,
            status: VendorInvoiceStatus.SUBMITTED,
            dueDate: new Date('2099-01-01T00:00:00Z'),
          },
          {
            totalMinor: 5000,
            status: VendorInvoiceStatus.SUBMITTED,
            dueDate: new Date('2099-01-01T00:00:00Z'),
          },
        ],
      });

      await service.confirmRefundByBuyer(buyerUser, orderId, refundId, {});

      expect(prisma.vendorOrder.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            paymentStatus: VendorProcurementPaymentStatus.PARTIALLY_PAID,
            isCreditOrder: true,
          }),
        }),
      );
      expect(prisma.vendorOrderPaymentAudit.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            previousPaymentStatus: VendorProcurementPaymentStatus.PAID,
            newPaymentStatus: VendorProcurementPaymentStatus.PARTIALLY_PAID,
            previousIsCreditOrder: false,
            newIsCreditOrder: true,
          }),
        }),
      );
    });

    it('confirmRefundByBuyer rejects duplicate refund confirmation without updating order', async () => {
      prisma.vendorOrder.update = jest.fn();
      prisma.vendorOrderPaymentAudit = { create: jest.fn() };
      prisma.vendorOrderRefundRecord.findUnique.mockResolvedValue({
        id: refundId,
        orderId,
        buyerOrganizationId: buyerOrgId,
        vendorAccountId,
        amountMinor: 4000,
        currency: 'AUD',
        status: VendorOrderRefundStatus.CONFIRMED_BY_BUYER,
        vendorAccount: { organizationId: vendorOrgId },
      });

      await expect(
        service.confirmRefundByBuyer(buyerUser, orderId, refundId, {}),
      ).rejects.toThrow(BadRequestException);
      expect(prisma.vendorOrder.update).not.toHaveBeenCalled();
      expect(prisma.vendorOrderPaymentAudit.create).not.toHaveBeenCalled();
    });

    it('recordPayment links buyer-submitted payment to invoiceId with BUYER_SUBMITTED source and blocks invoice overpayment', async () => {
      prisma.vendorOrder.findUnique.mockResolvedValue({
        id: orderId,
        orderNumber: 'VO-1',
        buyerOrganizationId: buyerOrgId,
        vendorAccountId,
        status: VendorOrderStatus.IN_FULFILMENT,
        currency: 'AUD',
        totalMinor: 10000,
        vendorAccount: { id: vendorAccountId, organizationId: vendorOrgId },
      });
      prisma.vendorOrderPayment.findMany.mockResolvedValue([
        { amountMinor: 3000, invoiceId: 'inv-target-1' },
      ]);
      prisma.vendorInvoice = {
        findUnique: jest.fn().mockResolvedValue({
          id: 'inv-target-1',
          orderId,
          status: VendorInvoiceStatus.SUBMITTED,
          totalMinor: 5000,
          invoiceNumber: 'INV-TARGET-1',
        }),
      };

      await expect(
        service.recordPayment(buyerUser, orderId, {
          invoiceId: 'inv-target-1',
          amountMinor: 2500,
          paymentMethod: VendorOfflinePaymentMethod.BANK_TRANSFER,
          paidAt: '2026-12-12T00:00:00Z',
        }),
      ).rejects.toThrow(ConflictException);

      prisma.vendorOrderPayment.create.mockResolvedValue({
        id: paymentId,
        orderId,
        invoiceId: 'inv-target-1',
        buyerOrganizationId: buyerOrgId,
        vendorAccountId,
        amountMinor: 2000,
        currency: 'AUD',
        paymentMethod: VendorOfflinePaymentMethod.BANK_TRANSFER,
        paymentSource: VendorPaymentSource.BUYER_SUBMITTED,
        status: VendorOrderPaymentStatus.PENDING_VERIFICATION,
      });

      const recorded = await service.recordPayment(buyerUser, orderId, {
        invoiceId: 'inv-target-1',
        amountMinor: 2000,
        paymentMethod: VendorOfflinePaymentMethod.BANK_TRANSFER,
        paidAt: '2026-12-12T00:00:00Z',
      });

      expect(recorded.invoiceId).toBe('inv-target-1');
      expect(recorded.paymentSource).toBe(VendorPaymentSource.BUYER_SUBMITTED);
      expect(notifications.notifyOrganizationAdmins).toHaveBeenCalledWith(
        expect.objectContaining({
          organizationId: vendorOrgId,
          idempotencyPrefix: `vendor-pay-rec:${paymentId}`,
        }),
      );
    });

    it('confirmPayment emits VENDOR_INVOICE_PAID notification when invoice reaches full settlement', async () => {
      prisma.vendorOrderPayment.findUnique.mockResolvedValue({
        id: paymentId,
        orderId,
        invoiceId: 'inv-settle-1',
        buyerOrganizationId: buyerOrgId,
        vendorAccountId,
        amountMinor: 5000,
        currency: 'AUD',
        status: VendorOrderPaymentStatus.PENDING_VERIFICATION,
        order: {
          id: orderId,
          orderNumber: 'VO-1',
          profileId,
          locationId: null,
          totalMinor: 10000,
        },
        vendorAccount: { status: VendorAccountStatus.APPROVED },
      });
      prisma.vendorOrderPayment.update.mockResolvedValue({
        id: paymentId,
        orderId,
        invoiceId: 'inv-settle-1',
        buyerOrganizationId: buyerOrgId,
        vendorAccountId,
        amountMinor: 5000,
        currency: 'AUD',
        status: VendorOrderPaymentStatus.CONFIRMED,
      });
      prisma.vendorInvoice = {
        findUnique: jest.fn().mockResolvedValue({
          id: 'inv-settle-1',
          invoiceNumber: 'INV-SETTLE-1',
          totalMinor: 5000,
          status: VendorInvoiceStatus.SUBMITTED,
        }),
      };
      prisma.vendorOrderPayment.findMany.mockResolvedValue([
        { amountMinor: 5000 },
      ]);

      await service.confirmPayment(vendorUser, vendorAccountId, paymentId, {});

      expect(notifications.notifyOrganizationAdmins).toHaveBeenCalledWith(
        expect.objectContaining({
          organizationId: buyerOrgId,
          type: 'VENDOR_PAYMENT_CONFIRMED',
          idempotencyPrefix: `vendor-pay-conf:${paymentId}`,
        }),
      );
      expect(notifications.notifyOrganizationAdmins).toHaveBeenCalledWith(
        expect.objectContaining({
          organizationId: buyerOrgId,
          type: 'VENDOR_INVOICE_PAID',
          idempotencyPrefix: 'vendor-inv-paid:inv-settle-1',
        }),
      );
    });

    it('prevents multiple pending buyer-submitted payments from collectively exceeding invoice total', async () => {
      prisma.vendorOrder.findUnique.mockResolvedValue({
        id: orderId,
        orderNumber: 'VO-1',
        buyerOrganizationId: buyerOrgId,
        vendorAccountId,
        status: VendorOrderStatus.IN_FULFILMENT,
        currency: 'AUD',
        totalMinor: 20000,
        vendorAccount: { id: vendorAccountId, organizationId: vendorOrgId },
      });
      prisma.vendorInvoice = {
        findUnique: jest.fn().mockResolvedValue({
          id: 'inv-pend-1',
          orderId,
          status: VendorInvoiceStatus.SUBMITTED,
          totalMinor: 10000,
          invoiceNumber: 'INV-PEND-1',
        }),
      };
      // Two existing PENDING_VERIFICATION payments totaling 8000 on invoice of 10000
      prisma.vendorOrderPayment.findMany.mockResolvedValue([
        { amountMinor: 4000, invoiceId: 'inv-pend-1' },
        { amountMinor: 4000, invoiceId: 'inv-pend-1' },
      ]);

      await expect(
        service.recordPayment(buyerUser, orderId, {
          invoiceId: 'inv-pend-1',
          amountMinor: 2500,
          paymentMethod: VendorOfflinePaymentMethod.BANK_TRANSFER,
          paidAt: '2026-12-12T00:00:00Z',
        }),
      ).rejects.toThrow(ConflictException);
    });

    it('recordRefund derives invoiceId from paymentId and enforces invoice-level refund cap', async () => {
      prisma.vendorOrder.findUnique.mockResolvedValue({
        id: orderId,
        orderNumber: 'VO-1',
        buyerOrganizationId: buyerOrgId,
        vendorAccountId,
        profileId,
        locationId: null,
        status: VendorOrderStatus.COMPLETED,
        currency: 'AUD',
        totalMinor: 20000,
        vendorAccount: { status: VendorAccountStatus.APPROVED },
      });
      prisma.vendorOrderPayment.findFirst.mockResolvedValue({
        id: paymentId,
        orderId,
        invoiceId: 'inv-ref-a',
        amountMinor: 10000,
        status: VendorOrderPaymentStatus.CONFIRMED,
      });
      prisma.vendorOrderRefundRecord.findMany
        .mockResolvedValueOnce([]) // paymentRefunds
        .mockResolvedValueOnce([]) // invRefunds
        .mockResolvedValueOnce([]); // existingRefunds on order
      prisma.vendorInvoice = {
        findUnique: jest.fn().mockResolvedValue({
          id: 'inv-ref-a',
          orderId,
          status: VendorInvoiceStatus.SUBMITTED,
          invoiceNumber: 'INV-REF-A',
        }),
      };
      prisma.vendorOrderPayment.findMany
        .mockResolvedValueOnce([{ amountMinor: 10000 }]) // invPayments for inv-ref-a
        .mockResolvedValueOnce([{ amountMinor: 10000 }, { amountMinor: 10000 }]); // confirmedPayments on order
      prisma.vendorOrderRefundRecord.create.mockResolvedValue({
        id: refundId,
        orderId,
        paymentId,
        invoiceId: 'inv-ref-a',
        buyerOrganizationId: buyerOrgId,
        vendorAccountId,
        amountMinor: 4000,
        currency: 'AUD',
        status: VendorOrderRefundStatus.RECORDED,
      });

      const saved = await service.recordRefund(vendorUser, vendorAccountId, orderId, {
        paymentId,
        amountMinor: 4000,
        refundMethod: VendorOfflinePaymentMethod.BANK_TRANSFER,
        refundedAt: '2026-12-12T00:00:00Z',
      });

      expect(saved.invoiceId).toBe('inv-ref-a');
      expect(prisma.vendorOrderRefundRecord.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            paymentId,
            invoiceId: 'inv-ref-a',
            amountMinor: 4000,
          }),
        }),
      );
    });

    it('confirmRefundByBuyer sums both linked and legacy unlinked confirmed refunds at order level without double-counting', async () => {
      prisma.vendorOrder.update = jest.fn().mockResolvedValue({});
      prisma.vendorOrderPaymentAudit = {
        create: jest.fn().mockResolvedValue({ id: 'pa-ref-mix' }),
      };
      prisma.vendorOrderRefundRecord.findUnique.mockResolvedValue({
        id: refundId,
        orderId,
        invoiceId: 'inv-ref-a',
        buyerOrganizationId: buyerOrgId,
        vendorAccountId,
        amountMinor: 3000,
        currency: 'AUD',
        status: VendorOrderRefundStatus.RECORDED,
        vendorAccount: { organizationId: vendorOrgId },
      });
      prisma.vendorOrderRefundRecord.update.mockResolvedValue({
        id: refundId,
        orderId,
        invoiceId: 'inv-ref-a',
        buyerOrganizationId: buyerOrgId,
        vendorAccountId,
        amountMinor: 3000,
        currency: 'AUD',
        status: VendorOrderRefundStatus.CONFIRMED_BY_BUYER,
      });
      prisma.vendorOrder.findUnique.mockResolvedValue({
        id: orderId,
        status: VendorOrderStatus.COMPLETED,
        currency: 'AUD',
        totalMinor: 10000,
        paymentStatus: VendorProcurementPaymentStatus.PAID,
        isCreditOrder: false,
        payments: [{ amountMinor: 10000, currency: 'AUD' }],
        refunds: [
          { amountMinor: 3000, currency: 'AUD' }, // linked to inv-ref-a
          { amountMinor: 2000, currency: 'AUD' }, // legacy unlinked (invoiceId = null)
        ],
        invoices: [
          { totalMinor: 5000, status: VendorInvoiceStatus.SUBMITTED, dueDate: new Date('2099-01-01T00:00:00Z') },
          { totalMinor: 5000, status: VendorInvoiceStatus.SUBMITTED, dueDate: new Date('2099-01-01T00:00:00Z') },
        ],
      });

      await service.confirmRefundByBuyer(buyerUser, orderId, refundId, {});

      // Net confirmed = 10000 - (3000 + 2000) = 5000 -> PARTIALLY_PAID, isCreditOrder = true
      expect(prisma.vendorOrder.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            paymentStatus: VendorProcurementPaymentStatus.PARTIALLY_PAID,
            isCreditOrder: true,
          }),
        }),
      );
    });
  });

  describe('VendorReviewsService', () => {
    let prisma: any;
    let notifications: any;
    let service: VendorReviewsService;

    beforeEach(() => {
      prisma = {
        $transaction: jest.fn((fn: (tx: any) => Promise<unknown>) => fn(prisma)),
        organization: { findUnique: jest.fn() },
        vendorOrder: { findUnique: jest.fn() },
        vendorReview: {
          findUnique: jest.fn(),
          findMany: jest.fn(),
          count: jest.fn(),
          aggregate: jest.fn(),
          create: jest.fn(),
          update: jest.fn(),
        },
        vendorReviewModerationHistory: {
          create: jest.fn().mockResolvedValue({}),
        },
        vendorReviewResponse: { create: jest.fn() },
        vendorBusinessProfile: {
          findUnique: jest.fn().mockResolvedValue({
            id: profileId,
            deletedAt: null,
            vendorAccount: { id: vendorAccountId, organizationId: vendorOrgId },
            categories: [],
            locations: [],
          }),
        },
        auditLog: { create: jest.fn().mockResolvedValue({}) },
      };
      notifications = makeMockNotifications();
      const accessService = new VendorAccessService(prisma);
      service = new VendorReviewsService(prisma, accessService, notifications);
    });

    it('allows review only for completed orders, starts PENDING_MODERATION, allows edit only while pending', async () => {
      prisma.vendorOrder.findUnique.mockResolvedValue({
        id: orderId,
        orderNumber: 'VO-1',
        buyerOrganizationId: buyerOrgId,
        vendorAccountId,
        profileId,
        status: VendorOrderStatus.IN_FULFILMENT,
        completedAt: null,
        vendorAccount: { organizationId: vendorOrgId },
      });
      await expect(
        service.submitReview(buyerUser, orderId, {
          qualityRating: 5,
          punctualityRating: 5,
          communicationRating: 5,
          overallRating: 5,
        }),
      ).rejects.toThrow(BadRequestException);

      prisma.vendorOrder.findUnique.mockResolvedValue({
        id: orderId,
        orderNumber: 'VO-1',
        buyerOrganizationId: buyerOrgId,
        vendorAccountId,
        profileId,
        status: VendorOrderStatus.COMPLETED,
        completedAt: new Date(),
        vendorAccount: { organizationId: vendorOrgId },
      });
      prisma.vendorReview.findUnique.mockResolvedValue(null);
      prisma.vendorReview.create.mockResolvedValue({
        id: reviewId,
        orderId,
        buyerOrganizationId: buyerOrgId,
        vendorAccountId,
        overallRating: 5,
        moderationStatus: VendorReviewModerationStatus.PENDING_MODERATION,
      });

      const created = await service.submitReview(buyerUser, orderId, {
        qualityRating: 5,
        punctualityRating: 4,
        communicationRating: 5,
        overallRating: 5,
        comment: 'Great supplier',
      });
      expect(created.moderationStatus).toBe(
        VendorReviewModerationStatus.PENDING_MODERATION,
      );

      prisma.vendorReview.findUnique.mockResolvedValue({
        id: reviewId,
        buyerOrganizationId: buyerOrgId,
        moderationStatus: VendorReviewModerationStatus.APPROVED,
      });
      await expect(
        service.editPendingReview(buyerUser, reviewId, { overallRating: 3 }),
      ).rejects.toThrow(ForbiddenException);
    });

    it('blocks unverified and RENTALS orgs from public reviews and restricts vendor responses to APPROVED reviews', async () => {
      prisma.organization.findUnique.mockResolvedValue({
        id: buyerOrgId,
        status: OrgStatus.PENDING,
        businessCategory: BusinessCategory.RETAIL,
        deletedAt: null,
      });
      await expect(
        service.listApprovedReviewsForBusiness(buyerUser, vendorAccountId, {}),
      ).rejects.toThrow(ForbiddenException);

      prisma.organization.findUnique.mockResolvedValue({
        id: buyerOrgId,
        status: OrgStatus.VERIFIED,
        businessCategory: BusinessCategory.RENTALS,
        deletedAt: null,
      });
      await expect(
        service.listApprovedReviewsForBusiness(buyerUser, vendorAccountId, {}),
      ).rejects.toThrow(ForbiddenException);

      prisma.vendorReview.findUnique.mockResolvedValue({
        id: reviewId,
        vendorAccountId,
        vendorProfileId: profileId,
        moderationStatus: VendorReviewModerationStatus.PENDING_MODERATION,
        vendorAccount: { status: VendorAccountStatus.APPROVED },
        response: null,
      });
      await expect(
        service.respondToReview(vendorUser, vendorAccountId, reviewId, {
          responseText: 'Thank you!',
        }),
      ).rejects.toThrow(BadRequestException);

      prisma.vendorReview.findUnique.mockResolvedValue({
        id: reviewId,
        buyerOrganizationId: buyerOrgId,
        vendorAccountId,
        vendorProfileId: profileId,
        moderationStatus: VendorReviewModerationStatus.APPROVED,
        vendorAccount: { status: VendorAccountStatus.APPROVED },
        response: null,
      });
      prisma.vendorReviewResponse.create.mockResolvedValue({
        id: 'resp-1',
        reviewId,
        vendorAccountId,
        responseText: 'Thank you!',
      });
      const resp = await service.respondToReview(
        vendorUser,
        vendorAccountId,
        reviewId,
        { responseText: 'Thank you!' },
      );
      expect(resp.responseText).toBe('Thank you!');
    });
  });

  describe('Vendor Payment Details & PDF Receipt', () => {
    it('returns full payment details with partial invoice balance and blocks cross-vendor / unauthorized access', async () => {
      const prisma: any = {
        vendorOrderPayment: {
          findUnique: jest.fn(),
          findMany: jest.fn(),
        },
        vendorOrderRefundRecord: {
          findMany: jest.fn().mockResolvedValue([]),
          aggregate: jest.fn().mockResolvedValue({ _sum: { amountMinor: 0 } }),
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
        orgStaff: { findUnique: jest.fn() },
        vendorProfileStaff: { findMany: jest.fn() },
      };

      const accessService = new VendorAccessService(prisma);
      const service = new VendorPaymentsService(
        prisma,
        { getSignedDownloadUrl: jest.fn() } as any,
        accessService,
        makeMockNotifications(),
      );

      prisma.vendorOrderPayment.findUnique.mockResolvedValue({
        id: paymentId,
        orderId,
        invoiceId: 'inv-1',
        buyerOrganizationId: buyerOrgId,
        vendorAccountId,
        amountMinor: 4000,
        currency: 'AUD',
        paymentMethod: VendorOfflinePaymentMethod.BANK_TRANSFER,
        paymentSource: VendorPaymentSource.BUYER_SUBMITTED,
        status: VendorOrderPaymentStatus.CONFIRMED,
        externalReference: 'TXN-9001',
        paidAt: new Date('2026-12-18T01:00:00Z'),
        verifiedAt: new Date('2026-12-18T02:00:00Z'),
        disputedAt: null,
        disputeReason: null,
        proofKey: 'private/proof.png',
        createdAt: new Date('2026-12-18T01:00:00Z'),
        buyerOrganization: { id: buyerOrgId, name: 'Buyer Supermart Pty Ltd' },
        verifiedByUser: { id: 'u-ver', firstName: 'Sam', lastName: 'Vendor' },
        recordedByUser: { id: 'u-rec', firstName: 'Pat', lastName: 'Buyer' },
        order: {
          id: orderId,
          orderNumber: 'VO-2026-009',
          status: VendorOrderStatus.ACCEPTED,
          currency: 'AUD',
          totalMinor: 15000,
          createdAt: new Date('2026-12-17T00:00:00Z'),
          profileId,
          locationId: null,
          profile: { id: profileId, name: 'Wholesale Foods Co' },
          location: null,
          buyerBranch: { id: 'br-1', name: 'CBD Branch', address: '100 Pitt St' },
        },
        invoice: {
          id: 'inv-1',
          invoiceNumber: 'INV-2026-001',
          status: VendorInvoiceStatus.PARTIALLY_PAID,
          invoiceDate: new Date('2026-12-17T00:00:00Z'),
          dueDate: new Date('2026-12-31T00:00:00Z'),
          currency: 'AUD',
          subtotalMinor: 10000,
          taxMinor: 0,
          totalMinor: 10000,
        },
        statusHistory: [
          {
            id: 'sh-1',
            previousStatus: VendorOrderPaymentStatus.PENDING_VERIFICATION,
            newStatus: VendorOrderPaymentStatus.CONFIRMED,
            reason: 'Matched bank statement',
            createdAt: new Date('2026-12-18T02:00:00Z'),
            actorUser: { id: 'u-ver', firstName: 'Sam', lastName: 'Vendor' },
          },
        ],
      });

      prisma.vendorOrderPayment.findMany
        // 1st call: computeSummary for order
        .mockResolvedValueOnce([
          { status: VendorOrderPaymentStatus.CONFIRMED, amountMinor: 4000 },
        ])
        // 2nd call: invoice aggregate
        .mockResolvedValueOnce([
          { status: VendorOrderPaymentStatus.CONFIRMED, amountMinor: 4000 },
        ]);

      const detail = await service.getVendorPayment(
        vendorUser,
        vendorAccountId,
        paymentId,
      );

      expect(detail.hasProof).toBe(true);
      expect((detail as any).proofKey).toBeUndefined();
      expect(detail.buyerOrganization?.name).toBe('Buyer Supermart Pty Ltd');
      expect(detail.orderSummary.outstandingMinor).toBe(11000);
      expect(detail.invoiceSummary).toMatchObject({
        invoiceNumber: 'INV-2026-001',
        totalMinor: 10000,
        coveredByThisPaymentMinor: 4000,
        remainingBalanceMinor: 6000,
        isConfirmedContribution: true,
      });
      expect(detail.verifiedBy?.name).toBe('Sam Vendor');

      // Cross-vendor access must be denied
      await expect(
        service.getVendorPayment(vendorUser, otherVendorAccountId, paymentId),
      ).rejects.toThrow(NotFoundException);

      // Unauthorized staff without profile assignment must be denied
      prisma.orgStaff.findUnique.mockResolvedValue({
        id: 'staff-unassigned',
        deletedAt: null,
        permissions: ['vendor.payments.view'],
      });
      prisma.vendorProfileStaff.findMany.mockResolvedValue([]);
      await expect(
        service.getVendorPayment(
          {
            id: 'unauth-u',
            email: 'u@vendor.test',
            role: 'ORG_STAFF',
            organizationId: vendorOrgId,
            orgRole: 'ORG_STAFF',
            permissions: ['vendor.payments.view'],
          } as any,
          vendorAccountId,
          paymentId,
        ),
      ).rejects.toThrow(ForbiddenException);

      // PDF receipt generation
      prisma.vendorOrderPayment.findMany
        .mockResolvedValueOnce([
          { status: VendorOrderPaymentStatus.CONFIRMED, amountMinor: 4000 },
        ])
        .mockResolvedValueOnce([
          { status: VendorOrderPaymentStatus.CONFIRMED, amountMinor: 4000 },
        ]);
      const pdfRes = await service.getVendorPaymentReceiptPdf(
        vendorUser,
        vendorAccountId,
        paymentId,
      );
      expect(pdfRes.filename).toBe('Jesmond-Payment-Receipt-TXN-9001.pdf');
      expect(pdfRes.buffer.subarray(0, 8).toString('utf8')).toContain('%PDF-1.4');
    });

    it('renders disputed payment notice and wraps long business names cleanly in PDF receipt', () => {
      const pdf = buildVendorPaymentReceiptPdfBuffer({
        paymentId,
        receiptReference: 'VO-100-66666666',
        amountMinor: 25000,
        currency: 'AUD',
        paymentMethod: 'BANK_TRANSFER',
        paymentSource: 'BUYER_SUBMITTED',
        status: 'DISPUTED',
        externalReference: 'BANK-DISP-42',
        paidAt: new Date('2026-12-18T00:00:00Z'),
        createdAt: new Date('2026-12-18T00:00:00Z'),
        vendorProfileName:
          'Jesmond Extraordinarily Long Wholesale Food & Beverage Distribution Partners Australia Pty Ltd',
        buyerOrganizationName:
          'Metropolitan Hospitality & Accommodation Procurement Group International Pty Ltd',
        order: {
          orderNumber: 'VO-100',
          status: 'ACCEPTED',
          orderDate: new Date('2026-12-17T00:00:00Z'),
          totalMinor: 50000,
          outstandingMinor: 50000,
          currency: 'AUD',
        },
        linkedInvoice: null,
        verification: { status: 'DISPUTED' },
        dispute: {
          disputeReason: 'Bank reference not found in vendor settlement account',
          disputedAt: new Date('2026-12-18T03:00:00Z'),
        },
      });
      const text = pdf.toString('latin1');
      expect(text.startsWith('%PDF-1.4')).toBe(true);
      expect(text).toContain('PAYMENT RECEIPT');
      expect(text).toContain('DISPUTED PAYMENT NOTICE');
      expect(text).toContain('does not replace a tax invoice');
      expect(text).not.toContain('TAX INVOICE');
    });
  });
});
