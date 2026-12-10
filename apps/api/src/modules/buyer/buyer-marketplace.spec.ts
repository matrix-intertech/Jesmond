import {
  ConflictException,
  ForbiddenException,
  HttpException,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { validateSync } from 'class-validator';
import { plainToInstance } from 'class-transformer';
import {
  BusinessCategory,
  BusinessVerificationStatus,
  OrgStatus,
  OrgType,
  UserRole,
  VendorAccountStatus,
  VendorEmployeeStatus,
  VendorInventoryMode,
  VendorOfferingStatus,
  VendorPricingModel,
} from '@prisma/client';
import { BuyerMarketplaceController } from './controllers/buyer-marketplace.controller';
import {
  DiscoverSuppliersQueryDto,
  ListSupplierCatalogueQueryDto,
} from './dto/buyer-marketplace.dto';
import {
  BUYER_ALLOW_INELIGIBLE_KEY,
  BUYER_PERMISSION_KEY,
  BuyerAccessGuard,
} from './guards/buyer-access.guard';
import { BuyerDiscoveryRateLimitGuard } from './guards/buyer-rate-limit.guard';
import { VendorOrdersService } from '../vendor/services/vendor-orders.service';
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
      canBrowseVendors: true,
      canPlaceVendorOrders: true,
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
      retailBranch: {
        findFirst: jest.fn().mockResolvedValue({ id: 'branch-1' }),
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

    it('2. allows PENDING org read-only vendor browsing (canBrowseVendors=true, canPlaceVendorOrders=false) while denying SUSPENDED, REJECTED, RENTALS', async () => {
      const pendingPrisma = makePrisma();
      pendingPrisma.organization.findUnique.mockResolvedValue({
        id: 'org-buyer-1',
        name: 'Pending Org',
        abn: null,
        type: OrgType.RETAIL,
        status: OrgStatus.PENDING,
        businessCategory: BusinessCategory.RETAIL,
        deletedAt: null,
        profileCompletion: {
          overallStatus: BusinessVerificationStatus.NOT_SUBMITTED,
          isCompleted: false,
        },
        vendorAccount: null,
      });
      const pendingAccess = new BuyerAccessService(pendingPrisma);
      const pendingCtx = await pendingAccess.resolveBuyerContext(buyerUser, {
        requiredPermission: BUYER_PERMISSIONS.MARKETPLACE_VIEW,
      });
      expect(pendingCtx.eligibility.isEligible).toBe(true);
      expect(pendingCtx.eligibility.canBrowseVendors).toBe(true);
      expect(pendingCtx.eligibility.canPlaceVendorOrders).toBe(false);

      for (const badCase of [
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
        expect(me.eligibility.canBrowseVendors).toBe(false);
        expect(me.eligibility.canPlaceVendorOrders).toBe(false);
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

    it('8b. includes B2B-approved vendors even when Organization.isPubliclyVisible is false', async () => {
      const prisma = makePrisma();
      prisma.vendorBusinessProfile.findMany.mockResolvedValue([]);
      prisma.vendorBusinessProfile.count.mockResolvedValue(0);

      const service = new BuyerMarketplaceService(prisma);
      await service.discoverSuppliers(buyerCtx, {});

      const whereArg = prisma.vendorBusinessProfile.findMany.mock.calls[0][0].where;
      const baseCondition = whereArg.AND[0];
      expect(baseCondition.vendorAccount.status).toBe(VendorAccountStatus.APPROVED);
      expect(baseCondition.vendorAccount.organization).toEqual({
        deletedAt: null,
        status: { notIn: [OrgStatus.SUSPENDED, OrgStatus.REJECTED] },
        businessCategory: { not: BusinessCategory.RENTALS },
      });
      expect(baseCondition.vendorAccount.organization).not.toHaveProperty(
        'isPubliclyVisible',
      );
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

  describe('Audit Fixes — Branch Security, Dashboard Permission, Vendor Separation & Availability', () => {
    const BRANCH_1 = '11111111-1111-4111-8111-111111111111';
    const BRANCH_2 = '22222222-2222-4222-8222-222222222222';
    const OTHER_ORG_BRANCH = '33333333-3333-4333-8333-333333333333';

    it('rejects unassigned ORG_STAFF supplying X-Branch-Id and handles empty user.branchIds', async () => {
      const prisma = makePrisma();
      prisma.orgStaff.findFirst.mockResolvedValue({
        id: 'staff-unassigned',
        role: UserRole.ORG_STAFF,
        permissions: [BUYER_PERMISSIONS.MARKETPLACE_VIEW],
        retailBranchId: null,
      });
      prisma.retailBranch.findFirst.mockResolvedValue({ id: BRANCH_1 });

      const access = new BuyerAccessService(prisma);
      const unassignedUser = { ...buyerUser, retailBranchId: null, branchIds: [] };

      // No requested branch -> allowed at org overview level, branchIds remains []
      const ctx = await access.resolveBuyerContext(unassignedUser, {
        requiredPermission: BUYER_PERMISSIONS.MARKETPLACE_VIEW,
      });
      expect(ctx.branchIds).toEqual([]);

      // Unassigned ORG_STAFF requesting any branch -> 403 Forbidden
      await expect(
        access.resolveBuyerContext(unassignedUser, {
          requiredPermission: BUYER_PERMISSIONS.MARKETPLACE_VIEW,
          requestedBranchId: BRANCH_1,
        }),
      ).rejects.toThrow(ForbiddenException);
    });

    it('enforces assigned branch ownership, org-membership, UUID format, and ADMIN behavior', async () => {
      const prisma = makePrisma();
      prisma.orgStaff.findFirst.mockResolvedValue({
        id: 'staff-b1',
        role: UserRole.ORG_STAFF,
        permissions: [BUYER_PERMISSIONS.MARKETPLACE_VIEW],
        retailBranchId: BRANCH_1,
      });

      const access = new BuyerAccessService(prisma);
      // Even when JwtStrategy provides branchIds: [], retailBranchId is preserved
      const assignedUser = { ...buyerUser, retailBranchId: BRANCH_1, branchIds: [] };

      // Own branch -> allowed
      prisma.retailBranch.findFirst.mockResolvedValueOnce({ id: BRANCH_1 });
      const okCtx = await access.resolveBuyerContext(assignedUser, {
        requestedBranchId: BRANCH_1,
      });
      expect(okCtx.branchIds).toEqual([BRANCH_1]);

      // Invalid UUID -> 403
      await expect(
        access.resolveBuyerContext(assignedUser, { requestedBranchId: 'not-a-uuid' }),
      ).rejects.toThrow(ForbiddenException);

      // Another organization's branch -> 403
      prisma.retailBranch.findFirst.mockResolvedValueOnce(null);
      await expect(
        access.resolveBuyerContext(assignedUser, {
          requestedBranchId: OTHER_ORG_BRANCH,
        }),
      ).rejects.toThrow(ForbiddenException);

      // Same org's unassigned branch -> 403
      prisma.retailBranch.findFirst.mockResolvedValueOnce({ id: BRANCH_2 });
      await expect(
        access.resolveBuyerContext(assignedUser, { requestedBranchId: BRANCH_2 }),
      ).rejects.toThrow(ForbiddenException);

      // ADMIN can access any active branch in same org, but still blocked on other org's branch
      prisma.orgStaff.findFirst.mockResolvedValue({
        id: 'staff-admin',
        role: UserRole.ADMIN,
        permissions: [],
        retailBranchId: null,
      });
      prisma.retailBranch.findFirst.mockResolvedValueOnce({ id: BRANCH_2 });
      const adminCtx = await access.resolveBuyerContext(
        { ...buyerUser, orgRole: 'ADMIN', branchIds: [] },
        { requestedBranchId: BRANCH_2 },
      );
      expect(adminCtx.orgRole).toBe('ADMIN');

      prisma.retailBranch.findFirst.mockResolvedValueOnce(null);
      await expect(
        access.resolveBuyerContext(
          { ...buyerUser, orgRole: 'ADMIN', branchIds: [] },
          { requestedBranchId: OTHER_ORG_BRANCH },
        ),
      ).rejects.toThrow(ForbiddenException);
    });

    it('enforces BUYER_PERMISSIONS.MARKETPLACE_VIEW on GET /buyer/dashboard while keeping onboarding readable for ineligible permitted users', async () => {
      const reflector = new Reflector();
      const permMeta = reflector.get(
        BUYER_PERMISSION_KEY,
        BuyerMarketplaceController.prototype.getBuyerDashboard,
      );
      const allowIneligibleMeta = reflector.get(
        BUYER_ALLOW_INELIGIBLE_KEY,
        BuyerMarketplaceController.prototype.getBuyerDashboard,
      );
      expect(permMeta).toBe(BUYER_PERMISSIONS.MARKETPLACE_VIEW);
      expect(allowIneligibleMeta).toBe(true);

      // Eligible user without marketplace permission -> 403
      const prisma = makePrisma();
      prisma.orgStaff.findFirst.mockResolvedValue({
        id: 'staff-no-perm',
        role: UserRole.ORG_STAFF,
        permissions: [],
        retailBranchId: null,
      });
      const access = new BuyerAccessService(prisma);
      await expect(
        access.resolveBuyerContext(buyerUser, {
          requiredPermission: BUYER_PERMISSIONS.MARKETPLACE_VIEW,
          allowIneligible: true,
        }),
      ).rejects.toThrow(ForbiddenException);

      // Ineligible user WITH marketplace permission -> sees onboarding state with zeroed dashboard metrics
      const ineligibleCtx: BuyerAccessContext = {
        ...buyerCtx,
        eligibility: {
          ...buyerCtx.eligibility,
          isEligible: false,
          canDiscoverSuppliers: false,
          ineligibleReason: 'Basic business approval is required.',
        },
      };
      const service = new BuyerMarketplaceService(prisma);
      const dash = await service.getBuyerDashboard(ineligibleCtx);
      expect(dash.buyerEligibility.isEligible).toBe(false);
      expect(dash.summary.savedSuppliersCount).toBe(0);
      expect(dash.recentSavedSuppliers).toEqual([]);
    });

    it('tightens VendorEmployee separation across INVITED, ACTIVE, DEACTIVATED, and unrelated buyer.* perms', async () => {
      const prisma = makePrisma();
      const access = new BuyerAccessService(prisma);

      for (const empStatus of [VendorEmployeeStatus.ACTIVE, VendorEmployeeStatus.INVITED]) {
        // Non-owner VendorEmployee without buyer permissions -> 403
        prisma.orgStaff.findFirst.mockResolvedValue({
          id: 'staff-ve',
          role: UserRole.ORG_STAFF,
          permissions: ['vendor.orders.view'],
          retailBranchId: null,
        });
        prisma.organization.findUnique.mockResolvedValue({
          id: 'org-v1',
          name: 'Vendor Org',
          abn: null,
          type: OrgType.RETAIL,
          status: OrgStatus.VERIFIED,
          businessCategory: BusinessCategory.RETAIL,
          deletedAt: null,
          profileCompletion: null,
          vendorAccount: {
            id: 'va-1',
            employees: [{ id: 've-1', isOwner: false, status: empStatus }],
          },
        });
        await expect(access.resolveBuyerContext(buyerUser)).rejects.toThrow(
          ForbiddenException,
        );
      }

      // Unrelated buyer.future_unknown permission must NOT bypass vendor-employee gate
      prisma.orgStaff.findFirst.mockResolvedValue({
        id: 'staff-ve-unrelated',
        role: UserRole.ORG_STAFF,
        permissions: ['buyer.unrelated_perm'],
        retailBranchId: null,
      });
      await expect(access.resolveBuyerContext(buyerUser)).rejects.toThrow(
        ForbiddenException,
      );

      // Explicit buyer.marketplace.view grant -> allowed
      prisma.orgStaff.findFirst.mockResolvedValue({
        id: 'staff-ve-explicit',
        role: UserRole.ORG_STAFF,
        permissions: [BUYER_PERMISSIONS.MARKETPLACE_VIEW],
        retailBranchId: null,
      });
      const explicitCtx = await access.resolveBuyerContext(buyerUser, {
        requiredPermission: BUYER_PERMISSIONS.MARKETPLACE_VIEW,
      });
      expect(explicitCtx.eligibility.isEligible).toBe(true);

      // Deactivated VendorEmployee (query excludes DEACTIVATED) with active OrgStaff -> allowed
      prisma.organization.findUnique.mockResolvedValue({
        id: 'org-v1',
        name: 'Vendor Org',
        abn: null,
        type: OrgType.RETAIL,
        status: OrgStatus.VERIFIED,
        businessCategory: BusinessCategory.RETAIL,
        deletedAt: null,
        profileCompletion: null,
        vendorAccount: { id: 'va-1', employees: [] },
      });
      const deactivatedCtx = await access.resolveBuyerContext(buyerUser, {
        requiredPermission: BUYER_PERMISSIONS.MARKETPLACE_VIEW,
      });
      expect(deactivatedCtx.eligibility.isEligible).toBe(true);
    });

    it('accounts for reservedQty in availability filtering, validates availability DTO, and scopes saved lookup', async () => {
      const prisma = makePrisma();
      prisma.vendorBusinessProfile.findFirst.mockResolvedValue({
        id: 'prof-1',
        vendorAccountId: 'va-1',
        name: 'Inventory Supplier',
        slug: 'inventory-supplier',
        description: null,
        logoUrl: null,
        fulfilmentOptions: [],
        vendorAccount: {
          id: 'va-1',
          status: VendorAccountStatus.APPROVED,
          organization: { id: 'org-v1', name: 'Org', abn: null, profileCompletion: null },
        },
        locations: [],
        categories: [],
      });
      prisma.vendorOffering.count.mockResolvedValue(2);
      prisma.vendorOffering.findMany.mockResolvedValue([
        {
          id: 'off-reserved-out',
          type: 'PRODUCT',
          name: 'Fully Reserved Stock',
          sku: 'RES-1',
          description: null,
          unitOfMeasure: 'unit',
          pricingModel: VendorPricingModel.FIXED,
          basePriceMinor: 1000,
          currency: 'AUD',
          minOrderQty: 1,
          minOrderValueMinor: null,
          inventoryMode: VendorInventoryMode.FULL_INVENTORY,
          status: VendorOfferingStatus.PUBLISHED,
          isActive: true,
          category: null,
          media: [],
          priceTiers: [],
          inventories: [{ onHandQty: 10, reservedQty: 10 }],
        },
        {
          id: 'off-in-stock',
          type: 'PRODUCT',
          name: 'Available Stock',
          sku: 'AVL-1',
          description: null,
          unitOfMeasure: 'unit',
          pricingModel: VendorPricingModel.FIXED,
          basePriceMinor: 1000,
          currency: 'AUD',
          minOrderQty: 1,
          minOrderValueMinor: null,
          inventoryMode: VendorInventoryMode.FULL_INVENTORY,
          status: VendorOfferingStatus.PUBLISHED,
          isActive: true,
          category: null,
          media: [],
          priceTiers: [],
          inventories: [{ onHandQty: 10, reservedQty: 4 }],
        },
      ]);

      const service = new BuyerMarketplaceService(prisma);
      const catalogue = await service.getSupplierCatalogue(buyerCtx, 'prof-1', {
        availability: 'IN_STOCK',
      });
      expect(catalogue.items).toHaveLength(1);
      expect(catalogue.items[0].id).toBe('off-in-stock');
      expect(catalogue.items[0].availability).toEqual({
        status: 'IN_STOCK',
        availableQty: 6,
      });

      // DTO validation rejects invalid availability values
      const badDiscoverDto = plainToInstance(DiscoverSuppliersQueryDto, {
        availability: 'INVALID_VALUE',
      });
      expect(validateSync(badDiscoverDto).length).toBeGreaterThan(0);

      const badCatDto = plainToInstance(ListSupplierCatalogueQueryDto, {
        availability: 'BOGUS',
      });
      expect(validateSync(badCatDto).length).toBeGreaterThan(0);
    });

    it('enforces per-(org, user) rate limit and returns 429 when exceeded', () => {
      const guard = new BuyerDiscoveryRateLimitGuard();
      const ctx: any = {
        switchToHttp: () => ({
          getRequest: () => ({
            user: { id: 'u-1', organizationId: 'org-1' },
            ip: '127.0.0.1',
          }),
        }),
      };

      for (let i = 0; i < 120; i += 1) {
        expect(guard.canActivate(ctx)).toBe(true);
      }
      expect(() => guard.canActivate(ctx)).toThrow(HttpException);

      // Different user in same org still has their own bucket
      const otherUserCtx: any = {
        switchToHttp: () => ({
          getRequest: () => ({
            user: { id: 'u-2', organizationId: 'org-1' },
            ip: '127.0.0.1',
          }),
        }),
      };
      expect(guard.canActivate(otherUserCtx)).toBe(true);
    });

    it('blocks PENDING and incomplete-verification organizations from placing vendor orders via VendorOrdersService.createOrder', async () => {
      const mockAllowance: any = { checkEligibility: jest.fn() };
      const mockReservation: any = {};
      const mockAccess: any = {};
      const mockNotifications: any = {};

      // 1. PENDING organization -> 403 ForbiddenException
      const pendingPrisma = makePrisma();
      pendingPrisma.organization.findUnique.mockResolvedValue({
        id: 'org-buyer-1',
        name: 'Pending Buyer',
        status: OrgStatus.PENDING,
        businessCategory: BusinessCategory.RETAIL,
        deletedAt: null,
        profileCompletion: { overallStatus: BusinessVerificationStatus.NOT_SUBMITTED },
      });
      pendingPrisma.vendorAccount.findUnique.mockResolvedValue({
        id: 'va-1',
        organizationId: 'org-vendor-1',
        status: VendorAccountStatus.APPROVED,
        organization: {
          id: 'org-vendor-1',
          name: 'Vendor Co',
          businessCategory: BusinessCategory.RETAIL,
          deletedAt: null,
        },
      });
      const pendingOrdersService = new VendorOrdersService(
        pendingPrisma,
        mockAccess,
        mockAllowance,
        mockReservation,
        mockNotifications,
      );
      await expect(
        pendingOrdersService.createOrder(buyerUser, {
          vendorAccountId: 'va-1',
          profileId: 'prof-1',
          items: [{ offeringId: 'off-1', quantity: 1 }],
        }),
      ).rejects.toThrow(ForbiddenException);

      // 2. VERIFIED orgStatus but incomplete BusinessProfileCompletion -> 403 ForbiddenException
      pendingPrisma.organization.findUnique.mockResolvedValue({
        id: 'org-buyer-1',
        name: 'Incomplete Buyer',
        status: OrgStatus.VERIFIED,
        businessCategory: BusinessCategory.RETAIL,
        deletedAt: null,
        profileCompletion: { overallStatus: BusinessVerificationStatus.PENDING_REVIEW },
      });
      await expect(
        pendingOrdersService.createOrder(buyerUser, {
          vendorAccountId: 'va-1',
          profileId: 'prof-1',
          items: [{ offeringId: 'off-1', quantity: 1 }],
        }),
      ).rejects.toThrow(ForbiddenException);
    });

    it('allows Pending Retail Dashboard user with RETAIL_DASHBOARD_VIEW read-only browsing (canPlaceVendorOrders=false) while keeping VendorEmployee blocked', async () => {
      const prisma = makePrisma();
      prisma.orgStaff.findFirst.mockResolvedValue({
        id: 'staff-retail',
        role: UserRole.ORG_STAFF,
        permissions: ['RETAIL_DASHBOARD_VIEW'],
        retailBranchId: null,
      });
      prisma.organization.findUnique.mockResolvedValue({
        id: 'org-retail-pending',
        name: 'Pending Retail Store',
        abn: null,
        type: OrgType.RETAIL,
        status: OrgStatus.PENDING,
        businessCategory: BusinessCategory.RETAIL,
        deletedAt: null,
        profileCompletion: {
          overallStatus: BusinessVerificationStatus.NOT_SUBMITTED,
          isCompleted: false,
        },
        vendorAccount: null,
      });

      const access = new BuyerAccessService(prisma);
      const retailCtx = await access.resolveBuyerContext(buyerUser, {
        requiredPermission: BUYER_PERMISSIONS.MARKETPLACE_VIEW,
      });
      expect(retailCtx.eligibility.canBrowseVendors).toBe(true);
      expect(retailCtx.eligibility.canPlaceVendorOrders).toBe(false);

      // RETAIL_DASHBOARD_VIEW must NOT grant SAVED_SUPPLIERS_MANAGE
      await expect(
        access.resolveBuyerContext(buyerUser, {
          requiredPermission: BUYER_PERMISSIONS.SAVED_SUPPLIERS_MANAGE,
        }),
      ).rejects.toThrow(ForbiddenException);

      // Non-owner VendorEmployee with RETAIL_DASHBOARD_VIEW must still be blocked
      prisma.organization.findUnique.mockResolvedValue({
        id: 'org-vendor-1',
        name: 'Vendor Org',
        abn: null,
        type: OrgType.RETAIL,
        status: OrgStatus.VERIFIED,
        businessCategory: BusinessCategory.RETAIL,
        deletedAt: null,
        profileCompletion: null,
        vendorAccount: {
          id: 'va-1',
          employees: [{ id: 've-1', isOwner: false, status: VendorEmployeeStatus.ACTIVE }],
        },
      });
      await expect(
        access.resolveBuyerContext(buyerUser, {
          requiredPermission: BUYER_PERMISSIONS.MARKETPLACE_VIEW,
        }),
      ).rejects.toThrow(ForbiddenException);
    });

    it('verified buyer with order permission gets canPlaceVendorOrders=true even when viewing a NOT_SUBMITTED supplier', async () => {
      const prisma = makePrisma();
      prisma.orgStaff.findFirst.mockResolvedValue({
        id: 'staff-verified',
        role: UserRole.ADMIN,
        permissions: ['*'],
        retailBranchId: 'branch-1',
      });
      prisma.organization.findUnique.mockResolvedValue({
        id: 'org-buyer-verified',
        name: 'Verified Retail Buyer',
        abn: '51824753556',
        type: OrgType.RETAIL,
        status: OrgStatus.VERIFIED,
        businessCategory: BusinessCategory.RETAIL,
        deletedAt: null,
        profileCompletion: {
          overallStatus: BusinessVerificationStatus.VERIFIED,
          isCompleted: true,
        },
        vendorAccount: null,
      });

      const access = new BuyerAccessService(prisma);
      const verifiedCtx = await access.resolveBuyerContext(
        {
          id: 'user-verified',
          email: 'buyer@retail.demo',
          role: UserRole.ORG_STAFF,
          organizationId: 'org-buyer-verified',
          orgRole: 'ADMIN',
          permissions: ['*'],
          branchIds: ['branch-1'],
        },
        { requiredPermission: BUYER_PERMISSIONS.MARKETPLACE_VIEW },
      );

      expect(verifiedCtx.eligibility.canBrowseVendors).toBe(true);
      expect(verifiedCtx.eligibility.canPlaceVendorOrders).toBe(true);

      prisma.vendorBusinessProfile.findFirst.mockResolvedValue({
        id: 'prof-unverified-sup',
        vendorAccountId: 'va-unverified-sup',
        name: 'Unverified Supplier Pty Ltd',
        slug: 'unverified-supplier',
        description: 'Approved vendor account whose credentials are NOT_SUBMITTED',
        logoUrl: null,
        fulfilmentOptions: [],
        vendorAccount: {
          id: 'va-unverified-sup',
          status: VendorAccountStatus.APPROVED,
          organization: {
            id: 'org-sup-1',
            name: 'Unverified Supplier Org',
            abn: null,
            profileCompletion: null,
          },
        },
        locations: [],
        categories: [],
        _count: { offerings: 2 },
      });
      prisma.buyerSavedSupplier.findUnique.mockResolvedValue(null);

      const marketplace = new BuyerMarketplaceService(prisma);
      const me = await marketplace.getBuyerMe(verifiedCtx);
      expect(me.buyerEligibility.canPlaceVendorOrders).toBe(true);

      const supplierProfile = await marketplace.getSupplierProfile(
        verifiedCtx,
        'prof-unverified-sup',
      );
      expect(supplierProfile.businessIdentity.verificationStatus).toBe(
        BusinessVerificationStatus.NOT_SUBMITTED,
      );
      expect(supplierProfile.businessIdentity.isVerifiedBusiness).toBe(false);
    });

    it('pending buyer with VERIFIED profileCompletion but PENDING org.status still gets canPlaceVendorOrders=false', async () => {
      const prisma = makePrisma();
      prisma.orgStaff.findFirst.mockResolvedValue({
        id: 'staff-pending',
        role: UserRole.ADMIN,
        permissions: ['*'],
        retailBranchId: 'branch-1',
      });
      prisma.organization.findUnique.mockResolvedValue({
        id: 'org-buyer-pending',
        name: 'Pending Org Retail Buyer',
        abn: '51824753556',
        type: OrgType.RETAIL,
        status: OrgStatus.PENDING,
        businessCategory: BusinessCategory.RETAIL,
        deletedAt: null,
        profileCompletion: {
          overallStatus: BusinessVerificationStatus.VERIFIED,
          isCompleted: true,
        },
        vendorAccount: null,
      });

      const access = new BuyerAccessService(prisma);
      const pendingCtx = await access.resolveBuyerContext(
        {
          id: 'user-pending',
          email: 'pending@retail.demo',
          role: UserRole.ORG_STAFF,
          organizationId: 'org-buyer-pending',
          orgRole: 'ADMIN',
          permissions: ['*'],
          branchIds: ['branch-1'],
        },
        { requiredPermission: BUYER_PERMISSIONS.MARKETPLACE_VIEW },
      );

      expect(pendingCtx.eligibility.canBrowseVendors).toBe(true);
      expect(pendingCtx.eligibility.canPlaceVendorOrders).toBe(false);
    });

    it('verified ORG_STAFF with buyer.orders.create gets canPlaceVendorOrders=true, while verified ORG_STAFF without it gets false', async () => {
      const prisma = makePrisma();
      prisma.organization.findUnique.mockResolvedValue({
        id: '14f9a57a-a209-4e8e-b4f6-4ed86d5f86fb',
        name: 'Jesmond Demo Retail Store',
        abn: null,
        type: OrgType.RETAIL,
        status: OrgStatus.VERIFIED,
        businessCategory: BusinessCategory.RETAIL,
        deletedAt: null,
        profileCompletion: {
          overallStatus: BusinessVerificationStatus.VERIFIED,
          isCompleted: true,
        },
        vendorAccount: null,
      });

      const access = new BuyerAccessService(prisma);

      // Without buyer.orders.create -> browsing allowed, ordering denied
      prisma.orgStaff.findFirst.mockResolvedValueOnce({
        id: 'staff-no-order-perm',
        role: UserRole.ORG_STAFF,
        permissions: ['RETAIL_DASHBOARD_VIEW', 'ORDERS_MANAGE'],
        retailBranchId: '2772e0a5-12d5-4703-85ff-512e4133a02e',
      });
      const deniedCtx = await access.resolveBuyerContext(
        {
          id: 'user-retail-1',
          email: 'shikharshaurya.01@gmail.com',
          role: UserRole.ORG_STAFF,
          organizationId: '14f9a57a-a209-4e8e-b4f6-4ed86d5f86fb',
          orgRole: 'ORG_STAFF',
          permissions: ['RETAIL_DASHBOARD_VIEW', 'ORDERS_MANAGE'],
          branchIds: ['2772e0a5-12d5-4703-85ff-512e4133a02e'],
        },
        { requiredPermission: BUYER_PERMISSIONS.MARKETPLACE_VIEW },
      );
      expect(deniedCtx.eligibility.canBrowseVendors).toBe(true);
      expect(deniedCtx.eligibility.canPlaceVendorOrders).toBe(false);

      // With buyer.orders.create -> browsing and ordering allowed
      prisma.orgStaff.findFirst.mockResolvedValueOnce({
        id: 'staff-with-order-perm',
        role: UserRole.ORG_STAFF,
        permissions: ['RETAIL_DASHBOARD_VIEW', 'ORDERS_MANAGE', 'buyer.orders.create'],
        retailBranchId: '2772e0a5-12d5-4703-85ff-512e4133a02e',
      });
      const allowedCtx = await access.resolveBuyerContext(
        {
          id: 'user-retail-1',
          email: 'shikharshaurya.01@gmail.com',
          role: UserRole.ORG_STAFF,
          organizationId: '14f9a57a-a209-4e8e-b4f6-4ed86d5f86fb',
          orgRole: 'ORG_STAFF',
          permissions: ['RETAIL_DASHBOARD_VIEW', 'ORDERS_MANAGE', 'buyer.orders.create'],
          branchIds: ['2772e0a5-12d5-4703-85ff-512e4133a02e'],
        },
        { requiredPermission: BUYER_PERMISSIONS.MARKETPLACE_VIEW },
      );
      expect(allowedCtx.eligibility.canBrowseVendors).toBe(true);
      expect(allowedCtx.eligibility.canPlaceVendorOrders).toBe(true);
    });

    it('BuyerAccessGuard enforces RequireVerifiedBuyerOrder and branch scoping for procurement routes', async () => {
      const prisma = makePrisma();
      const access = new BuyerAccessService(prisma);
      const reflector = {
        getAllAndOverride: jest.fn((key: string) => {
          if (key === 'buyer:required_permission') return BUYER_PERMISSIONS.ORDERS_CREATE;
          if (key === 'buyer:require_verified_order') return true;
          return false;
        }),
      } as unknown as Reflector;
      const guard = new BuyerAccessGuard(reflector, access);

      const makeCtx = (user: any, headers: Record<string, string> = {}) =>
        ({
          getHandler: () => ({}),
          getClass: () => ({}),
          switchToHttp: () => ({
            getRequest: () => ({ user, headers, query: {}, body: {} }),
          }),
        }) as any;

      // 1. Verified ORG_STAFF with buyer.orders.create -> allowed
      prisma.orgStaff.findFirst.mockResolvedValueOnce({
        id: 'staff-1',
        role: UserRole.ORG_STAFF,
        permissions: ['buyer.orders.create'],
        retailBranchId: '11111111-1111-4111-8111-111111111111',
      });
      prisma.organization.findUnique.mockResolvedValueOnce({
        id: 'org-1',
        name: 'Verified Org',
        abn: null,
        type: OrgType.RETAIL,
        status: OrgStatus.VERIFIED,
        businessCategory: BusinessCategory.RETAIL,
        deletedAt: null,
        profileCompletion: { overallStatus: BusinessVerificationStatus.VERIFIED, isCompleted: true },
        vendorAccount: null,
      });
      await expect(
        guard.canActivate(
          makeCtx({
            id: 'u-1',
            email: 'u1@test.dev',
            role: UserRole.ORG_STAFF,
            organizationId: 'org-1',
            orgRole: 'ORG_STAFF',
            permissions: ['buyer.orders.create'],
          }),
        ),
      ).resolves.toBe(true);

      // 2. Unverified (PENDING) buyer even with buyer.orders.create -> 403
      prisma.orgStaff.findFirst.mockResolvedValueOnce({
        id: 'staff-2',
        role: UserRole.ORG_STAFF,
        permissions: ['buyer.orders.create'],
        retailBranchId: '11111111-1111-4111-8111-111111111111',
      });
      prisma.organization.findUnique.mockResolvedValueOnce({
        id: 'org-2',
        name: 'Pending Org',
        abn: null,
        type: OrgType.RETAIL,
        status: OrgStatus.PENDING,
        businessCategory: BusinessCategory.RETAIL,
        deletedAt: null,
        profileCompletion: { overallStatus: BusinessVerificationStatus.NOT_SUBMITTED, isCompleted: false },
        vendorAccount: null,
      });
      await expect(
        guard.canActivate(
          makeCtx({
            id: 'u-2',
            email: 'u2@test.dev',
            role: UserRole.ORG_STAFF,
            organizationId: 'org-2',
            orgRole: 'ORG_STAFF',
            permissions: ['buyer.orders.create'],
          }),
        ),
      ).rejects.toThrow(ForbiddenException);

      // 3. Unassigned ORG_STAFF supplying X-Branch-Id -> 403
      prisma.orgStaff.findFirst.mockResolvedValueOnce({
        id: 'staff-3',
        role: UserRole.ORG_STAFF,
        permissions: ['buyer.orders.create'],
        retailBranchId: null,
      });
      prisma.organization.findUnique.mockResolvedValueOnce({
        id: 'org-1',
        name: 'Verified Org',
        abn: null,
        type: OrgType.RETAIL,
        status: OrgStatus.VERIFIED,
        businessCategory: BusinessCategory.RETAIL,
        deletedAt: null,
        profileCompletion: { overallStatus: BusinessVerificationStatus.VERIFIED, isCompleted: true },
        vendorAccount: null,
      });
      prisma.retailBranch.findFirst.mockResolvedValueOnce({
        id: '22222222-2222-4222-8222-222222222222',
      });
      await expect(
        guard.canActivate(
          makeCtx(
            {
              id: 'u-3',
              email: 'u3@test.dev',
              role: UserRole.ORG_STAFF,
              organizationId: 'org-1',
              orgRole: 'ORG_STAFF',
              permissions: ['buyer.orders.create'],
              branchIds: [],
            },
            { 'x-branch-id': '22222222-2222-4222-8222-222222222222' },
          ),
        ),
      ).rejects.toThrow(ForbiddenException);
    });
  });
});
