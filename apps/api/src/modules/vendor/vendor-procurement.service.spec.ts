import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
} from '@nestjs/common';
import {
  BusinessCategory,
  VendorAccountStatus,
  VendorInventoryMode,
  VendorOfferingStatus,
  VendorOfferingType,
  VendorOrderStatus,
  VendorPricingModel,
  VendorProcurementPaymentStatus,
  VendorRelationshipStatus,
  VendorStockMovementType,
  VendorStockReservationStatus,
} from '@prisma/client';
import { VendorAccessService } from './services/vendor-access.service';
import { VendorFirstOrderAllowanceService } from './services/vendor-first-order-allowance.service';
import { VendorRelationshipsService } from './services/vendor-relationships.service';
import { VendorStockReservationService } from './services/vendor-stock-reservation.service';
import { VendorOrdersService } from './services/vendor-orders.service';

describe('Vendor Phase 3 — Relationships, Allowances, Orders & Reservations', () => {
  const buyerOrgId = '11111111-1111-4111-8111-111111111111';
  const otherBuyerOrgId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const vendorOrgId = '22222222-2222-4222-8222-222222222222';
  const vendorAccountId = '33333333-3333-4333-8333-333333333333';
  const otherVendorAccountId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  const profileId = '44444444-4444-4444-8444-444444444444';
  const locationId = '55555555-5555-4555-8555-555555555555';
  const otherLocationId = '66666666-6666-4666-8666-666666666666';
  const offeringId = '77777777-7777-4777-8777-777777777777';
  const serviceOfferingId = '88888888-8888-4888-8888-888888888888';
  const inventoryId = '99999999-9999-4999-8999-999999999999';
  const orderId = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
  const relationshipId = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';

  const buyerUser = {
    id: 'buyer-user-1',
    email: 'buyer@example.com',
    role: 'ORG_STAFF',
    organizationId: buyerOrgId,
    orgRole: 'ADMIN',
    permissions: ['*'],
  };

  const vendorAdminUser = {
    id: 'vendor-user-1',
    email: 'vendor@example.com',
    role: 'ORG_STAFF',
    organizationId: vendorOrgId,
    orgRole: 'ADMIN',
    permissions: ['*'],
  };

  const makeMockNotifications = () =>
    ({
      notifyOrganizationAdmins: jest.fn().mockResolvedValue(undefined),
    }) as any;

  describe('VendorRelationshipsService', () => {
    let prisma: any;
    let service: VendorRelationshipsService;
    let notifications: any;

    beforeEach(() => {
      prisma = {
        $transaction: jest.fn((fn: (tx: any) => Promise<unknown>) => fn(prisma)),
        organization: {
          findUnique: jest.fn(),
        },
        vendorAccount: {
          findUnique: jest.fn(),
        },
        vendorRelationship: {
          findFirst: jest.fn(),
          findUnique: jest.fn(),
          findMany: jest.fn(),
          count: jest.fn(),
          create: jest.fn(),
          update: jest.fn(),
        },
        vendorRelationshipStatusHistory: {
          create: jest.fn().mockResolvedValue({}),
        },
        auditLog: {
          create: jest.fn().mockResolvedValue({}),
        },
      };
      notifications = makeMockNotifications();
      const accessService = new VendorAccessService(prisma);
      service = new VendorRelationshipsService(
        prisma,
        accessService,
        notifications,
      );
    });

    it('requests and approves a buyer-vendor relationship with history, audit, and notifications', async () => {
      prisma.organization.findUnique.mockResolvedValue({
        id: buyerOrgId,
        name: 'Buyer Co',
        status: 'VERIFIED',
        businessCategory: BusinessCategory.RETAIL,
        deletedAt: null,
      });
      prisma.vendorAccount.findUnique.mockResolvedValue({
        id: vendorAccountId,
        organizationId: vendorOrgId,
        status: VendorAccountStatus.APPROVED,
        organization: {
          id: vendorOrgId,
          name: 'Vendor Co',
          businessCategory: BusinessCategory.FOOD,
          deletedAt: null,
        },
      });
      prisma.vendorRelationship.findFirst.mockResolvedValue(null);
      prisma.vendorRelationship.create.mockResolvedValue({
        id: relationshipId,
        buyerOrganizationId: buyerOrgId,
        vendorAccountId,
        status: VendorRelationshipStatus.REQUESTED,
        allowedProfileIds: [],
        allowedLocationIds: [],
      });

      const requested = await service.requestRelationship(buyerUser, {
        vendorAccountId,
        notes: 'Need regular coffee supply',
      });
      expect(requested.status).toBe(VendorRelationshipStatus.REQUESTED);
      expect(prisma.vendorRelationshipStatusHistory.create).toHaveBeenCalled();
      expect(prisma.auditLog.create).toHaveBeenCalled();
      expect(notifications.notifyOrganizationAdmins).toHaveBeenCalledWith(
        expect.objectContaining({
          organizationId: vendorOrgId,
          type: 'VENDOR_RELATIONSHIP_REQUESTED',
        }),
      );

      prisma.vendorRelationship.findUnique.mockResolvedValue({
        id: relationshipId,
        buyerOrganizationId: buyerOrgId,
        vendorAccountId,
        status: VendorRelationshipStatus.REQUESTED,
        allowedProfileIds: [],
        allowedLocationIds: [],
      });
      prisma.vendorRelationship.update.mockResolvedValue({
        id: relationshipId,
        buyerOrganizationId: buyerOrgId,
        vendorAccountId,
        status: VendorRelationshipStatus.ACTIVE,
      });

      const approved = await service.approveRelationship(
        vendorAdminUser,
        vendorAccountId,
        relationshipId,
        { reason: 'Approved buyer' },
      );
      expect(approved.status).toBe(VendorRelationshipStatus.ACTIVE);
      expect(notifications.notifyOrganizationAdmins).toHaveBeenCalledWith(
        expect.objectContaining({
          organizationId: buyerOrgId,
          type: 'VENDOR_RELATIONSHIP_APPROVED',
        }),
      );
    });

    it('prevents duplicate pending or active relationships, self-relationships, and RENTALS orgs', async () => {
      prisma.organization.findUnique.mockResolvedValue({
        id: buyerOrgId,
        name: 'Rentals Co',
        businessCategory: BusinessCategory.RENTALS,
        deletedAt: null,
      });
      prisma.vendorAccount.findUnique.mockResolvedValue({
        id: vendorAccountId,
        organizationId: vendorOrgId,
        status: VendorAccountStatus.APPROVED,
        organization: {
          id: vendorOrgId,
          name: 'Vendor Co',
          businessCategory: BusinessCategory.RETAIL,
          deletedAt: null,
        },
      });

      await expect(
        service.requestRelationship(buyerUser, { vendorAccountId }),
      ).rejects.toThrow(ForbiddenException);

      prisma.organization.findUnique.mockResolvedValue({
        id: buyerOrgId,
        name: 'Buyer Co',
        status: 'VERIFIED',
        businessCategory: BusinessCategory.RETAIL,
        deletedAt: null,
      });
      prisma.vendorRelationship.findFirst.mockResolvedValue({
        id: relationshipId,
        status: VendorRelationshipStatus.REQUESTED,
      });

      await expect(
        service.requestRelationship(buyerUser, { vendorAccountId }),
      ).rejects.toThrow(ConflictException);
    });

    it('enforces buyer organization isolation and vendor isolation on reads', async () => {
      prisma.vendorRelationship.findUnique.mockResolvedValue({
        id: relationshipId,
        buyerOrganizationId: otherBuyerOrgId,
        vendorAccountId: otherVendorAccountId,
        status: VendorRelationshipStatus.ACTIVE,
      });

      await expect(
        service.getBuyerRelationship(buyerUser, relationshipId),
      ).rejects.toThrow(ForbiddenException);

      await expect(
        service.getVendorRelationship(
          vendorAdminUser,
          vendorAccountId,
          relationshipId,
        ),
      ).rejects.toThrow(ForbiddenException);
    });
  });

  describe('VendorFirstOrderAllowanceService', () => {
    let prisma: any;
    let allowanceService: VendorFirstOrderAllowanceService;

    beforeEach(() => {
      prisma = {
        vendorRelationship: { findFirst: jest.fn() },
        vendorFirstOrderAllowance: {
          findUnique: jest.fn(),
          upsert: jest.fn().mockResolvedValue({}),
          update: jest.fn(),
        },
      };
      allowanceService = new VendorFirstOrderAllowanceService(prisma);
    });

    it('allows first order without relationship when unconsumed, and blocks after consumption', async () => {
      prisma.vendorRelationship.findFirst.mockResolvedValue(null);
      prisma.vendorFirstOrderAllowance.findUnique.mockResolvedValue(null);

      const firstCheck = await allowanceService.checkEligibility(prisma, {
        buyerOrganizationId: buyerOrgId,
        vendorAccount: {
          id: vendorAccountId,
          organizationId: vendorOrgId,
          status: VendorAccountStatus.APPROVED,
          allowFirstOrderWithoutRelationship: true,
        },
        profileId,
      });
      expect(firstCheck.usedFirstOrderAllowance).toBe(true);

      prisma.vendorFirstOrderAllowance.findUnique.mockResolvedValue({
        id: 'allow-1',
        consumedOrderId: orderId,
      });

      await expect(
        allowanceService.checkEligibility(prisma, {
          buyerOrganizationId: buyerOrgId,
          vendorAccount: {
            id: vendorOrgId,
            organizationId: vendorOrgId,
            status: VendorAccountStatus.APPROVED,
            allowFirstOrderWithoutRelationship: true,
          } as any,
          profileId,
        }),
      ).rejects.toThrow(ForbiddenException);
    });

    it('prevents double consumption during concurrent acceptance', async () => {
      prisma.vendorFirstOrderAllowance.findUnique.mockResolvedValue({
        id: 'allow-1',
        consumedOrderId: 'already-consumed-order',
      });

      await expect(
        allowanceService.consumeOnAcceptance(prisma, {
          buyerOrganizationId: buyerOrgId,
          vendorAccountId,
          orderId,
        }),
      ).rejects.toThrow(ConflictException);
    });
  });

  describe('VendorStockReservationService', () => {
    let prisma: any;
    let reservationService: VendorStockReservationService;

    beforeEach(() => {
      prisma = {
        vendorInventory: {
          findUnique: jest.fn(),
          update: jest.fn().mockResolvedValue({}),
        },
        vendorStockReservation: {
          create: jest.fn((args: any) =>
            Promise.resolve({ id: 'res-1', ...args.data }),
          ),
          findMany: jest.fn(),
          updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        },
        vendorStockMovement: {
          create: jest.fn().mockResolvedValue({}),
        },
      };
      reservationService = new VendorStockReservationService();
    });

    it('reserves tracked product stock, skips services, and blocks insufficient stock', async () => {
      prisma.vendorInventory.findUnique.mockResolvedValue({
        id: inventoryId,
        onHandQty: 10,
        reservedQty: 4,
      });

      const created = await reservationService.reserveForOrderItems(
        prisma,
        orderId,
        [
          {
            id: 'item-1',
            offeringId,
            offeringName: 'Coffee',
            offeringType: VendorOfferingType.PRODUCT,
            inventoryMode: VendorInventoryMode.FULL_INVENTORY,
            inventoryId,
            quantity: 5,
          },
          {
            id: 'item-2',
            offeringId: serviceOfferingId,
            offeringName: 'Machine Calibration',
            offeringType: VendorOfferingType.SERVICE,
            inventoryMode: VendorInventoryMode.BASIC_AVAILABILITY,
            inventoryId: null,
            quantity: 1,
          },
        ],
      );

      expect(created).toHaveLength(1);
      expect(prisma.vendorInventory.update).toHaveBeenCalledWith({
        where: { id: inventoryId },
        data: { reservedQty: 9 },
      });

      await expect(
        reservationService.reserveForOrderItems(prisma, orderId, [
          {
            id: 'item-1',
            offeringId,
            offeringName: 'Coffee',
            offeringType: VendorOfferingType.PRODUCT,
            inventoryMode: VendorInventoryMode.FULL_INVENTORY,
            inventoryId,
            quantity: 7,
          },
        ]),
      ).rejects.toThrow(ConflictException);
    });

    it('releases reservations on cancellation and prevents double release', async () => {
      prisma.vendorStockReservation.findMany
        .mockResolvedValueOnce([
          { id: 'res-1', inventoryId, quantity: 4 },
        ])
        .mockResolvedValueOnce([]);
      prisma.vendorInventory.findUnique.mockResolvedValue({
        id: inventoryId,
        reservedQty: 6,
      });

      const released = await reservationService.releaseForOrder(prisma, orderId);
      expect(released).toHaveLength(1);
      expect(prisma.vendorInventory.update).toHaveBeenCalledWith({
        where: { id: inventoryId },
        data: { reservedQty: 2 },
      });
      expect(prisma.vendorStockReservation.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            status: VendorStockReservationStatus.RELEASED,
          }),
        }),
      );

      const secondRelease = await reservationService.releaseForOrder(
        prisma,
        orderId,
      );
      expect(secondRelease).toHaveLength(0);
    });

    it('consumes stock on completion with physical onHandQty balanceAfter', async () => {
      prisma.vendorStockReservation.findMany.mockResolvedValue([
        { id: 'res-1', inventoryId, quantity: 3 },
      ]);
      prisma.vendorInventory.findUnique.mockResolvedValue({
        id: inventoryId,
        onHandQty: 10,
        reservedQty: 5,
      });

      await reservationService.consumeForOrder(prisma, {
        orderId,
        orderNumber: 'VO-20261204-ABC123',
        actorUserId: vendorAdminUser.id,
      });

      expect(prisma.vendorInventory.update).toHaveBeenCalledWith({
        where: { id: inventoryId },
        data: { onHandQty: 7, reservedQty: 2 },
      });
      expect(prisma.vendorStockMovement.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            inventoryId,
            type: VendorStockMovementType.OUT,
            qtyDelta: -3,
            balanceAfter: 7,
          }),
        }),
      );
    });
  });

  describe('VendorOrdersService', () => {
    let prisma: any;
    let ordersService: VendorOrdersService;
    let allowanceService: VendorFirstOrderAllowanceService;
    let reservationService: VendorStockReservationService;
    let notifications: any;

    beforeEach(() => {
      prisma = {
        $transaction: jest.fn((fn: (tx: any) => Promise<unknown>) => fn(prisma)),
        organization: { findUnique: jest.fn() },
        vendorAccount: { findUnique: jest.fn() },
        vendorBusinessProfile: { findFirst: jest.fn(), findUnique: jest.fn() },
        vendorLocation: { findFirst: jest.fn() },
        vendorOffering: { findFirst: jest.fn() },
        vendorBusinessPrice: { findFirst: jest.fn() },
        vendorPriceTier: { findFirst: jest.fn() },
        vendorInventory: { findFirst: jest.fn() },
        vendorOrder: {
          create: jest.fn(),
          findUnique: jest.fn(),
          findMany: jest.fn(),
          count: jest.fn(),
          update: jest.fn(),
        },
        vendorOrderStatusHistory: { create: jest.fn().mockResolvedValue({}) },
        auditLog: { create: jest.fn().mockResolvedValue({}) },
        orgStaff: { findUnique: jest.fn() },
        vendorProfileStaff: { findMany: jest.fn() },
      };
      const accessService = new VendorAccessService(prisma);
      allowanceService = new VendorFirstOrderAllowanceService(prisma);
      reservationService = new VendorStockReservationService();
      notifications = makeMockNotifications();
      ordersService = new VendorOrdersService(
        prisma,
        accessService,
        allowanceService,
        reservationService,
        notifications,
      );
    });

    it('creates an order with server-calculated negotiated pricing and rejects QUOTE_REQUIRED', async () => {
      prisma.organization.findUnique.mockResolvedValue({
        id: buyerOrgId,
        name: 'Buyer Co',
        status: 'VERIFIED',
        businessCategory: BusinessCategory.RETAIL,
        deletedAt: null,
      });
      prisma.vendorAccount.findUnique.mockResolvedValue({
        id: vendorAccountId,
        organizationId: vendorOrgId,
        status: VendorAccountStatus.APPROVED,
        allowFirstOrderWithoutRelationship: true,
        organization: {
          id: vendorOrgId,
          name: 'Vendor Co',
          businessCategory: BusinessCategory.RETAIL,
          deletedAt: null,
        },
      });
      prisma.vendorBusinessProfile.findFirst.mockResolvedValue({
        id: profileId,
        vendorAccountId,
        isActive: true,
        deletedAt: null,
      });
      jest.spyOn(allowanceService, 'checkEligibility').mockResolvedValue({
        relationship: null,
        usedFirstOrderAllowance: true,
      });
      prisma.vendorOffering.findFirst.mockResolvedValue({
        id: offeringId,
        profileId,
        vendorAccountId,
        name: 'Coffee Beans 1kg',
        type: VendorOfferingType.PRODUCT,
        sku: 'CB-1KG',
        unitOfMeasure: 'BAG',
        pricingModel: VendorPricingModel.PER_UNIT,
        basePriceMinor: 3500,
        currency: 'AUD',
        minOrderQty: 1,
        minOrderValueMinor: null,
        inventoryMode: VendorInventoryMode.BASIC_AVAILABILITY,
        status: VendorOfferingStatus.PUBLISHED,
        isActive: true,
        deletedAt: null,
      });
      prisma.vendorBusinessPrice.findFirst.mockResolvedValue({
        id: 'neg-1',
        unitPriceMinor: 2800,
      });
      prisma.vendorOrder.create.mockImplementation((args: any) =>
        Promise.resolve({ id: orderId, ...args.data, items: args.data.items.create }),
      );

      const order = await ordersService.createOrder(buyerUser, {
        vendorAccountId,
        profileId,
        items: [{ offeringId, quantity: 4 }],
      });

      expect(order.subtotalMinor).toBe(11200);
      expect(order.totalMinor).toBe(11200);
      expect(order.usedFirstOrderAllowance).toBe(true);
      expect(order.items[0].appliedPriceSource).toBe('NEGOTIATED');
      expect(order.items[0].unitPriceMinor).toBe(2800);

      prisma.vendorOffering.findFirst.mockResolvedValue({
        id: offeringId,
        name: 'Custom Fitout',
        type: VendorOfferingType.SERVICE,
        pricingModel: VendorPricingModel.QUOTE_REQUIRED,
        currency: 'AUD',
        minOrderQty: 1,
      });

      await expect(
        ordersService.createOrder(buyerUser, {
          vendorAccountId,
          profileId,
          items: [{ offeringId, quantity: 1 }],
        }),
      ).rejects.toThrow(BadRequestException);
    });

    it('blocks invalid transitions and enforces location-scoped staff isolation on orders', async () => {
      prisma.vendorBusinessProfile.findUnique.mockResolvedValue({
        id: profileId,
        deletedAt: null,
        vendorAccount: { id: vendorAccountId, organizationId: vendorOrgId },
        categories: [],
        locations: [],
      });
      prisma.vendorOrder.findUnique.mockResolvedValue({
        id: orderId,
        vendorAccountId,
        profileId,
        locationId: null,
        status: VendorOrderStatus.COMPLETED,
      });

      await expect(
        ordersService.rejectOrder(vendorAdminUser, vendorAccountId, orderId, {
          reason: 'Too late',
        }),
      ).rejects.toThrow(BadRequestException);

      const locationStaffUser = {
        id: 'loc-staff-1',
        email: 'loc@example.com',
        role: 'ORG_STAFF',
        organizationId: vendorOrgId,
        orgRole: 'ORG_STAFF',
        permissions: [],
      };
      prisma.vendorOrder.findUnique.mockResolvedValue({
        id: orderId,
        vendorAccountId,
        profileId,
        locationId: null,
        status: VendorOrderStatus.PENDING_VENDOR_ACCEPTANCE,
      });
      prisma.vendorBusinessProfile.findUnique.mockResolvedValue({
        id: profileId,
        deletedAt: null,
        vendorAccount: { id: vendorAccountId, organizationId: vendorOrgId },
        categories: [],
        locations: [],
      });
      prisma.orgStaff.findUnique.mockResolvedValue({
        id: 'org-staff-loc',
        deletedAt: null,
        permissions: [],
      });
      prisma.vendorProfileStaff.findMany.mockResolvedValue([
        { profileId, orgStaffId: 'org-staff-loc', locationId, permissions: [] },
      ]);

      await expect(
        ordersService.getVendorOrder(
          locationStaffUser,
          vendorAccountId,
          orderId,
        ),
      ).rejects.toThrow(ForbiddenException);
    });

    it('startFulfilment transitions ACCEPTED -> IN_FULFILMENT and rejects COMPLETED or cross-vendor orders', async () => {
      prisma.vendorBusinessProfile.findUnique.mockResolvedValue({
        id: profileId,
        deletedAt: null,
        vendorAccount: { id: vendorAccountId, organizationId: vendorOrgId },
        categories: [],
        locations: [],
      });
      prisma.vendorOrder.findUnique.mockResolvedValueOnce({
        id: orderId,
        vendorAccountId,
        profileId,
        locationId: null,
        status: VendorOrderStatus.ACCEPTED,
        vendorNotes: null,
      });
      prisma.vendorOrder.update.mockResolvedValueOnce({
        id: orderId,
        status: VendorOrderStatus.IN_FULFILMENT,
      });

      const res = await ordersService.startFulfilment(
        vendorAdminUser,
        vendorAccountId,
        orderId,
        { vendorNotes: 'Packing pallets' },
      );
      expect(res.status).toBe(VendorOrderStatus.IN_FULFILMENT);

      // Invalid transition from COMPLETED
      prisma.vendorOrder.findUnique.mockResolvedValueOnce({
        id: orderId,
        vendorAccountId,
        profileId,
        locationId: null,
        status: VendorOrderStatus.COMPLETED,
      });
      await expect(
        ordersService.startFulfilment(vendorAdminUser, vendorAccountId, orderId, {}),
      ).rejects.toThrow(BadRequestException);

      // Cross-vendor isolation
      prisma.vendorOrder.findUnique.mockResolvedValueOnce({
        id: orderId,
        vendorAccountId: 'other-vendor-account',
        profileId,
        locationId: null,
        status: VendorOrderStatus.ACCEPTED,
      });
      await expect(
        ordersService.startFulfilment(vendorAdminUser, vendorAccountId, orderId, {}),
      ).rejects.toThrow(ForbiddenException);
    });

    it('completeOrder transitions IN_FULFILMENT -> COMPLETED and rejects PENDING_VENDOR_ACCEPTANCE', async () => {
      prisma.vendorBusinessProfile.findUnique.mockResolvedValue({
        id: profileId,
        deletedAt: null,
        vendorAccount: { id: vendorAccountId, organizationId: vendorOrgId },
        categories: [],
        locations: [],
      });
      prisma.vendorStockReservation = {
        findMany: jest.fn().mockResolvedValue([]),
      };
      prisma.vendorOrder.findUnique.mockResolvedValueOnce({
        id: orderId,
        orderNumber: 'VO-20261211-0001',
        vendorAccountId,
        buyerOrganizationId: buyerOrgId,
        profileId,
        locationId: null,
        status: VendorOrderStatus.IN_FULFILMENT,
        vendorNotes: null,
      });
      prisma.vendorOrder.update.mockResolvedValueOnce({
        id: orderId,
        status: VendorOrderStatus.COMPLETED,
      });

      const res = await ordersService.completeOrder(
        vendorAdminUser,
        vendorAccountId,
        orderId,
        { vendorNotes: 'Delivered' },
      );
      expect(res.status).toBe(VendorOrderStatus.COMPLETED);

      // Invalid transition from PENDING_VENDOR_ACCEPTANCE
      prisma.vendorStockReservation = {
        findMany: jest.fn().mockResolvedValue([]),
      };
      prisma.vendorOrder.findUnique.mockResolvedValueOnce({
        id: orderId,
        orderNumber: 'VO-20261211-0001',
        vendorAccountId,
        buyerOrganizationId: buyerOrgId,
        profileId,
        locationId: null,
        status: VendorOrderStatus.PENDING_VENDOR_ACCEPTANCE,
      });
      await expect(
        ordersService.completeOrder(vendorAdminUser, vendorAccountId, orderId, {}),
      ).rejects.toThrow(BadRequestException);
    });

    it('updatePaymentStatus updates payment status on COMPLETED order, records audit history, and enforces transition/ownership rules', async () => {
      prisma.vendorOrderPaymentAudit = { create: jest.fn().mockResolvedValue({ id: 'audit-1' }) };
      prisma.vendorBusinessProfile.findUnique.mockResolvedValue({
        id: profileId,
        deletedAt: null,
        vendorAccount: { id: vendorAccountId, organizationId: vendorOrgId },
        categories: [],
        locations: [],
      });
      prisma.vendorOrder.findUnique.mockResolvedValueOnce({
        id: orderId,
        vendorAccountId,
        profileId,
        locationId: null,
        status: VendorOrderStatus.COMPLETED,
        paymentStatus: VendorProcurementPaymentStatus.UNPAID,
        isCreditOrder: true,
        totalMinor: 10000,
      });
      prisma.vendorOrder.update.mockResolvedValueOnce({
        id: orderId,
        status: VendorOrderStatus.COMPLETED,
        paymentStatus: VendorProcurementPaymentStatus.PARTIALLY_PAID,
        isCreditOrder: true,
        totalMinor: 10000,
      });

      const updated = await ordersService.updatePaymentStatus(
        vendorAdminUser,
        vendorAccountId,
        orderId,
        {
          paymentStatus: VendorProcurementPaymentStatus.PARTIALLY_PAID,
          reason: 'Deposit received',
        },
      );

      expect(updated.paymentStatus).toBe(VendorProcurementPaymentStatus.PARTIALLY_PAID);
      expect(updated.status).toBe(VendorOrderStatus.COMPLETED);
      expect(updated.totalMinor).toBe(10000);
      expect(prisma.vendorOrderPaymentAudit.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          orderId,
          previousPaymentStatus: VendorProcurementPaymentStatus.UNPAID,
          newPaymentStatus: VendorProcurementPaymentStatus.PARTIALLY_PAID,
          actorUserId: vendorAdminUser.id,
          reason: 'Deposit received',
        }),
      });

      // Invalid transition PAID -> OVERDUE
      prisma.vendorOrder.findUnique.mockResolvedValueOnce({
        id: orderId,
        vendorAccountId,
        profileId,
        locationId: null,
        status: VendorOrderStatus.COMPLETED,
        paymentStatus: VendorProcurementPaymentStatus.PAID,
        isCreditOrder: false,
      });
      await expect(
        ordersService.updatePaymentStatus(vendorAdminUser, vendorAccountId, orderId, {
          paymentStatus: VendorProcurementPaymentStatus.OVERDUE,
        }),
      ).rejects.toThrow(BadRequestException);

      // Cross-vendor isolation
      prisma.vendorOrder.findUnique.mockResolvedValueOnce({
        id: orderId,
        vendorAccountId: otherVendorAccountId,
        profileId,
        locationId: null,
        status: VendorOrderStatus.ACCEPTED,
        paymentStatus: VendorProcurementPaymentStatus.UNPAID,
      });
      await expect(
        ordersService.updatePaymentStatus(vendorAdminUser, vendorAccountId, orderId, {
          paymentStatus: VendorProcurementPaymentStatus.PAID,
        }),
      ).rejects.toThrow(ForbiddenException);
    });

    it('updateCreditOrder persists Credit Order designation and records audit history', async () => {
      prisma.vendorOrderPaymentAudit = { create: jest.fn().mockResolvedValue({ id: 'audit-2' }) };
      prisma.vendorBusinessProfile.findUnique.mockResolvedValue({
        id: profileId,
        deletedAt: null,
        vendorAccount: { id: vendorAccountId, organizationId: vendorOrgId },
        categories: [],
        locations: [],
      });
      prisma.vendorOrder.findUnique.mockResolvedValueOnce({
        id: orderId,
        vendorAccountId,
        profileId,
        locationId: null,
        status: VendorOrderStatus.ACCEPTED,
        paymentStatus: VendorProcurementPaymentStatus.UNPAID,
        isCreditOrder: false,
      });
      prisma.vendorOrder.update.mockResolvedValueOnce({
        id: orderId,
        isCreditOrder: true,
        paymentStatus: VendorProcurementPaymentStatus.UNPAID,
      });

      const res = await ordersService.updateCreditOrder(
        vendorAdminUser,
        vendorAccountId,
        orderId,
        { isCreditOrder: true, reason: 'Approved 30-day credit' },
      );

      expect(res.isCreditOrder).toBe(true);
      expect(prisma.vendorOrderPaymentAudit.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          orderId,
          previousIsCreditOrder: false,
          newIsCreditOrder: true,
          actorUserId: vendorAdminUser.id,
        }),
      });
    });
  });
});
