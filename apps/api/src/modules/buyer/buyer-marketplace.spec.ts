import {
  ConflictException,
  ForbiddenException,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import {
  BusinessCategory,
  BusinessVerificationStatus,
  OrgStatus,
  OrgType,
  UserRole,
  VendorAccountStatus,
  VendorInventoryMode,
  VendorOfferingStatus,
  VendorPricingModel,
} from '@prisma/client';
import { BuyerAccessGuard } from './guards/buyer-access.guard';
import {
  BUYER_PERMISSIONS,
  BuyerAccessContext,
  BuyerAccessService,
} from './services/buyer-access.service';
import { BuyerMarketplaceService } from './services/buyer-marketplace.service';
import { VendorAccountGuard } from '../vendor/guards/vendor-account.guard';

describe('Buyer Marketplace Phase 1 & 2', () => {
  const buyerUser: any = {
    id: 'user-buyer-1',
    email: 'buyer@jesmond.demo',
    role: UserRole.ORG_STAFF,
    organizationId: 'org-buyer-1',
    orgType: OrgType.RETAIL,
    orgRole: 'ORG_STAFF',
    permissions: [
      BUYER_PERMISSIONS.MARKETPLACE_VIEW,
      BUYER_PERMISSIONS.SAVED_SUPPLIERS_MANAGE,
    ],
    retailBranchId: 'branch-1',
    branchIds: ['branch-1'],
  };

  const buyerCtx: BuyerAccessContext = {
    userId: 'user-buyer-1',
    email: 'buyer@jesmond.demo',
    organizationId: 'org-buyer-1',
    organizationName: 'Buyer Hospitality Pty Ltd',
    organizationAbn: '11 222 333 444',
    orgType: 'RETAIL',
    businessCategory: BusinessCategory.RETAIL,
    orgRole: 'ORG_STAFF',
    retailBranchId: 'branch-1',
    branchIds: ['branch-1'],
    permissions: [
      BUYER_PERMISSIONS.MARKETPLACE_VIEW,
      BUYER_PERMISSIONS.SAVED_SUPPLIERS_MANAGE,
    ],
    eligibility: {
      isEligible: true,
      canDiscoverSuppliers: true,
      canSubmitRfqAndProcure: true,
      orgStatus: OrgStatus.VERIFIED,
      verificationStatus: BusinessVerificationStatus.VERIFIED,
      ineligibleReason: null,
    },
  };

  function makePrisma(overrides: Record<string, any> = {}) {
    return {
      orgStaff: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'staff-1',
          role: UserRole.ORG_STAFF,
          permissions: [
            BUYER_PERMISSIONS.MARKETPLACE_VIEW,
            BUYER_PERMISSIONS.SAVED_SUPPLIERS_MANAGE,
          ],
          retailBranchId: 'branch-1',
        }),
      },
      organization: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'org-buyer-1',
          name: 'Buyer Hospitality Pty Ltd',
          abn: '11 222 333 444',
          type: OrgType.RETAIL,
          status: OrgStatus.VERIFIED,
          businessCategory: BusinessCategory.RETAIL,
          deletedAt: null,
          profileCompletion: {
            overallStatus: BusinessVerificationStatus.VERIFIED,
            isCompleted: true,
          },
          vendorAccount: null,
        }),
      },
      vendorAccount: {
        findUnique: jest.fn().mockResolvedValue(null),
      },
      vendorBusinessProfile: {
        count: jest.fn().mockResolvedValue(0),
        findMany: jest.fn().mockResolvedValue([]),
        findFirst: jest.fn().mockResolvedValue(null),
      },
      vendorOffering: {
        count: jest.fn().mockResolvedValue(0),
        findMany: jest.fn().mockResolvedValue([]),
        findFirst: jest.fn().mockResolvedValue(null),
      },
      vendorCategory: {
        findMany: jest.fn().mockResolvedValue([]),
      },
      vendorLocation: {
        findMany: jest.fn().mockResolvedValue([]),
      },
      buyerSavedSupplier: {
        count: jest.fn().mockResolvedValue(0),
        findMany: jest.fn().mockResolvedValue([]),
        findUnique: jest.fn().mockResolvedValue(null),
        findFirst: jest.fn().mockResolvedValue(null),
        create: jest.fn(),
        delete: jest.fn(),
      },
      ...overrides,
    } as any;
  }

  describe('Phase 1 — Buyer Access & Isolation', () => {
    it('1. allows eligible buyer organization with active OrgStaff membership', async () => {
      const prisma = makePrisma();
      const access = new BuyerAccessService(prisma);
      const ctx = await access.resolveBuyerContext(buyerUser, {
        requiredPermission: BUYER_PERMISSIONS.MARKETPLACE_VIEW,
      });
      expect(ctx.eligibility.isEligible).toBe(true);
      expect(ctx.eligibility.canDiscoverSuppliers).toBe(true);
      expect(ctx.organizationId).toBe('org-buyer-1');
    });

    it('2. denies ineligible organizations (PENDING, SUSPENDED, REJECTED, RENTALS)', async () => {
      for (const badCase of [
        { status: OrgStatus.PENDING, businessCategory: BusinessCategory.RETAIL },
        { status: OrgStatus.SUSPENDED, businessCategory: BusinessCategory.RETAIL },
        { status: OrgStatus.REJECTED, businessCategory: BusinessCategory.RETAIL },
        { status: OrgStatus.VERIFIED, businessCategory: BusinessCategory.RENTALS },
      ]) {
        const prisma = makePrisma();
        prisma.organization.findUnique.mockResolvedValue({
          id: 'org-buyer-1',
          name: 'Test Org',
          abn: null,
          type: OrgType.RETAIL,
          status: badCase.status,
          businessCategory: badCase.businessCategory,
          deletedAt: null,
          profileCompletion: null,
          vendorAccount: null,
        });
        const access = new BuyerAccessService(prisma);

        await expect(
          access.resolveBuyerContext(buyerUser, {
            requiredPermission: BUYER_PERMISSIONS.MARKETPLACE_VIEW,
          }),
        ).rejects.toThrow(ForbiddenException);

        // AllowIneligibleBuyerRead still returns structured onboarding status
        const me = await access.resolveBuyerContext(buyerUser, {
          allowIneligible: true,
        });
        expect(me.eligibility.isEligible).toBe(false);
        expect(me.eligibility.canDiscoverSuppliers).toBe(false);
        expect(me.eligibility.ineligibleReason).toBeTruthy();
      }
    });

    it('3. denies anonymous access (401 Unauthorized)', async () => {
      const prisma = makePrisma();
      const access = new BuyerAccessService(prisma);
      await expect(access.resolveBuyerContext(undefined)).rejects.toThrow(
        UnauthorizedException,
      );
    });

    it('4. blocks vendor-only non-owner employee without explicit buyer permission', async () => {
      const prisma = makePrisma();
      prisma.orgStaff.findFirst.mockResolvedValue({
        id: 'staff-ve',
        role: UserRole.ORG_STAFF,
        permissions: ['vendor.orders.view'],
        retailBranchId: null,
      });
      prisma.organization.findUnique.mockResolvedValue({
        id: 'org-vendor-1',
        name: 'Vendor Only Org',
        abn: null,
        type: OrgType.RETAIL,
        status: OrgStatus.VERIFIED,
        businessCategory: BusinessCategory.RETAIL,
        deletedAt: null,
        profileCompletion: {
          overallStatus: BusinessVerificationStatus.VERIFIED,
          isCompleted: true,
        },
        vendorAccount: {
          id: 'va-1',
          employees: [{ id: 've-1', isOwner: false }],
        },
      });
      const access = new BuyerAccessService(prisma);
      await expect(
        access.resolveBuyerContext(buyerUser, {
          requiredPermission: BUYER_PERMISSIONS.MARKETPLACE_VIEW,
        }),
      ).rejects.toThrow(ForbiddenException);
    });

    it('5. blocks buyer-only user from accessing Vendor routes via VendorAccountGuard', async () => {
      const prisma = makePrisma();
      const reflector = new Reflector();
      const guard = new VendorAccountGuard(reflector, prisma);
      const mockExecContext: any = {
        getHandler: () => ({}),
        getClass: () => ({}),
        switchToHttp: () => ({
          getRequest: () => ({
            user: buyerUser,
            method: 'GET',
          }),
        }),
      };

      await expect(guard.canActivate(mockExecContext)).rejects.toThrow(
        NotFoundException,
      );
    });

    it('6. enforces active OrgStaff organization membership isolation', async () => {
      const prisma = makePrisma();
      prisma.orgStaff.findFirst.mockResolvedValue(null);
      const access = new BuyerAccessService(prisma);
      await expect(access.resolveBuyerContext(buyerUser)).rejects.toThrow(
        ForbiddenException,
      );
    });

    it('16. enforces branch-level access when a mismatched X-Branch-Id is requested', async () => {
      const prisma = makePrisma();
      const access = new BuyerAccessService(prisma);
      const guard = new BuyerAccessGuard(new Reflector(), access);

      const mockExecContext: any = {
        getHandler: () => ({}),
        getClass: () => ({}),
        switchToHttp: () => ({
          getRequest: () => ({
            user: buyerUser,
            headers: { 'x-branch-id': 'branch-other' },
            query: {},
          }),
        }),
      };

      await expect(guard.canActivate(mockExecContext)).rejects.toThrow(
        ForbiddenException,
      );
    });
  });

  describe('Phase 2 — Supplier Discovery, Catalogue & Saved Suppliers', () => {
    it('7, 10, 11, 12. filters eligible published suppliers with search, category/location filters, and pagination', async () => {
      const prisma = makePrisma();
      prisma.vendorBusinessProfile.count.mockResolvedValue(15);
      prisma.vendorBusinessProfile.findMany.mockResolvedValue([
        {
          id: 'prof-1',
          vendorAccountId: 'va-1',
          name: 'Sydney Coffee Roasters',
          slug: 'sydney-coffee-roasters',
          description: 'Specialty B2B coffee beans',
          logoUrl: 'https://cdn.example.com/logo.png',
          fulfilmentOptions: ['VENDOR_DELIVERY'],
          vendorAccount: {
            id: 'va-1',
            status: VendorAccountStatus.APPROVED,
            organization: {
              id: 'org-v1',
              name: 'Sydney Coffee Roasters Pty Ltd',
              abn: '12 345 678 901',
              profileCompletion: {
                overallStatus: BusinessVerificationStatus.VERIFIED,
                isCompleted: true,
              },
            },
          },
          locations: [
            {
              id: 'loc-1',
              name: 'Alexandria Roastery',
              postcode: '2015',
              isPrimary: true,
              state: {
                id: 'state-nsw',
                code: 'NSW',
                name: 'New South Wales',
                country: { id: 'country-au', isoCode: 'AU', name: 'Australia' },
              },
              city: { id: 'city-syd', name: 'Sydney' },
              suburb: { id: 'sub-alex', name: 'Alexandria' },
            },
          ],
          categories: [
            { category: { id: 'cat-1', name: 'Beverages', slug: 'beverages' } },
          ],
          _count: { offerings: 4 },
          offerings: [],
        },
      ]);
      prisma.buyerSavedSupplier.findMany.mockResolvedValue([
        { vendorAccountId: 'va-1' },
      ]);

      const service = new BuyerMarketplaceService(prisma);
      const res = await service.discoverSuppliers(buyerCtx, {
        search: 'coffee',
        categoryId: 'cat-1',
        countryId: 'country-au',
        stateId: 'state-nsw',
        cityId: 'city-syd',
        suburbId: 'sub-alex',
        verificationStatus: 'VERIFIED',
        availability: 'AVAILABLE',
        minPriceMinor: 1000,
        maxPriceMinor: 5000,
        page: 2,
        limit: 10,
      });

      expect(res.items).toHaveLength(1);
      expect(res.items[0].name).toBe('Sydney Coffee Roasters');
      expect(res.items[0].isSaved).toBe(true);
      expect(res.items[0].publishedOfferingsCount).toBe(4);
      expect(res.pagination).toEqual({
        page: 2,
        limit: 10,
        total: 15,
        totalPages: 2,
      });

      expect(prisma.vendorBusinessProfile.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          skip: 10,
          take: 10,
        }),
      );
    });

    it('8. excludes inactive or unapproved suppliers from profile & catalogue view', async () => {
      const prisma = makePrisma();
      prisma.vendorBusinessProfile.findFirst.mockResolvedValue(null);
      const service = new BuyerMarketplaceService(prisma);

      await expect(
        service.getSupplierProfile(buyerCtx, 'va-inactive'),
      ).rejects.toThrow(NotFoundException);
    });

    it('9. excludes unpublished (DRAFT/ARCHIVED) offerings from offering detail view', async () => {
      const prisma = makePrisma();
      prisma.vendorBusinessProfile.findFirst.mockResolvedValue({
        id: 'prof-1',
        vendorAccountId: 'va-1',
        name: 'Approved Supplier',
        slug: 'approved',
        description: null,
        logoUrl: null,
        fulfilmentOptions: [],
        vendorAccount: {
          id: 'va-1',
          status: VendorAccountStatus.APPROVED,
          organization: { id: 'org-v1', name: 'Approved Org', abn: null, profileCompletion: null },
        },
        locations: [],
        categories: [],
      });
      prisma.vendorOffering.findFirst.mockResolvedValue(null);

      const service = new BuyerMarketplaceService(prisma);
      await expect(
        service.getSupplierOfferingDetail(buyerCtx, 'prof-1', 'off-draft'),
      ).rejects.toThrow(NotFoundException);
      expect(prisma.vendorOffering.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            status: VendorOfferingStatus.PUBLISHED,
            isActive: true,
            deletedAt: null,
          }),
        }),
      );
    });

    it('13, 14, 15. creates saved supplier, prevents duplicates, and isolates across organizations', async () => {
      const prisma = makePrisma();
      prisma.vendorBusinessProfile.findFirst.mockResolvedValue({
        id: 'prof-1',
        vendorAccountId: 'va-1',
        name: 'Approved Supplier',
      });
      prisma.buyerSavedSupplier.findUnique.mockResolvedValueOnce(null);
      prisma.buyerSavedSupplier.create.mockResolvedValue({
        id: 'saved-1',
        buyerOrganizationId: 'org-buyer-1',
        vendorAccountId: 'va-1',
        profileId: 'prof-1',
        notes: 'Preferred',
        createdAt: new Date('2026-12-09T00:00:00Z'),
      });

      const service = new BuyerMarketplaceService(prisma);
      const saved = await service.saveSupplier(buyerCtx, {
        vendorAccountId: 'va-1',
        notes: 'Preferred',
      });
      expect(saved.buyerOrganizationId).toBe('org-buyer-1');

      // Duplicate prevention
      prisma.buyerSavedSupplier.findUnique.mockResolvedValueOnce({ id: 'saved-1' });
      await expect(
        service.saveSupplier(buyerCtx, { vendorAccountId: 'va-1' }),
      ).rejects.toThrow(ConflictException);

      // Cross-organization removal denied (not found for org-buyer-2)
      const otherBuyerCtx = { ...buyerCtx, organizationId: 'org-buyer-2' };
      prisma.buyerSavedSupplier.findFirst.mockResolvedValueOnce(null);
      await expect(
        service.removeSavedSupplier(otherBuyerCtx, 'va-1'),
      ).rejects.toThrow(NotFoundException);
    });
  });
});
