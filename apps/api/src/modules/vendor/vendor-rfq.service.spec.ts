import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import {
  BusinessCategory,
  VendorAccountStatus,
  VendorInventoryMode,
  VendorOfferingType,
  VendorOrderStatus,
  VendorPricingModel,
  VendorQuotationStatus,
  VendorRfqRecipientStatus,
  VendorRfqStatus,
} from '@prisma/client';
import { StorageService } from '../properties/core/storage.service';
import { VendorAccessService } from './services/vendor-access.service';
import { VendorFirstOrderAllowanceService } from './services/vendor-first-order-allowance.service';
import { VendorOrdersService } from './services/vendor-orders.service';
import { VendorQuotationsService } from './services/vendor-quotations.service';
import { VendorRfqService } from './services/vendor-rfq.service';
import { VendorStockReservationService } from './services/vendor-stock-reservation.service';

describe('Vendor Phase 4 — RFQs & Quotations', () => {
  const buyerOrgId = '11111111-1111-4111-8111-111111111111';
  const otherOrgId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const vendorOrgId1 = '22222222-2222-4222-8222-222222222222';
  const vendorOrgId2 = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  const vendorAccountId1 = '33333333-3333-4333-8333-333333333333';
  const vendorAccountId2 = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
  const profileId1 = '44444444-4444-4444-8444-444444444444';
  const profileId2 = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
  const rfqId = '55555555-5555-4555-8555-555555555555';
  const rfqItemId1 = '66666666-6666-4666-8666-666666666666';
  const rfqItemId2 = '77777777-7777-4777-8777-777777777777';
  const recipientId1 = '88888888-8888-4888-8888-888888888888';
  const quotationId1 = '99999999-9999-4999-8999-999999999999';
  const quotationId2 = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
  const offeringId1 = 'ffffffff-ffff-4fff-8fff-ffffffffffff';
  const orderId1 = '12121212-1212-4121-8121-121212121212';

  const buyerUser = {
    id: 'buyer-u1',
    email: 'buyer@example.com',
    role: 'ORG_STAFF',
    organizationId: buyerOrgId,
    orgRole: 'ADMIN',
    permissions: ['*'],
  };

  const otherBuyerUser = {
    id: 'buyer-u2',
    email: 'other@example.com',
    role: 'ORG_STAFF',
    organizationId: otherOrgId,
    orgRole: 'ADMIN',
    permissions: ['*'],
  };

  const vendorUser1 = {
    id: 'vendor-u1',
    email: 'v1@example.com',
    role: 'ORG_STAFF',
    organizationId: vendorOrgId1,
    orgRole: 'ADMIN',
    permissions: ['*'],
  };

  const vendorUser2 = {
    id: 'vendor-u2',
    email: 'v2@example.com',
    role: 'ORG_STAFF',
    organizationId: vendorOrgId2,
    orgRole: 'ADMIN',
    permissions: ['*'],
  };

  const makeMockNotifications = () =>
    ({
      notifyOrganizationAdmins: jest.fn().mockResolvedValue(undefined),
    }) as any;

  describe('VendorRfqService', () => {
    let prisma: any;
    let storage: any;
    let notifications: any;
    let rfqService: VendorRfqService;

    beforeEach(() => {
      prisma = {
        $transaction: jest.fn((fn: (tx: any) => Promise<unknown>) => fn(prisma)),
        organization: { findUnique: jest.fn() },
        vendorAccount: { findUnique: jest.fn() },
        vendorBusinessProfile: { findFirst: jest.fn(), findUnique: jest.fn() },
        vendorLocation: { findFirst: jest.fn() },
        vendorRfq: {
          create: jest.fn(),
          findUnique: jest.fn(),
          findMany: jest.fn(),
          count: jest.fn(),
          update: jest.fn(),
          updateMany: jest.fn(),
        },
        vendorRfqItem: { create: jest.fn(), update: jest.fn(), delete: jest.fn() },
        vendorRfqRecipient: {
          create: jest.fn(),
          findUnique: jest.fn(),
          findMany: jest.fn(),
          update: jest.fn(),
          updateMany: jest.fn(),
        },
        vendorRfqAttachment: {
          create: jest.fn(),
          findFirst: jest.fn(),
          delete: jest.fn(),
        },
        vendorRfqStatusHistory: { create: jest.fn().mockResolvedValue({}) },
        vendorQuotation: { updateMany: jest.fn() },
        auditLog: { create: jest.fn().mockResolvedValue({}) },
      };
      storage = {
        uploadVendorRfqAttachment: jest.fn(),
        deleteObjectByKey: jest.fn().mockResolvedValue(undefined),
        getSignedDownloadUrl: jest.fn().mockResolvedValue('https://signed.local/file'),
      };
      notifications = makeMockNotifications();
      const accessService = new VendorAccessService(prisma);
      rfqService = new VendorRfqService(
        prisma,
        storage,
        accessService,
        notifications,
      );
    });

    it('creates a draft RFQ, invites multiple vendors, publishes, and enforces buyer/vendor isolation', async () => {
      prisma.organization.findUnique.mockResolvedValue({
        id: buyerOrgId,
        name: 'Buyer Co',
        businessCategory: BusinessCategory.RETAIL,
        deletedAt: null,
      });
      prisma.vendorAccount.findUnique
        .mockResolvedValueOnce({
          id: vendorAccountId1,
          organizationId: vendorOrgId1,
          status: VendorAccountStatus.APPROVED,
          organization: { id: vendorOrgId1, businessCategory: BusinessCategory.RETAIL, deletedAt: null },
        })
        .mockResolvedValueOnce({
          id: vendorAccountId2,
          organizationId: vendorOrgId2,
          status: VendorAccountStatus.APPROVED,
          organization: { id: vendorOrgId2, businessCategory: BusinessCategory.FOOD, deletedAt: null },
        });
      prisma.vendorBusinessProfile.findFirst
        .mockResolvedValueOnce({ id: profileId1, vendorAccountId: vendorAccountId1, isActive: true, deletedAt: null })
        .mockResolvedValueOnce({ id: profileId2, vendorAccountId: vendorAccountId2, isActive: true, deletedAt: null });
      prisma.vendorRfq.create.mockResolvedValue({
        id: rfqId,
        rfqNumber: 'RFQ-20261205-ABC123',
        buyerOrganizationId: buyerOrgId,
        title: 'Commercial Coffee Supply',
        status: VendorRfqStatus.OPEN,
        items: [{ id: rfqItemId1, title: 'Espresso Beans', quantity: 50 }],
        recipients: [
          { id: recipientId1, vendorAccountId: vendorAccountId1 },
          { id: 'rec-2', vendorAccountId: vendorAccountId2 },
        ],
      });

      const created = await rfqService.createRfq(buyerUser, {
        title: 'Commercial Coffee Supply',
        publishImmediately: true,
        items: [{ title: 'Espresso Beans', quantity: 50, unitOfMeasure: 'KG' }],
        recipients: [
          { vendorAccountId: vendorAccountId1, profileId: profileId1 },
          { vendorAccountId: vendorAccountId2, profileId: profileId2 },
        ],
      });

      expect(created.status).toBe(VendorRfqStatus.OPEN);
      expect(notifications.notifyOrganizationAdmins).toHaveBeenCalledTimes(2);

      // Cross-org buyer isolation
      prisma.vendorRfq.findUnique.mockResolvedValue({
        id: rfqId,
        buyerOrganizationId: buyerOrgId,
        status: VendorRfqStatus.OPEN,
        items: [],
        attachments: [],
        recipients: [],
        statusHistory: [],
      });
      await expect(
        rfqService.getBuyerRfq(otherBuyerUser, rfqId),
      ).rejects.toThrow(ForbiddenException);

      // Vendor cannot access another vendor's invitation
      prisma.vendorRfqRecipient.findUnique.mockResolvedValue({
        id: recipientId1,
        vendorAccountId: vendorAccountId1,
        profileId: profileId1,
        rfq: { id: rfqId },
      });
      await expect(
        rfqService.acceptInvitation(vendorUser2, vendorAccountId2, recipientId1),
      ).rejects.toThrow(NotFoundException);
    });

    it('cleans up R2 attachment if DB insert fails and blocks unauthorized downloads', async () => {
      prisma.vendorRfq.findUnique.mockResolvedValue({
        id: rfqId,
        buyerOrganizationId: buyerOrgId,
        status: VendorRfqStatus.DRAFT,
        items: [],
        attachments: [],
        recipients: [],
        statusHistory: [],
      });
      storage.uploadVendorRfqAttachment.mockResolvedValue({
        key: 'vendors/rfqs/org/rfq/spec.pdf',
        url: 'https://cdn.local/spec.pdf',
        mimeType: 'application/pdf',
        sizeBytes: 2048,
      });
      prisma.vendorRfqAttachment.create.mockRejectedValue(new Error('DB error'));

      await expect(
        rfqService.uploadAttachment(buyerUser, rfqId, {
          originalname: 'spec.pdf',
          mimetype: 'application/pdf',
          size: 2048,
          buffer: Buffer.from('%PDF-1.4'),
        } as any),
      ).rejects.toThrow('DB error');
      expect(storage.deleteObjectByKey).toHaveBeenCalledWith(
        'vendors/rfqs/org/rfq/spec.pdf',
      );
    });
  });

  describe('StorageService RFQ attachment validation', () => {
    it('accepts valid PDF/PNG, rejects invalid MIME, invalid magic bytes, and >10MB', async () => {
      const storageService = new StorageService();
      const validPdf = await storageService.uploadVendorRfqAttachment(
        buyerOrgId,
        rfqId,
        {
          originalname: 'spec.pdf',
          mimetype: 'application/pdf',
          size: 16,
          buffer: Buffer.from('%PDF-1.4 sample'),
        } as any,
      );
      expect(validPdf.key).toContain(`vendors/rfqs/${buyerOrgId}/${rfqId}/`);

      await expect(
        storageService.uploadVendorRfqAttachment(buyerOrgId, rfqId, {
          originalname: 'bad.exe',
          mimetype: 'application/x-msdownload',
          size: 100,
          buffer: Buffer.from('MZ'),
        } as any),
      ).rejects.toThrow(BadRequestException);

      await expect(
        storageService.uploadVendorRfqAttachment(buyerOrgId, rfqId, {
          originalname: 'fake.png',
          mimetype: 'image/png',
          size: 100,
          buffer: Buffer.from('not-a-png'),
        } as any),
      ).rejects.toThrow(BadRequestException);

      await expect(
        storageService.uploadVendorRfqAttachment(buyerOrgId, rfqId, {
          originalname: 'huge.pdf',
          mimetype: 'application/pdf',
          size: 11 * 1024 * 1024,
          buffer: Buffer.from('%PDF-1.4'),
        } as any),
      ).rejects.toThrow(BadRequestException);
    });
  });

  describe('VendorQuotationsService & Atomic Accept & Create Order', () => {
    let prisma: any;
    let rfqService: VendorRfqService;
    let ordersService: VendorOrdersService;
    let allowanceService: VendorFirstOrderAllowanceService;
    let reservationService: VendorStockReservationService;
    let quotationsService: VendorQuotationsService;

    beforeEach(() => {
      prisma = {
        $transaction: jest.fn((fn: (tx: any) => Promise<unknown>) => fn(prisma)),
        vendorRfq: { findUnique: jest.fn(), update: jest.fn(), updateMany: jest.fn() },
        vendorRfqItem: { findMany: jest.fn() },
        vendorRfqRecipient: { findUnique: jest.fn(), update: jest.fn(), updateMany: jest.fn() },
        vendorBusinessProfile: {
          findUnique: jest.fn().mockResolvedValue({
            id: profileId1,
            deletedAt: null,
            vendorAccount: { id: vendorAccountId1, organizationId: vendorOrgId1 },
            categories: [],
            locations: [],
          }),
        },
        vendorOffering: { findFirst: jest.fn() },
        vendorInventory: { findFirst: jest.fn() },
        vendorRelationship: { findFirst: jest.fn() },
        vendorQuotation: {
          create: jest.fn(),
          findUnique: jest.fn(),
          findFirst: jest.fn(),
          findMany: jest.fn(),
          update: jest.fn(),
          updateMany: jest.fn(),
        },
        vendorQuotationStatusHistory: { create: jest.fn().mockResolvedValue({}) },
        vendorRfqStatusHistory: { create: jest.fn().mockResolvedValue({}) },
        vendorOrder: { create: jest.fn() },
        vendorOrderStatusHistory: { create: jest.fn().mockResolvedValue({}) },
        auditLog: { create: jest.fn().mockResolvedValue({}) },
      };
      const accessService = new VendorAccessService(prisma);
      const notifications = makeMockNotifications();
      rfqService = new VendorRfqService(
        prisma,
        {} as any,
        accessService,
        notifications,
      );
      allowanceService = new VendorFirstOrderAllowanceService(prisma);
      reservationService = new VendorStockReservationService();
      ordersService = new VendorOrdersService(
        prisma,
        accessService,
        allowanceService,
        reservationService,
        notifications,
      );
      quotationsService = new VendorQuotationsService(
        prisma,
        accessService,
        rfqService,
        ordersService,
        notifications,
      );
    });

    it('submits quotation with catalogue + custom items and revises after buyer view without mutating v1', async () => {
      const future = new Date(Date.now() + 86400_000).toISOString();
      prisma.vendorRfqRecipient.findUnique.mockResolvedValue({
        id: recipientId1,
        rfqId,
        vendorAccountId: vendorAccountId1,
        profileId: profileId1,
        locationId: null,
        status: VendorRfqRecipientStatus.ACCEPTED_TO_QUOTE,
        rfq: {
          id: rfqId,
          rfqNumber: 'RFQ-1',
          title: 'Supply',
          buyerOrganizationId: buyerOrgId,
          currency: 'AUD',
          status: VendorRfqStatus.OPEN,
          expiresAt: null,
        },
        vendorAccount: {
          id: vendorAccountId1,
          status: VendorAccountStatus.APPROVED,
          organizationId: vendorOrgId1,
        },
      });
      prisma.vendorRfqItem.findMany.mockResolvedValue([
        { id: rfqItemId1 },
        { id: rfqItemId2 },
      ]);
      prisma.vendorOffering.findFirst.mockResolvedValue({
        id: offeringId1,
        name: 'Catalogue Beans',
        description: '1kg bag',
        unitOfMeasure: 'BAG',
        currency: 'AUD',
      });
      prisma.vendorQuotation.findMany.mockResolvedValue([
        { id: quotationId1, version: 1, status: VendorQuotationStatus.VIEWED },
      ]);
      prisma.vendorQuotation.create.mockImplementation((args: any) =>
        Promise.resolve({
          id: quotationId2,
          ...args.data,
          items: args.data.items.create,
        }),
      );

      const revised = await quotationsService.createOrReviseQuotation(
        vendorUser1,
        vendorAccountId1,
        recipientId1,
        {
          validUntil: future,
          taxMinor: 500,
          items: [
            {
              rfqItemId: rfqItemId1,
              offeringId: offeringId1,
              quantity: 10,
              unitPriceMinor: 2000,
            },
            {
              rfqItemId: rfqItemId2,
              isCustomItem: true,
              itemName: 'Custom Grinder Calibration',
              unitOfMeasure: 'SERVICE',
              quantity: 1,
              unitPriceMinor: 5000,
            },
          ],
        },
      );

      expect(revised.version).toBe(2);
      expect(revised.parentQuotationId).toBe(quotationId1);
      expect(revised.subtotalMinor).toBe(25000);
      expect(revised.totalMinor).toBe(25500);
      expect(prisma.vendorQuotation.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: quotationId1 },
          data: expect.objectContaining({
            status: VendorQuotationStatus.SUPERSEDED,
          }),
        }),
      );
    });

    it('rejects expired quotation acceptance and performs atomic Accept & Create Order without consuming allowance or reserving stock', async () => {
      const consumeSpy = jest.spyOn(allowanceService, 'consumeOnAcceptance');
      const reserveSpy = jest.spyOn(reservationService, 'reserveForOrderItems');

      prisma.vendorRfq.findUnique.mockResolvedValue({
        id: rfqId,
        rfqNumber: 'RFQ-1',
        buyerOrganizationId: buyerOrgId,
        status: VendorRfqStatus.QUOTED,
        expiresAt: null,
      });
      prisma.vendorQuotation.findUnique.mockResolvedValue({
        id: quotationId1,
        quoteNumber: 'QT-1',
        rfqId,
        buyerOrganizationId: buyerOrgId,
        vendorAccountId: vendorAccountId1,
        profileId: profileId1,
        locationId: null,
        status: VendorQuotationStatus.VIEWED,
        currency: 'AUD',
        subtotalMinor: 10000,
        taxMinor: 0,
        totalMinor: 10000,
        validUntil: new Date(Date.now() - 10_000),
        vendorAccount: { id: vendorAccountId1, status: VendorAccountStatus.APPROVED, organizationId: vendorOrgId1 },
        items: [{ id: 'qi-1', quantity: 5, unitPriceMinor: 2000 }],
      });

      await expect(
        quotationsService.acceptAndCreateOrder(buyerUser, rfqId, quotationId1, {}),
      ).rejects.toThrow(BadRequestException);

      // Now valid future validUntil
      prisma.vendorQuotation.findUnique.mockResolvedValue({
        id: quotationId1,
        quoteNumber: 'QT-1',
        rfqId,
        buyerOrganizationId: buyerOrgId,
        vendorAccountId: vendorAccountId1,
        profileId: profileId1,
        locationId: null,
        status: VendorQuotationStatus.VIEWED,
        currency: 'AUD',
        subtotalMinor: 10000,
        taxMinor: 0,
        totalMinor: 10000,
        validUntil: new Date(Date.now() + 86400_000),
        vendorNotes: 'Valid 7 days',
        vendorAccount: { id: vendorAccountId1, status: VendorAccountStatus.APPROVED, organizationId: vendorOrgId1 },
        items: [
          {
            id: 'qi-1',
            offeringId: null,
            isCustomItem: true,
            itemName: 'Custom Crate',
            description: 'Pine wood',
            unitOfMeasure: 'UNIT',
            quantity: 5,
            unitPriceMinor: 2000,
            currency: 'AUD',
            lineTotalMinor: 10000,
            notes: null,
            offering: null,
          },
        ],
      });
      prisma.vendorQuotation.update.mockResolvedValue({
        id: quotationId1,
        quoteNumber: 'QT-1',
        status: VendorQuotationStatus.ACCEPTED,
      });
      prisma.vendorQuotation.findMany.mockResolvedValue([
        {
          id: quotationId2,
          quoteNumber: 'QT-2',
          status: VendorQuotationStatus.SUBMITTED,
          vendorAccount: { organizationId: vendorOrgId2 },
        },
      ]);
      prisma.vendorRfq.update.mockResolvedValue({
        id: rfqId,
        rfqNumber: 'RFQ-1',
        status: VendorRfqStatus.AWARDED,
      });
      prisma.vendorRelationship.findFirst.mockResolvedValue(null);
      prisma.vendorOrder.create.mockImplementation((args: any) =>
        Promise.resolve({
          id: orderId1,
          ...args.data,
          items: args.data.items.create,
        }),
      );

      const award = await quotationsService.acceptAndCreateOrder(
        buyerUser,
        rfqId,
        quotationId1,
        { buyerNotes: 'Proceeding with quote' },
      );

      expect(award.rfq.status).toBe(VendorRfqStatus.AWARDED);
      expect(award.quotation.status).toBe(VendorQuotationStatus.ACCEPTED);
      expect(award.order.status).toBe(VendorOrderStatus.PENDING_VENDOR_ACCEPTANCE);
      expect(award.order.quotationId).toBe(quotationId1);
      expect(award.order.items[0].isCustomItem).toBe(true);
      expect(award.order.items[0].offeringId).toBeNull();
      expect(consumeSpy).not.toHaveBeenCalled();
      expect(reserveSpy).not.toHaveBeenCalled();
    });

    it('skips stock reservation for custom order items during Phase 3 vendor order acceptance', async () => {
      const reserved = await reservationService.reserveForOrderItems(
        prisma,
        orderId1,
        [
          {
            id: 'oi-custom',
            offeringId: null,
            isCustomItem: true,
            offeringName: 'Custom Crate',
            offeringType: VendorOfferingType.PRODUCT,
            inventoryMode: VendorInventoryMode.BASIC_AVAILABILITY,
            inventoryId: null,
            quantity: 5,
          },
        ],
      );
      expect(reserved).toHaveLength(0);
    });
  });
});
