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
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { CreateOrSubmitQuotationDto } from './dto/vendor-rfq.dto';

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
  const buyerCtx: any = {
    userId: buyerUser.id,
    organizationId: buyerOrgId,
    orgRole: 'ADMIN',
    permissions: ['*'],
    branchIds: [],
  };

  const otherBuyerUser = {
    id: 'buyer-u2',
    email: 'other@example.com',
    role: 'ORG_STAFF',
    organizationId: otherOrgId,
    orgRole: 'ADMIN',
    permissions: ['*'],
  };
  const otherBuyerCtx: any = {
    userId: otherBuyerUser.id,
    organizationId: otherOrgId,
    orgRole: 'ADMIN',
    permissions: ['*'],
    branchIds: [],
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
        orgStaff: { findFirst: jest.fn().mockResolvedValue({ role: 'ADMIN', permissions: ['*'], retailBranchId: null, branches: [] }) },
        organization: { findUnique: jest.fn() },
        vendorAccount: { findUnique: jest.fn() },
        vendorBusinessProfile: { findFirst: jest.fn(), findUnique: jest.fn() },
        vendorLocation: { findFirst: jest.fn() },
        vendorRfq: {
          create: jest.fn(),
          findFirst: jest.fn().mockResolvedValue(null),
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

    it('requires an explicit recipient when multiple profiles can view an RFQ and marks only the selected invitation viewed', async () => {
      jest.spyOn(rfqService, 'syncLazyExpiry').mockResolvedValue(undefined as any);
      jest.spyOn(VendorAccessService.prototype, 'assertStaffHasProfileAccess').mockResolvedValue(undefined as any);
      const first = { id: recipientId1, profileId: profileId1, locationId: null, status: VendorRfqRecipientStatus.INVITED };
      const second = { id: 'second', profileId: profileId2, locationId: null, status: VendorRfqRecipientStatus.INVITED };
      prisma.vendorRfqRecipient.updateMany.mockResolvedValue({ count: 1 });
      prisma.vendorRfqRecipient.findMany.mockResolvedValueOnce([first, second]).mockResolvedValueOnce([second]);
      await expect(rfqService.getVendorRfqDetail(vendorUser1, vendorAccountId1, rfqId)).rejects.toThrow('Select a specific');
      expect(prisma.vendorRfqRecipient.updateMany).not.toHaveBeenCalled();
      const result = await rfqService.getVendorRfqDetail(vendorUser1, vendorAccountId1, rfqId, 'second');
      expect(result.status).toBe(VendorRfqRecipientStatus.VIEWED);
      expect(prisma.vendorRfqRecipient.findMany).toHaveBeenLastCalledWith(expect.objectContaining({ where: expect.objectContaining({ id: 'second', vendorAccountId: vendorAccountId1 }) }));
      expect(prisma.vendorRfqRecipient.updateMany).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'second', status: VendorRfqRecipientStatus.INVITED } }));
      jest.restoreAllMocks();
    });

    it('accepts a viewed invitation and rejects access to an unauthorized profile', async () => {
      jest.spyOn(rfqService, 'syncLazyExpiry').mockResolvedValue(undefined as any);
      const access = jest.spyOn(VendorAccessService.prototype, 'assertStaffHasProfileAccess').mockResolvedValue(undefined as any);
      prisma.vendorRfqRecipient.findUnique.mockResolvedValue({ id: recipientId1, vendorAccountId: vendorAccountId1, rfqId, profileId: profileId1, status: VendorRfqRecipientStatus.VIEWED, rfq: {} });
      prisma.vendorRfq.findUnique.mockResolvedValue({ id: rfqId, rfqNumber: 'RFQ-1', status: VendorRfqStatus.OPEN, buyerOrganizationId: buyerOrgId });
      prisma.vendorRfqRecipient.update.mockResolvedValue({ status: VendorRfqRecipientStatus.ACCEPTED_TO_QUOTE });
      await expect(rfqService.acceptInvitation(vendorUser1, vendorAccountId1, recipientId1)).resolves.toEqual({ status: VendorRfqRecipientStatus.ACCEPTED_TO_QUOTE });
      prisma.vendorRfqRecipient.findMany.mockResolvedValue([{ id: recipientId1, profileId: profileId1, locationId: null, status: VendorRfqRecipientStatus.VIEWED }]);
      access.mockRejectedValue(new ForbiddenException());
      await expect(rfqService.getVendorRfqDetail(vendorUser1, vendorAccountId1, rfqId, recipientId1)).rejects.toThrow(ForbiddenException);
      jest.restoreAllMocks();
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
        rfqService.getBuyerRfq(otherBuyerUser, rfqId, otherBuyerCtx),
      ).rejects.toThrow(NotFoundException);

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
        orgStaff: { findFirst: jest.fn().mockResolvedValue({ role: 'ADMIN', permissions: ['*'], retailBranchId: null, branches: [] }) },
        vendorRfq: { findFirst: jest.fn().mockResolvedValue({ buyerBranchId: null }), findUnique: jest.fn(), update: jest.fn(), updateMany: jest.fn() },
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
        vendorFirstOrderAllowance: {
          findUnique: jest.fn(),
          upsert: jest.fn(),
          update: jest.fn(),
        },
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
        allowanceService,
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
      prisma.vendorQuotation.findFirst
        .mockResolvedValueOnce({ version: 1 })
        .mockResolvedValueOnce({
          id: quotationId1,
          version: 1,
          status: VendorQuotationStatus.VIEWED,
        });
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
      expect(prisma.vendorOrder.create).not.toHaveBeenCalled();
      expect(prisma.vendorQuotation.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: quotationId1 },
          data: expect.objectContaining({
            status: VendorQuotationStatus.SUPERSEDED,
          }),
        }),
      );
    });

    it('rejects foreign RFQ items and amounts exceeding database integer limits', async () => {
      prisma.vendorRfqItem.findMany.mockResolvedValue([{ id: rfqItemId1 }]);
      const resolve = (items: any[]) => (quotationsService as any).resolveQuotationItems(prisma, { rfqId, rfqCurrency: 'AUD', vendorAccountId: vendorAccountId1, profileId: profileId1, items });
      await expect(resolve([{ rfqItemId: rfqItemId2, isCustomItem: true, itemName: 'Other', quantity: 1, unitPriceMinor: 10 }])).rejects.toThrow('does not belong');
      await expect(resolve([{ rfqItemId: rfqItemId1, isCustomItem: true, itemName: 'Item', quantity: 2, unitPriceMinor: 2147483647 }])).rejects.toThrow('supported limit');
    });

    it.each(['JPY', 'KWD'])('rejects unsupported RFQ currency %s', async (currency) => {
      await expect(rfqService.createRfq(buyerUser, { title: 'Unsupported', currency })).rejects.toThrow('AUD only');
    });

    it('validates negative prices and nonpositive quantities in the request DTO', async () => {
      const dto = plainToInstance(CreateOrSubmitQuotationDto, { validUntil: new Date(Date.now() + 86400000).toISOString(), items: [{ rfqItemId: rfqItemId1, isCustomItem: true, itemName: 'Item', quantity: 0, unitPriceMinor: -1 }] });
      const errors = await validate(dto);
      expect(JSON.stringify(errors)).toContain('quantity');
      expect(JSON.stringify(errors)).toContain('unitPriceMinor');
    });

    it('allows only the owning buyer to review and reject a submitted quotation', async () => {
      jest.spyOn(rfqService, 'syncLazyExpiry').mockResolvedValue(undefined as any);
      const quote = { id: quotationId1, rfqId, buyerOrganizationId: buyerOrgId, status: VendorQuotationStatus.VIEWED, quoteNumber: 'QT-1', vendorAccount: { organizationId: vendorOrgId1 }, items: [] };
      prisma.vendorQuotation.findUnique.mockResolvedValue(quote);
      await expect(quotationsService.getBuyerQuotationAndMarkViewed(otherBuyerUser, rfqId, quotationId1, otherBuyerCtx)).rejects.toThrow(ForbiddenException);
      await expect(quotationsService.getBuyerQuotationAndMarkViewed(buyerUser, rfqId, quotationId1, buyerCtx)).resolves.toEqual(quote);
      await expect(quotationsService.rejectQuotation(otherBuyerUser, rfqId, quotationId1, { reason: 'No' }, otherBuyerCtx)).rejects.toThrow(ForbiddenException);
      prisma.vendorQuotation.update.mockResolvedValue({ ...quote, status: VendorQuotationStatus.REJECTED });
      await expect(quotationsService.rejectQuotation(buyerUser, rfqId, quotationId1, { reason: 'Not suitable' }, buyerCtx)).resolves.toMatchObject({ status: VendorQuotationStatus.REJECTED });
      expect(prisma.auditLog.create).toHaveBeenCalled();
      expect(prisma.vendorOrder.create).not.toHaveBeenCalled();
      jest.restoreAllMocks();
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
        vendorAccount: {
          id: vendorAccountId1,
          status: VendorAccountStatus.APPROVED,
          organizationId: vendorOrgId1,
          allowFirstOrderWithoutRelationship: true,
        },
        items: [{ id: 'qi-1', quantity: 5, unitPriceMinor: 2000 }],
      });

      await expect(
        quotationsService.acceptAndCreateOrder(buyerUser, rfqId, quotationId1, {}, buyerCtx),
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
        vendorAccount: {
          id: vendorAccountId1,
          status: VendorAccountStatus.APPROVED,
          organizationId: vendorOrgId1,
          allowFirstOrderWithoutRelationship: true,
        },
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
      prisma.vendorFirstOrderAllowance.findUnique.mockResolvedValue(null);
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
        buyerCtx,
      );

      expect(award.rfq.status).toBe(VendorRfqStatus.AWARDED);
      expect(award.quotation.status).toBe(VendorQuotationStatus.ACCEPTED);
      expect(award.order.status).toBe(VendorOrderStatus.PENDING_VENDOR_ACCEPTANCE);
      expect(award.order.quotationId).toBe(quotationId1);
      expect(award.order.usedFirstOrderAllowance).toBe(true);
      expect(award.order.items[0].isCustomItem).toBe(true);
      expect(award.order.items[0].offeringId).toBeNull();
      expect(consumeSpy).not.toHaveBeenCalled();
      expect(reserveSpy).not.toHaveBeenCalled();
    });

    it('rejects RFQ award when first-order allowance is already consumed and no active relationship exists (no stranded order)', async () => {
      prisma.vendorRfq.findUnique.mockResolvedValue({
        id: rfqId,
        buyerOrganizationId: buyerOrgId,
        buyerBranchId: 'branch-1',
        status: VendorRfqStatus.QUOTED,
        expiresAt: new Date(Date.now() + 86400_000),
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
        validUntil: new Date(Date.now() + 86400_000),
        vendorAccount: {
          id: vendorAccountId1,
          status: VendorAccountStatus.APPROVED,
          organizationId: vendorOrgId1,
          allowFirstOrderWithoutRelationship: true,
        },
        items: [
          {
            id: 'qi-1',
            offeringId: null,
            isCustomItem: true,
            itemName: 'Custom Crate',
            quantity: 5,
            unitPriceMinor: 2000,
            lineTotalMinor: 10000,
          },
        ],
      });
      prisma.vendorRelationship.findFirst.mockResolvedValue(null);
      prisma.vendorFirstOrderAllowance.findUnique.mockResolvedValue({
        id: 'allow-1',
        consumedOrderId: 'ord-prior-1',
      });

      await expect(
        quotationsService.acceptAndCreateOrder(
          buyerUser,
          rfqId,
          quotationId1,
          {},
          buyerCtx,
        ),
      ).rejects.toThrow(
        'First-order allowance has already been used. An active vendor relationship is required for further orders.',
      );

      expect(prisma.vendorQuotation.update).not.toHaveBeenCalled();
      expect(prisma.vendorRfq.update).not.toHaveBeenCalled();
      expect(prisma.vendorOrder.create).not.toHaveBeenCalled();
    });

    it('awards RFQ with relationshipId and usedFirstOrderAllowance=false when an ACTIVE relationship authorizes the profile', async () => {
      prisma.vendorRfq.findUnique.mockResolvedValue({
        id: rfqId,
        buyerOrganizationId: buyerOrgId,
        buyerBranchId: 'branch-1',
        status: VendorRfqStatus.QUOTED,
        expiresAt: new Date(Date.now() + 86400_000),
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
        validUntil: new Date(Date.now() + 86400_000),
        vendorNotes: null,
        vendorAccount: {
          id: vendorAccountId1,
          status: VendorAccountStatus.APPROVED,
          organizationId: vendorOrgId1,
          allowFirstOrderWithoutRelationship: false,
        },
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
      prisma.vendorRelationship.findFirst.mockResolvedValue({
        id: 'rel-active-1',
        buyerOrganizationId: buyerOrgId,
        vendorAccountId: vendorAccountId1,
        status: 'ACTIVE',
        allowedProfileIds: [profileId1],
        allowedLocationIds: [],
      });
      prisma.vendorQuotation.update.mockResolvedValue({
        id: quotationId1,
        quoteNumber: 'QT-1',
        status: VendorQuotationStatus.ACCEPTED,
      });
      prisma.vendorQuotation.findMany.mockResolvedValue([]);
      prisma.vendorRfq.update.mockResolvedValue({
        id: rfqId,
        rfqNumber: 'RFQ-1',
        status: VendorRfqStatus.AWARDED,
      });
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
        {},
        buyerCtx,
      );

      expect(award.order.relationshipId).toBe('rel-active-1');
      expect(award.order.usedFirstOrderAllowance).toBe(false);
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

    it('HIGH-2 regression: supersedes active SUBMITTED v1 quotation even when more than 4 DRAFT quotations exist', async () => {
      const future = new Date(Date.now() + 86_400_000).toISOString();
      prisma.vendorRfqRecipient.findUnique.mockResolvedValue({
        id: recipientId1,
        rfqId,
        vendorAccountId: vendorAccountId1,
        status: VendorRfqRecipientStatus.ACCEPTED,
        rfq: {
          id: rfqId,
          rfqNumber: 'RFQ-1',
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
      prisma.vendorRfqItem.findMany.mockResolvedValue([{ id: rfqItemId1 }]);
      prisma.vendorOffering.findFirst.mockResolvedValue({
        id: offeringId1,
        name: 'Catalogue Beans',
        description: '1kg bag',
        unitOfMeasure: 'BAG',
        currency: 'AUD',
      });
      // Simulate 5 newer DRAFTs (v2..v6) so latest version is 6, while v1 is still SUBMITTED
      prisma.vendorQuotation.findFirst
        .mockResolvedValueOnce({ version: 6 })
        .mockResolvedValueOnce({
          id: quotationId1,
          version: 1,
          status: VendorQuotationStatus.SUBMITTED,
        });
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
          items: [
            {
              rfqItemId: rfqItemId1,
              offeringId: offeringId1,
              quantity: 5,
              unitPriceMinor: 1500,
            },
          ],
        },
      );

      expect(revised.version).toBe(7);
      expect(revised.parentQuotationId).toBe(quotationId1);
      expect(prisma.vendorQuotation.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: quotationId1 },
          data: expect.objectContaining({
            status: VendorQuotationStatus.SUPERSEDED,
          }),
        }),
      );
    });
  });
});
