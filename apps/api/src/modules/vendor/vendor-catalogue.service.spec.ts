import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
} from '@nestjs/common';
import {
  VendorAccountStatus,
  VendorInventoryMode,
  VendorOfferingMediaType,
  VendorOfferingStatus,
  VendorOfferingType,
  VendorPriceChangeType,
  VendorPricingModel,
  VendorStockMovementType,
} from '@prisma/client';
import { VendorOfferingsService } from './services/vendor-offerings.service';
import { VendorOfferingMediaService } from './services/vendor-offering-media.service';
import { VendorPricingService } from './services/vendor-pricing.service';
import { VendorAvailabilityService } from './services/vendor-availability.service';
import { VendorInventoryService } from './services/vendor-inventory.service';
import { VendorStockMovementService } from './services/vendor-stock-movement.service';
import { VendorPriceHistoryService } from './services/vendor-price-history.service';
import { VendorAccessService } from './services/vendor-access.service';

describe('Vendor Phase 2 — Catalogue, Pricing, Availability & Inventory', () => {
  const orgId = '11111111-1111-4111-8111-111111111111';
  const buyerOrgId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const vendorAccountId = '22222222-2222-4222-8222-222222222222';
  const profileId = '33333333-3333-4333-8333-333333333333';
  const locationId = '44444444-4444-4444-8444-444444444444';
  const otherLocationId = '55555555-5555-4555-8555-555555555555';
  const offeringId = '66666666-6666-4666-8666-666666666666';
  const inventoryId = '77777777-7777-4777-8777-777777777777';
  const userId = '88888888-8888-4888-8888-888888888888';

  const adminUser = {
    id: userId,
    email: 'vendor-admin@example.com',
    role: 'ORG_STAFF',
    organizationId: orgId,
    orgRole: 'ADMIN',
    permissions: ['*'],
  };

  const makeMockAccessService = (overrides: Record<string, any> = {}) =>
    ({
      assertProfileOwnedByOrg: jest.fn().mockResolvedValue({
        id: profileId,
        vendorAccountId,
        vendorAccount: {
          id: vendorAccountId,
          organizationId: orgId,
          status: VendorAccountStatus.APPROVED,
        },
      }),
      getStaffScopeForProfile: jest.fn().mockResolvedValue({
        isOrgAdmin: true,
        isProfileWide: true,
        locationIds: [],
      }),
      assertStaffHasProfileAccess: jest.fn().mockResolvedValue({
        isOrgAdmin: true,
        isProfileWide: true,
        locationIds: [],
      }),
      ...overrides,
    }) as unknown as VendorAccessService;

  describe('VendorOfferingsService', () => {
    let prisma: any;
    let priceHistoryService: VendorPriceHistoryService;
    let accessService: VendorAccessService;
    let service: VendorOfferingsService;

    beforeEach(() => {
      prisma = {
        $transaction: jest.fn((fn: (tx: any) => Promise<unknown>) => fn(prisma)),
        vendorOffering: {
          findFirst: jest.fn(),
          findUnique: jest.fn(),
          findMany: jest.fn(),
          count: jest.fn(),
          create: jest.fn(),
          update: jest.fn(),
        },
        vendorCategory: {
          findUnique: jest.fn(),
        },
        vendorPriceHistory: {
          create: jest.fn().mockResolvedValue({ id: 'ph-1' }),
        },
      };
      priceHistoryService = new VendorPriceHistoryService(prisma);
      accessService = makeMockAccessService();
      service = new VendorOfferingsService(prisma, accessService, priceHistoryService);
    });

    it('creates a DRAFT product offering and records initial price history', async () => {
      prisma.vendorOffering.findFirst.mockResolvedValue(null);
      prisma.vendorOffering.create.mockResolvedValue({
        id: offeringId,
        profileId,
        vendorAccountId,
        type: VendorOfferingType.PRODUCT,
        status: VendorOfferingStatus.DRAFT,
        pricingModel: VendorPricingModel.FIXED,
        basePriceMinor: 2500,
        currency: 'AUD',
      });

      const created = await service.createOffering(profileId, adminUser, {
        type: VendorOfferingType.PRODUCT,
        name: 'Commercial Espresso Machine',
        sku: 'ESP-100',
        pricingModel: VendorPricingModel.FIXED,
        basePriceMinor: 2500,
      });

      expect(created.id).toBe(offeringId);
      expect(prisma.vendorOffering.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            profileId,
            vendorAccountId,
            status: VendorOfferingStatus.DRAFT,
            basePriceMinor: 2500,
          }),
        }),
      );
      expect(prisma.vendorPriceHistory.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            offeringId,
            changeType: VendorPriceChangeType.BASE_PRICE,
            basePriceMinor: 2500,
          }),
        }),
      );
    });

    it('rejects incompatible PRODUCT + HOURLY pricing model', async () => {
      await expect(
        service.createOffering(profileId, adminUser, {
          type: VendorOfferingType.PRODUCT,
          name: 'Espresso Machine',
          pricingModel: VendorPricingModel.HOURLY,
          basePriceMinor: 12000,
        }),
      ).rejects.toThrow(BadRequestException);
    });

    it('blocks publishOffering when VendorAccount is not APPROVED', async () => {
      prisma.vendorOffering.findUnique.mockResolvedValue({
        id: offeringId,
        profileId,
        vendorAccountId,
        status: VendorOfferingStatus.DRAFT,
        deletedAt: null,
        pricingModel: VendorPricingModel.FIXED,
        basePriceMinor: 1500,
        priceTiers: [],
        vendorAccount: {
          id: vendorAccountId,
          organizationId: orgId,
          status: VendorAccountStatus.PENDING_REVIEW,
        },
      });

      await expect(service.publishOffering(offeringId, adminUser)).rejects.toThrow(
        ForbiddenException,
      );
    });

    it('publishes, archives, and soft-deletes an offering cleanly', async () => {
      const baseOffering = {
        id: offeringId,
        profileId,
        vendorAccountId,
        status: VendorOfferingStatus.DRAFT,
        isActive: true,
        deletedAt: null,
        pricingModel: VendorPricingModel.FIXED,
        basePriceMinor: 1500,
        priceTiers: [],
        vendorAccount: {
          id: vendorAccountId,
          organizationId: orgId,
          status: VendorAccountStatus.APPROVED,
        },
      };
      prisma.vendorOffering.findUnique.mockResolvedValue(baseOffering);
      prisma.vendorOffering.update
        .mockResolvedValueOnce({ ...baseOffering, status: VendorOfferingStatus.ACTIVE })
        .mockResolvedValueOnce({
          ...baseOffering,
          status: VendorOfferingStatus.ARCHIVED,
          isActive: false,
        })
        .mockResolvedValueOnce({
          ...baseOffering,
          deletedAt: new Date(),
          isActive: false,
        });

      const published = await service.publishOffering(offeringId, adminUser);
      expect(published.status).toBe(VendorOfferingStatus.ACTIVE);

      const archived = await service.archiveOffering(offeringId, adminUser);
      expect(archived.status).toBe(VendorOfferingStatus.ARCHIVED);
      expect(archived.isActive).toBe(false);

      const deleted = await service.softDeleteOffering(offeringId, adminUser);
      expect(deleted.isActive).toBe(false);
      expect(deleted.deletedAt).toBeInstanceOf(Date);
    });
  });

  describe('VendorOfferingMediaService', () => {
    it('rolls back R2 uploaded object if database insert fails', async () => {
      const prisma: any = {
        vendorOfferingMedia: {
          count: jest.fn().mockResolvedValue(0),
          aggregate: jest.fn().mockResolvedValue({ _max: { displayOrder: 0 } }),
          create: jest.fn().mockRejectedValue(new Error('DB write error')),
        },
      };
      const storage: any = {
        uploadVendorOfferingMedia: jest.fn().mockResolvedValue({
          key: 'vendor/offering/img.png',
          url: 'https://cdn.example.com/vendor/offering/img.png',
          mimeType: 'image/png',
          sizeBytes: 1024,
        }),
        deleteObjectByKey: jest.fn().mockResolvedValue(undefined),
      };
      const offeringsService: any = {
        assertOfferingAccess: jest.fn().mockResolvedValue({
          offering: {
            id: offeringId,
            vendorAccountId,
          },
          scope: { isOrgAdmin: true, isProfileWide: true, locationIds: [] },
        }),
      };

      const mediaService = new VendorOfferingMediaService(
        prisma,
        storage,
        offeringsService,
      );

      await expect(
        mediaService.uploadMedia(
          offeringId,
          adminUser,
          {
            originalname: 'img.png',
            mimetype: 'image/png',
            size: 1024,
            buffer: Buffer.from('png'),
          } as any,
          VendorOfferingMediaType.IMAGE,
        ),
      ).rejects.toThrow('DB write error');

      expect(storage.deleteObjectByKey).toHaveBeenCalledWith('vendor/offering/img.png');
    });
  });

  describe('VendorPricingService', () => {
    let prisma: any;
    let service: VendorPricingService;

    beforeEach(() => {
      prisma = {
        $transaction: jest.fn((fn: (tx: any) => Promise<unknown>) => fn(prisma)),
        vendorOffering: {
          update: jest.fn(),
        },
        vendorPriceTier: {
          deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
          create: jest
            .fn()
            .mockResolvedValueOnce({ id: 't1', minQty: 1, maxQty: 9, unitPriceMinor: 1000 })
            .mockResolvedValueOnce({ id: 't2', minQty: 10, maxQty: null, unitPriceMinor: 850 }),
          createMany: jest.fn().mockResolvedValue({ count: 2 }),
          findMany: jest.fn().mockResolvedValue([]),
        },
        vendorBusinessPrice: {
          findFirst: jest.fn(),
          findUnique: jest.fn(),
          create: jest.fn(),
          update: jest.fn(),
        },
        vendorPriceHistory: {
          create: jest.fn().mockResolvedValue({ id: 'ph-1' }),
        },
        organization: {
          findUnique: jest.fn(),
        },
      };
      const offeringsService: any = {
        assertOfferingAccess: jest.fn().mockResolvedValue({
          offering: {
            id: offeringId,
            vendorAccountId,
            type: VendorOfferingType.PRODUCT,
            pricingModel: VendorPricingModel.PER_UNIT,
            basePriceMinor: 5000,
            currency: 'AUD',
          },
          scope: { isOrgAdmin: true, isProfileWide: true, locationIds: [] },
        }),
      };
      const priceHistoryService = new VendorPriceHistoryService(prisma);
      service = new VendorPricingService(prisma, offeringsService, priceHistoryService);
    });

    it('rejects overlapping bulk price tiers', async () => {
      await expect(
        service.replacePriceTiers(offeringId, adminUser, {
          tiers: [
            { minQty: 1, maxQty: 10, unitPriceMinor: 1000 },
            { minQty: 10, maxQty: 20, unitPriceMinor: 900 },
          ],
        }),
      ).rejects.toThrow(ConflictException);
    });

    it('replaces valid bulk price tiers and records price history', async () => {
      const result = await service.replacePriceTiers(offeringId, adminUser, {
        tiers: [
          { minQty: 1, maxQty: 9, unitPriceMinor: 1000 },
          { minQty: 10, maxQty: null, unitPriceMinor: 850 },
        ],
        reason: 'Q1 bulk schedule',
      });

      expect(result).toHaveLength(2);
      expect(prisma.vendorPriceHistory.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            offeringId,
            changeType: VendorPriceChangeType.TIER_UPDATE,
            reason: 'Q1 bulk schedule',
          }),
        }),
      );
    });

    it('rejects negotiated price when effectiveTo <= effectiveFrom or overlapping', async () => {
      await expect(
        service.createNegotiatedPrice(offeringId, adminUser, {
          buyerOrganizationId: buyerOrgId,
          unitPriceMinor: 4200,
          effectiveFrom: '2026-12-10T00:00:00Z',
          effectiveTo: '2026-12-10T00:00:00Z',
        }),
      ).rejects.toThrow(BadRequestException);

      prisma.organization.findUnique.mockResolvedValue({ id: buyerOrgId });
      prisma.vendorBusinessPrice.findFirst.mockResolvedValue({ id: 'bp-existing' });

      await expect(
        service.createNegotiatedPrice(offeringId, adminUser, {
          buyerOrganizationId: buyerOrgId,
          unitPriceMinor: 4200,
          effectiveFrom: '2026-12-10T00:00:00Z',
          effectiveTo: '2026-12-31T00:00:00Z',
        }),
      ).rejects.toThrow(ConflictException);
    });
  });

  describe('VendorAvailabilityService', () => {
    let prisma: any;
    let accessService: VendorAccessService;
    let service: VendorAvailabilityService;

    beforeEach(() => {
      prisma = {
        $transaction: jest.fn((fn: (tx: any) => Promise<unknown>) => fn(prisma)),
        vendorOffering: {
          findUnique: jest.fn().mockResolvedValue({
            id: offeringId,
            profileId,
            vendorAccountId,
            deletedAt: null,
            profile: {
              vendorAccount: {
                id: vendorAccountId,
                organizationId: orgId,
                organization: { timezone: 'Australia/Brisbane' },
              },
            },
          }),
        },
        vendorLocation: {
          findFirst: jest.fn().mockResolvedValue({
            id: locationId,
            timezone: 'Australia/Melbourne',
          }),
        },
        vendorAvailability: {
          findMany: jest.fn(),
          findFirst: jest.fn(),
          findUnique: jest.fn(),
          create: jest.fn(),
          update: jest.fn(),
        },
      };
      accessService = makeMockAccessService();
      service = new VendorAvailabilityService(prisma, accessService);
    });

    it('resolves timezone with location > organization > Australia/Sydney fallback', () => {
      expect(service.resolveTimezone('Australia/Perth', 'Australia/Brisbane')).toBe(
        'Australia/Perth',
      );
      expect(service.resolveTimezone(null, 'Australia/Brisbane')).toBe(
        'Australia/Brisbane',
      );
      expect(service.resolveTimezone(null, null)).toBe('Australia/Sydney');
    });

    it('rejects slot with endTime <= startTime or overlapping slot', async () => {
      await expect(
        service.createSlot(offeringId, adminUser, {
          dayOfWeek: 1,
          startTime: '17:00',
          endTime: '09:00',
        }),
      ).rejects.toThrow(BadRequestException);

      prisma.vendorAvailability.findFirst.mockResolvedValue({ id: 'slot-1' });
      await expect(
        service.createSlot(offeringId, adminUser, {
          locationId,
          dayOfWeek: 1,
          startTime: '09:00',
          endTime: '12:00',
        }),
      ).rejects.toThrow(ConflictException);
    });
  });

  describe('VendorInventoryService & VendorStockMovementService', () => {
    let prisma: any;
    let accessService: VendorAccessService;
    let inventoryService: VendorInventoryService;
    let movementService: VendorStockMovementService;

    beforeEach(() => {
      prisma = {
        $transaction: jest.fn((fn: (tx: any) => Promise<unknown>) => fn(prisma)),
        $queryRaw: jest.fn(),
        vendorOffering: {
          findUnique: jest.fn().mockResolvedValue({
            id: offeringId,
            profileId,
            vendorAccountId,
            deletedAt: null,
            inventoryMode: VendorInventoryMode.FULL_INVENTORY,
            unitOfMeasure: 'CARTON',
          }),
        },
        vendorInventory: {
          findUnique: jest.fn(),
          findFirst: jest.fn(),
          findMany: jest.fn(),
          create: jest.fn(),
          update: jest.fn(),
        },
        vendorStockMovement: {
          create: jest.fn().mockResolvedValue({ id: 'mov-1' }),
          findMany: jest.fn(),
          count: jest.fn(),
        },
      };
      accessService = makeMockAccessService();
      inventoryService = new VendorInventoryService(prisma, accessService);
      movementService = new VendorStockMovementService(prisma, accessService);
    });

    it('adjusts stock with FOR UPDATE lock, computes derived quantities, and writes movement', async () => {
      prisma.vendorInventory.findUnique.mockResolvedValue({
        id: inventoryId,
        offeringId,
        locationId,
        onHandQty: 20,
        reservedQty: 0,
        lowStockThreshold: 15,
        offering: { id: offeringId, profileId, vendorAccountId },
      });
      prisma.$queryRaw.mockResolvedValue([
        { id: inventoryId, onHandQty: 20, reservedQty: 0 },
      ]);
      prisma.vendorInventory.update.mockResolvedValue({
        id: inventoryId,
        offeringId,
        locationId,
        onHandQty: 12,
        reservedQty: 0,
        lowStockThreshold: 15,
      });

      const updated = await inventoryService.adjustStock(inventoryId, adminUser, {
        type: VendorStockMovementType.OUT,
        qtyDelta: -8,
        reason: 'Damaged cartons',
      });

      expect(prisma.$queryRaw).toHaveBeenCalled();
      expect(updated.onHandQty).toBe(12);
      expect(updated.availableQty).toBe(12);
      expect(updated.isLowStock).toBe(true);
      expect(updated.isOutOfStock).toBe(false);
      expect(prisma.vendorStockMovement.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            inventoryId,
            type: VendorStockMovementType.OUT,
            qtyDelta: -8,
            balanceAfter: 12,
          }),
        }),
      );
    });

    it('rejects adjustment resulting in negative onHandQty', async () => {
      prisma.vendorInventory.findUnique.mockResolvedValue({
        id: inventoryId,
        offeringId,
        locationId,
        onHandQty: 5,
        reservedQty: 0,
        lowStockThreshold: 2,
        offering: { id: offeringId, profileId, vendorAccountId },
      });
      prisma.$queryRaw.mockResolvedValue([
        { id: inventoryId, onHandQty: 5, reservedQty: 0 },
      ]);

      await expect(
        inventoryService.adjustStock(inventoryId, adminUser, {
          type: VendorStockMovementType.OUT,
          qtyDelta: -10,
          reason: 'Over-deduction',
        }),
      ).rejects.toThrow(BadRequestException);
    });

    it('enforces real VendorAccessService authorization on stock movements across all scopes', async () => {
      const restrictedUser = {
        id: '99999999-9999-4999-8999-999999999999',
        email: 'staff@example.com',
        role: 'ORG_STAFF',
        organizationId: orgId,
        orgRole: 'ORG_STAFF',
        permissions: [],
      };
      const otherProfileId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
      const otherOrgId = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';

      const realPrisma: any = {
        vendorInventory: {
          findUnique: jest.fn(),
        },
        vendorStockMovement: {
          findMany: jest.fn().mockResolvedValue([{ id: 'mov-1', qtyDelta: 5 }]),
          count: jest.fn().mockResolvedValue(1),
        },
        vendorBusinessProfile: {
          findUnique: jest.fn().mockResolvedValue({
            id: profileId,
            deletedAt: null,
            vendorAccount: { id: vendorAccountId, organizationId: orgId },
            categories: [],
            locations: [],
          }),
        },
        orgStaff: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'org-staff-1',
            deletedAt: null,
            permissions: [],
          }),
        },
        vendorProfileStaff: {
          findMany: jest.fn(),
        },
      };

      const realAccessService = new VendorAccessService(realPrisma);
      const realMovementService = new VendorStockMovementService(
        realPrisma,
        realAccessService,
      );

      // 1. Profile-wide staff can read global inventory movements (locationId = null)
      realPrisma.vendorInventory.findUnique.mockResolvedValue({
        id: inventoryId,
        offeringId,
        locationId: null,
        offering: { id: offeringId, profileId, deletedAt: null },
      });
      realPrisma.vendorProfileStaff.findMany.mockResolvedValue([
        { profileId, orgStaffId: 'org-staff-1', locationId: null, permissions: [] },
      ]);
      const globalResult = await realMovementService.listMovements(
        inventoryId,
        restrictedUser,
      );
      expect(globalResult.items).toHaveLength(1);

      // 2. Profile-wide staff can read location-specific inventory movements
      realPrisma.vendorInventory.findUnique.mockResolvedValue({
        id: inventoryId,
        offeringId,
        locationId,
        offering: { id: offeringId, profileId, deletedAt: null },
      });
      const profileLocResult = await realMovementService.listMovements(
        inventoryId,
        restrictedUser,
      );
      expect(profileLocResult.items).toHaveLength(1);

      // 3. Location-scoped staff can read movements for their assigned location
      realPrisma.vendorProfileStaff.findMany.mockResolvedValue([
        { profileId, orgStaffId: 'org-staff-1', locationId, permissions: [] },
      ]);
      const assignedLocResult = await realMovementService.listMovements(
        inventoryId,
        restrictedUser,
      );
      expect(assignedLocResult.items).toHaveLength(1);

      // 4. Location-scoped staff are denied access to global inventory movements (locationId = null)
      realPrisma.vendorInventory.findUnique.mockResolvedValue({
        id: inventoryId,
        offeringId,
        locationId: null,
        offering: { id: offeringId, profileId, deletedAt: null },
      });
      await expect(
        realMovementService.listMovements(inventoryId, restrictedUser),
      ).rejects.toThrow(ForbiddenException);

      // 5. Location-scoped staff are denied access to another unassigned location
      realPrisma.vendorInventory.findUnique.mockResolvedValue({
        id: inventoryId,
        offeringId,
        locationId: otherLocationId,
        offering: { id: offeringId, profileId, deletedAt: null },
      });
      await expect(
        realMovementService.listMovements(inventoryId, restrictedUser),
      ).rejects.toThrow(ForbiddenException);

      // 6. Staff cannot access another profile's inventory movements
      realPrisma.vendorInventory.findUnique.mockResolvedValue({
        id: inventoryId,
        offeringId,
        locationId,
        offering: { id: offeringId, profileId: otherProfileId, deletedAt: null },
      });
      realPrisma.vendorBusinessProfile.findUnique.mockResolvedValueOnce({
        id: otherProfileId,
        deletedAt: null,
        vendorAccount: { id: vendorAccountId, organizationId: orgId },
        categories: [],
        locations: [],
      });
      realPrisma.vendorProfileStaff.findMany.mockResolvedValueOnce([]);
      await expect(
        realMovementService.listMovements(inventoryId, restrictedUser),
      ).rejects.toThrow(ForbiddenException);

      // 7. Cross-organization isolation remains intact
      realPrisma.vendorBusinessProfile.findUnique.mockResolvedValueOnce({
        id: otherProfileId,
        deletedAt: null,
        vendorAccount: { id: 'other-va', organizationId: otherOrgId },
        categories: [],
        locations: [],
      });
      await expect(
        realMovementService.listMovements(inventoryId, restrictedUser),
      ).rejects.toThrow(ForbiddenException);
    });
  });
});
