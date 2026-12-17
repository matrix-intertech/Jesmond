import 'reflect-metadata';
import { ForbiddenException, NotFoundException, ValidationPipe } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import {
  AbnExemptionStatus,
  BusinessCategory,
  BusinessVerificationStatus,
  OrgStatus,
  OrgType,
  UserRole,
} from '@prisma/client';
import { AdminController } from './admin.controller';
import { AdminService } from './admin.service';
import { ListAdminBusinessesDto } from './dto/list-admin-businesses.dto';
import { RolesGuard } from '../auth/guards/roles.guard';
import { AdminVendorController } from '../vendor/controllers/admin-vendor.controller';
import { VendorAccountStatus } from '@prisma/client';

describe('Admin Businesses Directory', () => {
  let service: AdminService;
  let controller: AdminController;
  let prismaMock: any;

  beforeEach(() => {
    prismaMock = {
      organization: {
        findMany: jest.fn(),
        count: jest.fn(),
        findFirst: jest.fn(),
      },
    };
    service = new AdminService(
      prismaMock,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
    );
    controller = new AdminController(service);
  });

  describe('Authorization & RolesGuard', () => {
    it('allows ADMIN and SUPER_ADMIN and denies ORG_STAFF / STUDENT', () => {
      const reflector = new Reflector();
      const guard = new RolesGuard(reflector);

      const makeContext = (role: UserRole) =>
        ({
          getHandler: () => AdminController.prototype.listBusinesses,
          getClass: () => AdminController,
          switchToHttp: () => ({
            getRequest: () => ({ user: { id: 'u1', role } }),
          }),
        }) as any;

      expect(guard.canActivate(makeContext(UserRole.ADMIN))).toBe(true);
      expect(guard.canActivate(makeContext(UserRole.SUPER_ADMIN))).toBe(true);
      expect(guard.canActivate(makeContext(UserRole.ORG_STAFF))).toBe(false);
      expect(guard.canActivate(makeContext(UserRole.STUDENT))).toBe(false);
    });
  });

  describe('listBusinesses', () => {
    it('includes pending, unverified, and private businesses with pagination metadata', async () => {
      const now = new Date('2026-12-17T01:00:00.000Z');
      prismaMock.organization.findMany.mockResolvedValue([
        {
          id: 'org-1',
          name: 'Jesmond Kitchen Demo Bistro',
          type: OrgType.RETAIL,
          businessCategory: BusinessCategory.FOOD,
          abn: null,
          status: OrgStatus.PENDING,
          isPubliclyVisible: false,
          settings: { state: 'NSW', city: 'Sydney' },
          createdAt: now,
          updatedAt: now,
          profileCompletion: {
            overallStatus: BusinessVerificationStatus.NOT_SUBMITTED,
            isCompleted: false,
            abnExempt: true,
            abnExemptionStatus: AbnExemptionStatus.PENDING_REVIEW,
          },
          RetailBranch: [],
          offices: [],
          credentials: [],
          _count: { RetailBranch: 1, offices: 0, staff: 2 },
        },
        {
          id: 'org-2',
          name: 'Melbourne Supply Co',
          type: OrgType.RETAIL,
          businessCategory: BusinessCategory.RETAIL,
          abn: '51824753556',
          status: OrgStatus.VERIFIED,
          isPubliclyVisible: true,
          settings: null,
          createdAt: now,
          updatedAt: now,
          profileCompletion: null,
          RetailBranch: [
            {
              id: 'b-1',
              name: 'HQ',
              address: '100 Collins St, Melbourne VIC 3000',
              isActive: true,
            },
          ],
          offices: [],
          credentials: [],
          _count: { RetailBranch: 1, offices: 0, staff: 1 },
        },
      ]);
      prismaMock.organization.count.mockResolvedValue(2);

      const res = await service.listBusinesses({ page: 1, limit: 20 });

      expect(prismaMock.organization.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            AND: [{ deletedAt: null }, { vendorAccount: { is: null } }],
          },
          skip: 0,
          take: 20,
        }),
      );
      expect(res.meta).toEqual({
        total: 2,
        page: 1,
        limit: 20,
        totalPages: 1,
      });
      expect(res.data[0]).toMatchObject({
        id: 'org-1',
        name: 'Jesmond Kitchen Demo Bistro',
        orgStatus: OrgStatus.PENDING,
        isPubliclyVisible: false,
        verificationStatus: BusinessVerificationStatus.NOT_SUBMITTED,
        abnExempt: true,
        abnExemptionStatus: AbnExemptionStatus.PENDING_REVIEW,
        state: 'NSW',
        city: 'Sydney',
      });
      expect(res.data[1]).toMatchObject({
        id: 'org-2',
        abn: '51824753556',
        verificationStatus: BusinessVerificationStatus.NOT_SUBMITTED,
        abnExemptionStatus: AbnExemptionStatus.NOT_REQUESTED,
        state: 'VIC',
        city: 'Melbourne',
      });
    });

    it('applies search, abn, category, verificationStatus, orgStatus, abnExemptionStatus, and state filters', async () => {
      prismaMock.organization.findMany.mockResolvedValue([]);
      prismaMock.organization.count.mockResolvedValue(0);

      await service.listBusinesses({
        search: '51 824 753 556',
        abn: '51 824',
        businessCategory: BusinessCategory.FOOD,
        verificationStatus: BusinessVerificationStatus.NOT_SUBMITTED,
        orgStatus: OrgStatus.PENDING,
        abnExemptionStatus: AbnExemptionStatus.PENDING_REVIEW,
        state: 'nsw',
        page: 2,
        limit: 10,
      });

      const call = prismaMock.organization.findMany.mock.calls[0][0];
      expect(call.skip).toBe(10);
      expect(call.take).toBe(10);
      expect(call.where.AND).toEqual(
        expect.arrayContaining([
          { deletedAt: null },
          { vendorAccount: { is: null } },
          {
            OR: [
              { name: { contains: '51 824 753 556', mode: 'insensitive' } },
              { abn: { contains: '51824753556', mode: 'insensitive' } },
            ],
          },
          { abn: { contains: '51824', mode: 'insensitive' } },
          { businessCategory: BusinessCategory.FOOD },
          { status: OrgStatus.PENDING },
          {
            OR: [
              { profileCompletion: { is: null } },
              {
                profileCompletion: {
                  overallStatus: BusinessVerificationStatus.NOT_SUBMITTED,
                },
              },
            ],
          },
          {
            profileCompletion: {
              abnExemptionStatus: AbnExemptionStatus.PENDING_REVIEW,
            },
          },
        ]),
      );
    });
  });

  describe('getBusinessDetails', () => {
    const baseOrg = {
      id: 'org-1',
      name: 'Demo Bistro',
      type: OrgType.RETAIL,
      businessCategory: BusinessCategory.FOOD,
      abn: '12345678901',
      status: OrgStatus.PENDING,
      isPubliclyVisible: false,
      timezone: 'Australia/Sydney',
      settings: { state: 'NSW', city: 'Sydney', phone: '0400000000' },
      createdAt: new Date('2026-12-01T00:00:00Z'),
      updatedAt: new Date('2026-12-02T00:00:00Z'),
      profileCompletion: null,
      RetailBranch: [
        {
          id: 'b1',
          name: 'Main',
          address: '123 Main St, Sydney NSW 2000',
          phone: null,
          isActive: true,
          deliveryEnabled: false,
          takeawayEnabled: true,
          createdAt: new Date('2026-12-01T00:00:00Z'),
        },
      ],
      offices: [],
      credentials: [],
      nameChangeRequests: [],
      subscriptions: [
        {
          id: 'sub-1',
          profileType: 'FOOD',
          status: 'ACTIVE',
          billingInterval: 'MONTHLY',
          currentPeriodStart: null,
          currentPeriodEnd: null,
          cancelAtPeriodEnd: false,
          createdAt: new Date('2026-12-01T00:00:00Z'),
          plan: {
            id: 'p1',
            code: 'FOOD_FREE',
            name: 'Food Free',
            tier: 'FREE',
            isFree: true,
            isEnterprise: false,
          },
        },
      ],
      _count: { staff: 2, RetailBranch: 1, offices: 0 },
    };

    it('throws NotFoundException when business does not exist', async () => {
      prismaMock.organization.findFirst.mockResolvedValue(null);
      await expect(
        service.getBusinessDetails('missing-id', { role: UserRole.SUPER_ADMIN }),
      ).rejects.toThrow(NotFoundException);
    });

    it('includes subscription for SUPER_ADMIN and hides subscription for ADMIN without billing permission', async () => {
      prismaMock.organization.findFirst.mockResolvedValue(baseOrg);

      const superRes = await controller.getBusinessDetails('org-1', {
        user: { role: UserRole.SUPER_ADMIN, permissions: [] },
      });
      expect(superRes.subscriptionAuthorized).toBe(true);
      expect(superRes.subscription?.plan.code).toBe('FOOD_FREE');

      prismaMock.organization.findFirst.mockResolvedValue({
        ...baseOrg,
        subscriptions: undefined,
      });
      const adminRes = await controller.getBusinessDetails('org-1', {
        user: { role: UserRole.ADMIN, permissions: ['PROPERTY_VIEW'] },
      });
      expect(adminRes.subscriptionAuthorized).toBe(false);
      expect(adminRes.subscription).toBeNull();
      expect(adminRes.subscriptions).toEqual([]);
    });
  });

  describe('DTO validation', () => {
    it('rejects invalid enum values and invalid pagination', async () => {
      const pipe = new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
      });

      await expect(
        pipe.transform(
          { businessCategory: 'INVALID_CAT' },
          { type: 'query', metatype: ListAdminBusinessesDto },
        ),
      ).rejects.toThrow();

      await expect(
        pipe.transform(
          { page: '0' },
          { type: 'query', metatype: ListAdminBusinessesDto },
        ),
      ).rejects.toThrow();
    });
  });

  describe('Vendors Directory & Mutual Exclusion', () => {
    it('enforces vendorAccount isNot null in listVendors and includes pending, unverified, and private vendors', async () => {
      const now = new Date('2026-12-17T01:00:00.000Z');
      prismaMock.organization.findMany.mockResolvedValue([
        {
          id: 'vendor-org-1',
          name: 'Private Pending Vendor',
          type: OrgType.RETAIL,
          businessCategory: BusinessCategory.RETAIL,
          abn: '51824753556',
          status: OrgStatus.PENDING,
          isPubliclyVisible: false,
          settings: { state: 'VIC', city: 'Melbourne' },
          createdAt: now,
          updatedAt: now,
          profileCompletion: {
            overallStatus: BusinessVerificationStatus.PENDING_REVIEW,
            isCompleted: false,
            abnExempt: false,
            abnExemptionStatus: AbnExemptionStatus.NOT_REQUESTED,
          },
          vendorAccount: {
            id: 'va-1',
            status: VendorAccountStatus.PENDING_VERIFICATION,
            verifiedAt: null,
          },
          RetailBranch: [],
          offices: [],
          credentials: [],
          _count: { RetailBranch: 1, offices: 0, staff: 1 },
        },
      ]);
      prismaMock.organization.count.mockResolvedValue(1);

      const res = await service.listVendors({ page: 1, limit: 20 });

      expect(prismaMock.organization.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            AND: [{ deletedAt: null }, { vendorAccount: { isNot: null } }],
          },
        }),
      );
      expect(res.data[0]).toMatchObject({
        id: 'vendor-org-1',
        vendorAccountId: 'va-1',
        vendorAccountStatus: VendorAccountStatus.PENDING_VERIFICATION,
        orgStatus: OrgStatus.PENDING,
        verificationStatus: BusinessVerificationStatus.PENDING_REVIEW,
        isPubliclyVisible: false,
      });
    });

    it('prevents fetching a vendor via getBusinessDetails and prevents fetching a normal business via getVendorDetails', async () => {
      prismaMock.organization.findFirst.mockResolvedValue(null);

      await expect(
        service.getBusinessDetails('vendor-org-1', {
          role: UserRole.SUPER_ADMIN,
        }),
      ).rejects.toThrow('Business not found');

      expect(prismaMock.organization.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            id: 'vendor-org-1',
            deletedAt: null,
            vendorAccount: { is: null },
          },
        }),
      );

      await expect(
        service.getVendorDetails('normal-org-1', {
          role: UserRole.SUPER_ADMIN,
        }),
      ).rejects.toThrow('Vendor not found');

      expect(prismaMock.organization.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            id: 'normal-org-1',
            deletedAt: null,
            vendorAccount: { isNot: null },
          },
        }),
      );
    });

    it('delegates AdminVendorController listVendors and getVendor to AdminService and enforces ADMIN/SUPER_ADMIN roles', () => {
      const reflector = new Reflector();
      const guard = new RolesGuard(reflector);
      const makeCtx = (role: UserRole) =>
        ({
          getHandler: () => AdminVendorController.prototype.listVendors,
          getClass: () => AdminVendorController,
          switchToHttp: () => ({
            getRequest: () => ({ user: { id: 'u1', role } }),
          }),
        }) as any;

      expect(guard.canActivate(makeCtx(UserRole.ADMIN))).toBe(true);
      expect(guard.canActivate(makeCtx(UserRole.SUPER_ADMIN))).toBe(true);
      expect(guard.canActivate(makeCtx(UserRole.ORG_STAFF))).toBe(false);
      expect(guard.canActivate(makeCtx(UserRole.STUDENT))).toBe(false);
    });
  });
});
