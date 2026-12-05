import {
  BadRequestException,
  ConflictException,
  ExecutionContext,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import {
  AbnExemptionStatus,
  Prisma,
  VendorAccountStatus,
  VendorInvitationStatus,
} from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { AdminCredentialsService } from '../credentials/admin-credentials.service';
import { BusinessCredentialsService } from '../credentials/business-credentials.service';
import {
  ALLOW_DEACTIVATED_VENDOR_KEY,
  REQUIRE_APPROVED_VENDOR_KEY,
  VendorAccountGuard,
} from './guards/vendor-account.guard';
import { VendorAccessService } from './services/vendor-access.service';
import { VendorOnboardingService } from './services/vendor-onboarding.service';
import { VendorProfilesService } from './services/vendor-profiles.service';
import { VendorLocationsService } from './services/vendor-locations.service';
import { VendorProfileStaffService } from './services/vendor-profile-staff.service';
import { VendorVerificationService } from './services/vendor-verification.service';
import { AdminVendorController } from './controllers/admin-vendor.controller';

describe('Vendor Phase 1 — Security Remediation & Regression Suite', () => {
  const orgId = '11111111-1111-4111-8111-111111111111';
  const otherOrgId = '99999999-9999-4999-8999-999999999999';
  const userId = '22222222-2222-4222-8222-222222222222';
  const staffUserId = '55555555-5555-4555-8555-555555555555';
  const adminId = '33333333-3333-4333-8333-333333333333';

  const orgAdminUser = {
    id: userId,
    email: 'vendor@example.com',
    role: 'ORG_STAFF',
    organizationId: orgId,
    orgRole: 'ADMIN',
    permissions: ['*'],
  };

  const nonAdminStaffUser = {
    id: staffUserId,
    email: 'staff@example.com',
    role: 'ORG_STAFF',
    organizationId: orgId,
    orgRole: 'ORG_STAFF',
    permissions: ['property:read'],
  };

  const platformAdminUser = {
    id: adminId,
    email: 'admin@jesmond.com.au',
    role: 'SUPER_ADMIN',
  };

  describe('Organization Admin Permissions & Concurrency (VendorOnboardingService)', () => {
    let service: VendorOnboardingService;
    let accessService: VendorAccessService;
    let prisma: any;

    beforeEach(() => {
      prisma = {
        $transaction: jest.fn((fn: (tx: any) => Promise<unknown>) => fn(prisma)),
        vendorAccount: {
          findUnique: jest.fn(),
          create: jest.fn(),
          update: jest.fn(),
        },
        vendorAccountStatusHistory: {
          create: jest.fn().mockResolvedValue({}),
        },
        vendorInvitation: {
          findFirst: jest.fn(),
          findUnique: jest.fn(),
          create: jest.fn(),
          update: jest.fn(),
          updateMany: jest.fn(),
        },
        organization: {
          findUnique: jest.fn(),
        },
        businessProfileCompletion: {
          findUnique: jest.fn(),
        },
        auditLog: {
          create: jest.fn().mockResolvedValue({}),
        },
      };
      accessService = new VendorAccessService(
        prisma as unknown as PrismaService,
      );
      service = new VendorOnboardingService(
        prisma as unknown as PrismaService,
        accessService,
      );
    });

    it('blocks non-admin ORG_STAFF from registering, deactivating, reactivating, and managing invitations', async () => {
      await expect(
        service.selfRegisterVendor(nonAdminStaffUser, {}),
      ).rejects.toThrow(ForbiddenException);

      await expect(
        service.voluntaryDeactivate(nonAdminStaffUser, 'closing'),
      ).rejects.toThrow(ForbiddenException);

      await expect(
        service.vendorReactivate(nonAdminStaffUser, 'reopen'),
      ).rejects.toThrow(ForbiddenException);

      await expect(
        service.createInvitation(nonAdminStaffUser, { email: 'a@b.com' }),
      ).rejects.toThrow(ForbiddenException);

      prisma.vendorInvitation.findUnique.mockResolvedValueOnce({
        id: 'inv-1',
        invitedByOrgId: orgId,
        status: VendorInvitationStatus.PENDING,
      });
      await expect(
        service.revokeInvitation('inv-1', nonAdminStaffUser),
      ).rejects.toThrow(ForbiddenException);
    });

    it('allows org admin and platform admin to create/revoke invitations and register', async () => {
      prisma.vendorAccount.findUnique.mockResolvedValueOnce(null);
      prisma.vendorAccount.create.mockResolvedValueOnce({
        id: 'va-1',
        organizationId: orgId,
        status: VendorAccountStatus.PENDING_ONBOARDING,
      });
      const account = await service.selfRegisterVendor(orgAdminUser, {});
      expect(account.status).toBe(VendorAccountStatus.PENDING_ONBOARDING);

      prisma.vendorInvitation.findFirst.mockResolvedValueOnce(null);
      prisma.vendorInvitation.create.mockResolvedValueOnce({
        id: 'inv-2',
        email: 'new@vendor.com',
        organizationName: null,
        status: VendorInvitationStatus.PENDING,
        expiresAt: new Date(Date.now() + 86_400_000),
      });
      const inv = await service.createInvitation(platformAdminUser, {
        email: 'new@vendor.com',
      });
      expect(inv.token).toHaveLength(64);
    });

    it('maps Prisma P2002 on concurrent VendorAccount registration to ConflictException (409)', async () => {
      prisma.vendorAccount.findUnique.mockResolvedValueOnce(null);
      const p2002 = new Prisma.PrismaClientKnownRequestError(
        'Unique constraint failed',
        { code: 'P2002', clientVersion: '5.22.0' },
      );
      prisma.$transaction.mockRejectedValueOnce(p2002);

      await expect(
        service.selfRegisterVendor(orgAdminUser, {}),
      ).rejects.toThrow(ConflictException);

      // Unexpected errors must not be masked
      prisma.vendorAccount.findUnique.mockResolvedValueOnce(null);
      prisma.$transaction.mockRejectedValueOnce(new Error('DB connection lost'));
      await expect(
        service.selfRegisterVendor(orgAdminUser, {}),
      ).rejects.toThrow('DB connection lost');
    });

    it('rejects invitation acceptance when authenticated user email is missing', async () => {
      prisma.vendorInvitation.findUnique.mockResolvedValueOnce({
        id: 'inv-1',
        email: 'vendor@example.com',
        status: VendorInvitationStatus.PENDING,
        expiresAt: new Date(Date.now() + 60_000),
      });

      await expect(
        service.acceptInvitation(
          { ...orgAdminUser, email: '' },
          { token: 'a'.repeat(32) },
        ),
      ).rejects.toThrow(ForbiddenException);
    });

    it('prevents expired or already-accepted invitation reuse and blocks invalid status reactivation', async () => {
      prisma.vendorInvitation.findUnique.mockResolvedValueOnce({
        id: 'inv-exp',
        email: orgAdminUser.email,
        status: VendorInvitationStatus.PENDING,
        expiresAt: new Date(Date.now() - 10_000),
      });
      await expect(
        service.acceptInvitation(orgAdminUser, { token: 'a'.repeat(32) }),
      ).rejects.toThrow(BadRequestException);

      prisma.vendorInvitation.findUnique.mockResolvedValueOnce({
        id: 'inv-ok',
        email: orgAdminUser.email,
        status: VendorInvitationStatus.PENDING,
        expiresAt: new Date(Date.now() + 60_000),
      });
      prisma.vendorInvitation.updateMany.mockResolvedValueOnce({ count: 0 });
      await expect(
        service.acceptInvitation(orgAdminUser, { token: 'b'.repeat(32) }),
      ).rejects.toThrow(ConflictException);

      // Reactivation cannot bypass approval from PENDING_ONBOARDING or SUSPENDED
      prisma.vendorAccount.findUnique.mockResolvedValueOnce({
        id: 'va-1',
        organizationId: orgId,
        status: VendorAccountStatus.PENDING_ONBOARDING,
      });
      await expect(service.vendorReactivate(orgAdminUser)).rejects.toThrow(
        ForbiddenException,
      );
    });
  });

  describe('VendorAccountGuard (SUSPENDED, DEACTIVATED & Approval)', () => {
    it('blocks SUSPENDED and DEACTIVATED mutations while allowing explicit reactivation', async () => {
      const reflector = {
        getAllAndOverride: jest.fn(),
      } as unknown as Reflector;
      const prisma = {
        vendorAccount: {
          findUnique: jest.fn(),
        },
      } as unknown as PrismaService;
      const guard = new VendorAccountGuard(reflector, prisma);

      const makeCtx = (method: string) =>
        ({
          getHandler: () => ({}),
          getClass: () => ({}),
          switchToHttp: () => ({
            getRequest: () => ({ user: orgAdminUser, method }),
          }),
        }) as unknown as ExecutionContext;

      // SUSPENDED blocks POST
      (prisma.vendorAccount.findUnique as jest.Mock).mockResolvedValueOnce({
        id: 'va-1',
        organizationId: orgId,
        status: VendorAccountStatus.SUSPENDED,
      });
      (reflector.getAllAndOverride as jest.Mock).mockReturnValue(false);
      await expect(guard.canActivate(makeCtx('POST'))).rejects.toThrow(
        ForbiddenException,
      );

      // DEACTIVATED blocks POST profile/location mutations
      (prisma.vendorAccount.findUnique as jest.Mock).mockResolvedValueOnce({
        id: 'va-1',
        organizationId: orgId,
        status: VendorAccountStatus.DEACTIVATED,
      });
      (reflector.getAllAndOverride as jest.Mock).mockImplementation(
        (key: string) =>
          key === ALLOW_DEACTIVATED_VENDOR_KEY ? false : false,
      );
      await expect(guard.canActivate(makeCtx('PATCH'))).rejects.toThrow(
        ForbiddenException,
      );

      // DEACTIVATED allows explicit @AllowDeactivatedVendor() reactivation endpoint
      (prisma.vendorAccount.findUnique as jest.Mock).mockResolvedValueOnce({
        id: 'va-1',
        organizationId: orgId,
        status: VendorAccountStatus.DEACTIVATED,
      });
      (reflector.getAllAndOverride as jest.Mock).mockImplementation(
        (key: string) => key === ALLOW_DEACTIVATED_VENDOR_KEY,
      );
      await expect(guard.canActivate(makeCtx('POST'))).resolves.toBe(true);

      // Unapproved blocked when @RequireApprovedVendor() is set
      (prisma.vendorAccount.findUnique as jest.Mock).mockResolvedValueOnce({
        id: 'va-1',
        organizationId: orgId,
        status: VendorAccountStatus.PENDING_VERIFICATION,
      });
      (reflector.getAllAndOverride as jest.Mock).mockImplementation(
        (key: string) => key === REQUIRE_APPROVED_VENDOR_KEY,
      );
      await expect(guard.canActivate(makeCtx('POST'))).rejects.toThrow(
        ForbiddenException,
      );
    });
  });

  describe('Profile & Location Staff Authorization Enforcement', () => {
    let prisma: any;
    let accessService: VendorAccessService;
    let profilesService: VendorProfilesService;
    let locationsService: VendorLocationsService;
    let staffService: VendorProfileStaffService;

    beforeEach(() => {
      prisma = {
        $transaction: jest.fn((fn: (tx: any) => Promise<unknown>) => fn(prisma)),
        vendorAccount: {
          findUnique: jest.fn().mockResolvedValue({ id: 'va-1', organizationId: orgId }),
        },
        vendorBusinessProfile: {
          findUnique: jest.fn(),
          update: jest.fn(),
        },
        vendorLocation: {
          findMany: jest.fn().mockResolvedValue([]),
          findFirst: jest.fn(),
          update: jest.fn(),
          updateMany: jest.fn(),
        },
        orgStaff: {
          findUnique: jest.fn(),
        },
        vendorProfileStaff: {
          findMany: jest.fn(),
          findFirst: jest.fn(),
          create: jest.fn(),
          delete: jest.fn(),
        },
        state: { findUnique: jest.fn() },
        city: { findUnique: jest.fn() },
        suburb: { findUnique: jest.fn() },
      };
      accessService = new VendorAccessService(
        prisma as unknown as PrismaService,
      );
      profilesService = new VendorProfilesService(
        prisma as unknown as PrismaService,
        accessService,
      );
      locationsService = new VendorLocationsService(
        prisma as unknown as PrismaService,
        accessService,
      );
      staffService = new VendorProfileStaffService(
        prisma as unknown as PrismaService,
        accessService,
      );
    });

    it('blocks staff assigned to Profile A from accessing Profile B', async () => {
      prisma.vendorBusinessProfile.findUnique.mockResolvedValue({
        id: 'prof-B',
        deletedAt: null,
        vendorAccount: { id: 'va-1', organizationId: orgId },
        locations: [],
      });
      prisma.orgStaff.findUnique.mockResolvedValue({
        id: 'staff-1',
        deletedAt: null,
        permissions: ['property:read'],
      });
      prisma.vendorProfileStaff.findMany.mockResolvedValue([]);

      await expect(
        profilesService.getProfile('prof-B', nonAdminStaffUser),
      ).rejects.toThrow(ForbiddenException);
    });

    it('blocks Location A staff from accessing Location B and filters listed locations', async () => {
      prisma.vendorBusinessProfile.findUnique.mockResolvedValue({
        id: 'prof-A',
        deletedAt: null,
        vendorAccount: { id: 'va-1', organizationId: orgId },
        locations: [
          { id: 'loc-A', name: 'Loc A' },
          { id: 'loc-B', name: 'Loc B' },
        ],
      });
      prisma.orgStaff.findUnique.mockResolvedValue({
        id: 'staff-1',
        deletedAt: null,
        permissions: ['property:read'],
      });
      prisma.vendorProfileStaff.findMany.mockResolvedValue([
        { id: 'vps-1', profileId: 'prof-A', orgStaffId: 'staff-1', locationId: 'loc-A', permissions: ['*'] },
      ]);

      // Location A staff CAN view Profile A, seeing only Location A
      const prof = await profilesService.getProfile('prof-A', nonAdminStaffUser);
      expect(prof.locations.map((l: { id: string }) => l.id)).toEqual(['loc-A']);

      // Location A staff CANNOT update Location B
      await expect(
        locationsService.updateLocation('prof-A', 'loc-B', nonAdminStaffUser, {
          name: 'Tampered',
        }),
      ).rejects.toThrow(ForbiddenException);

      // listLocations filters to Location A
      await locationsService.listLocations('prof-A', nonAdminStaffUser);
      expect(prisma.vendorLocation.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { profileId: 'prof-A', id: { in: ['loc-A'] } },
        }),
      );
    });

    it('allows profile-wide staff to update locations while blocking unauthorized staff assignment', async () => {
      prisma.vendorBusinessProfile.findUnique.mockResolvedValue({
        id: 'prof-A',
        deletedAt: null,
        vendorAccount: { id: 'va-1', organizationId: orgId },
        locations: [{ id: 'loc-B' }],
      });
      prisma.orgStaff.findUnique.mockResolvedValue({
        id: 'staff-1',
        deletedAt: null,
        permissions: ['property:read'],
      });
      prisma.vendorProfileStaff.findMany.mockResolvedValue([
        { id: 'vps-global', profileId: 'prof-A', orgStaffId: 'staff-1', locationId: null, permissions: ['*'] },
      ]);
      prisma.vendorLocation.findFirst.mockResolvedValue({ id: 'loc-B', profileId: 'prof-A' });
      prisma.vendorLocation.update.mockResolvedValue({ id: 'loc-B', name: 'Updated' });

      const updated = await locationsService.updateLocation(
        'prof-A',
        'loc-B',
        nonAdminStaffUser,
        { name: 'Updated' },
      );
      expect(updated.name).toBe('Updated');

      // Unauthorized non-admin staff cannot assign or remove other staff
      await expect(
        staffService.assignStaff('prof-A', nonAdminStaffUser, {
          orgStaffId: 'staff-2',
          permissions: ['*'],
        }),
      ).rejects.toThrow(ForbiddenException);
      await expect(
        staffService.removeStaffAssignment('prof-A', 'vps-1', nonAdminStaffUser),
      ).rejects.toThrow(ForbiddenException);
    });

    it('blocks cross-org profile access and soft-deleted staff assignments', async () => {
      prisma.vendorBusinessProfile.findUnique.mockResolvedValue({
        id: 'prof-other',
        deletedAt: null,
        vendorAccount: { id: 'va-other', organizationId: otherOrgId },
      });
      await expect(
        profilesService.getProfile('prof-other', orgAdminUser),
      ).rejects.toThrow(ForbiddenException);

      prisma.vendorBusinessProfile.findUnique.mockResolvedValue({
        id: 'prof-A',
        deletedAt: null,
        vendorAccount: { id: 'va-1', organizationId: orgId },
      });
      prisma.orgStaff.findUnique.mockResolvedValue({
        id: 'staff-del',
        organizationId: orgId,
        deletedAt: new Date(),
      });
      await expect(
        staffService.assignStaff('prof-A', orgAdminUser, {
          orgStaffId: 'staff-del',
          permissions: ['*'],
        }),
      ).rejects.toThrow(NotFoundException);
    });
  });

  describe('AdminVendorController Pagination & ABN Exemption Independence', () => {
    it('safely defaults invalid pagination parameters without producing NaN', async () => {
      const onboardingMock = {
        adminListVendors: jest.fn().mockResolvedValue({ items: [], pagination: {} }),
      } as unknown as VendorOnboardingService;
      const controller = new AdminVendorController(
        onboardingMock,
        {} as VendorVerificationService,
      );

      await controller.listVendors(undefined, 'abc', '-5');
      expect(onboardingMock.adminListVendors).toHaveBeenCalledWith(undefined, 1, 20);

      await controller.listVendors(undefined, '2', '500');
      expect(onboardingMock.adminListVendors).toHaveBeenCalledWith(undefined, 2, 100);
    });

    it('supports MORE_INFO_REQUIRED and never auto-approves VendorAccount', async () => {
      const prisma = {
        user: {
          findUnique: jest.fn().mockResolvedValue({
            id: adminId,
            role: 'SUPER_ADMIN',
            orgStaffRoles: [],
          }),
        },
        orgStaff: { findFirst: jest.fn().mockResolvedValue(null) },
        businessProfileCompletion: {
          findUnique: jest.fn().mockResolvedValue({ organizationId: orgId }),
          update: jest
            .fn()
            .mockImplementation(({ data }: { data: Record<string, unknown> }) =>
              Promise.resolve({ organizationId: orgId, ...data }),
            ),
        },
        auditLog: { create: jest.fn().mockResolvedValue({}) },
        vendorAccount: { update: jest.fn() },
      };
      const requirementsEngine = {
        recalculateOrganizationVerificationStatus: jest
          .fn()
          .mockResolvedValue({}),
      };

      const adminCreds = new AdminCredentialsService(
        prisma as unknown as PrismaService,
        {} as any,
        requirementsEngine as any,
      );
      const verification = new VendorVerificationService(
        {} as BusinessCredentialsService,
        adminCreds,
      );

      const res = await verification.reviewAbnExemption(orgId, platformAdminUser, {
        decision: 'MORE_INFO_REQUIRED',
        notes: 'Please attach sole trader registration letter.',
      });
      expect(res.abnExemptionStatus).toBe(AbnExemptionStatus.MORE_INFO_REQUIRED);
      expect(prisma.vendorAccount.update).not.toHaveBeenCalled();
    });
  });
});
