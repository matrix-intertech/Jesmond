import { BadRequestException, ConflictException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import {
  BusinessCategory,
  OrgStatus,
  UserRole,
  VendorAccountStatus,
  VendorInvitationStatus,
} from '@prisma/client';
import { RolesGuard } from '../auth/guards/roles.guard';
import { AdminVendorController } from './controllers/admin-vendor.controller';
import { VendorRegistrationService } from './services/vendor-registration.service';

describe('VendorRegistrationService', () => {
  const makePrisma = () => {
    const tx = {
      organization: {
        create: jest.fn().mockResolvedValue({
          id: 'org-1',
          name: 'Apex Supply',
          status: OrgStatus.PENDING,
          businessCategory: BusinessCategory.RETAIL,
        }),
      },
      user: {
        create: jest.fn().mockResolvedValue({
          id: 'user-1',
          email: 'owner@apex.example',
          emailVerified: false,
        }),
      },
      orgStaff: { create: jest.fn().mockResolvedValue({}) },
      vendorAccount: {
        create: jest.fn().mockResolvedValue({
          id: 'va-1',
          status: VendorAccountStatus.PENDING_ONBOARDING,
        }),
      },
      vendorAccountStatusHistory: { create: jest.fn().mockResolvedValue({}) },
      vendorBusinessProfile: {
        create: jest.fn().mockResolvedValue({
          id: 'prof-1',
          name: 'Apex Supply',
          slug: 'apex-supply-abc123',
        }),
      },
      vendorProfileCategory: { createMany: jest.fn().mockResolvedValue({}) },
      vendorLocation: { create: jest.fn().mockResolvedValue({}) },
      vendorInvitation: {
        create: jest.fn().mockResolvedValue({
          id: 'inv-1',
          email: 'contact@apex.example',
          status: VendorInvitationStatus.PENDING,
          expiresAt: new Date(Date.now() + 86400000),
        }),
        update: jest.fn().mockResolvedValue({}),
      },
      auditLog: { create: jest.fn().mockResolvedValue({}) },
    };
    return {
      user: { findUnique: jest.fn().mockResolvedValue(null) },
      organization: { findFirst: jest.fn().mockResolvedValue(null) },
      vendorCategory: { findMany: jest.fn().mockResolvedValue([]) },
      vendorInvitation: { findUnique: jest.fn().mockResolvedValue(null) },
      $transaction: jest.fn((fn: any) => fn(tx)),
      __tx: tx,
    } as any;
  };

  it('rejects public self-registration when terms are not accepted', async () => {
    const svc = new VendorRegistrationService(makePrisma());
    await expect(
      svc.publicSelfRegister({
        legalName: 'Apex Pty Ltd',
        businessCategory: BusinessCategory.RETAIL,
        businessEmail: 'biz@apex.example',
        businessPhone: '0412345678',
        contactName: 'Alex Smith',
        address: '10 George St',
        email: 'owner@apex.example',
        password: 'StrongPassword123!',
        acceptedTerms: false,
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rejects duplicate login email', async () => {
    const prisma = makePrisma();
    prisma.user.findUnique.mockResolvedValue({ id: 'existing-user' });
    const svc = new VendorRegistrationService(prisma);

    await expect(
      svc.publicSelfRegister({
        legalName: 'Apex Pty Ltd',
        businessCategory: BusinessCategory.RETAIL,
        businessEmail: 'biz@apex.example',
        businessPhone: '0412345678',
        contactName: 'Alex Smith',
        address: '10 George St',
        email: 'owner@apex.example',
        password: 'StrongPassword123!',
        acceptedTerms: true,
      }),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('rejects duplicate ABN so public users cannot claim existing organizations', async () => {
    const prisma = makePrisma();
    prisma.organization.findFirst.mockResolvedValue({ id: 'existing-org' });
    const svc = new VendorRegistrationService(prisma);

    await expect(
      svc.publicSelfRegister({
        legalName: 'Apex Pty Ltd',
        abn: '51 824 753 556',
        businessCategory: BusinessCategory.RETAIL,
        businessEmail: 'biz@apex.example',
        businessPhone: '0412345678',
        contactName: 'Alex Smith',
        address: '10 George St',
        email: 'owner@apex.example',
        password: 'StrongPassword123!',
        acceptedTerms: true,
      }),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('creates PENDING org, PENDING_ONBOARDING vendor account, profile, location, audit log and sends OTP email', async () => {
    const prisma = makePrisma();
    const mailerProvider = {
      sendMail: jest.fn().mockResolvedValue({ success: true }),
    } as any;
    const svc = new VendorRegistrationService(prisma, mailerProvider);

    const res = await svc.publicSelfRegister({
      legalName: 'Apex Pty Ltd',
      tradingName: 'Apex Supply',
      abn: '51 824 753 556',
      businessCategory: BusinessCategory.RETAIL,
      businessEmail: 'biz@apex.example',
      businessPhone: '0412345678',
      contactName: 'Alex Smith',
      address: '10 George St',
      city: 'Sydney',
      state: 'NSW',
      postcode: '2000',
      email: 'owner@apex.example',
      password: 'StrongPassword123!',
      acceptedTerms: true,
    });

    expect(res.organization.status).toBe(OrgStatus.PENDING);
    expect(res.vendorAccount.status).toBe(VendorAccountStatus.PENDING_ONBOARDING);
    expect(prisma.__tx.organization.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: OrgStatus.PENDING,
          isPubliclyVisible: false,
          abn: '51824753556',
        }),
      }),
    );
    expect(prisma.__tx.auditLog.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ action: 'vendor.public.self_register' }),
      }),
    );
    expect(mailerProvider.sendMail).toHaveBeenCalledWith(
      expect.objectContaining({
        to: 'owner@apex.example',
        subject: expect.stringContaining('Verify your Jesmond Vendor account'),
      }),
    );
  });

  it('adminCreateVendorWithInvite creates pending vendor + invitation without plaintext password', async () => {
    const prisma = makePrisma();
    const mailerProvider = {
      sendMail: jest.fn().mockResolvedValue({ success: true }),
    } as any;
    const svc = new VendorRegistrationService(prisma, mailerProvider);

    const res = await svc.adminCreateVendorWithInvite(
      { id: 'admin-1', email: 'admin@jesmond.qa', role: 'SUPER_ADMIN' },
      {
        legalName: 'Apex Pty Ltd',
        tradingName: 'Apex Supply',
        businessCategory: BusinessCategory.RETAIL,
        contactName: 'Alex Smith',
        businessEmail: 'contact@apex.example',
        city: 'Melbourne',
        state: 'VIC',
      },
    );

    expect(res.vendorAccount.status).toBe(VendorAccountStatus.PENDING_ONBOARDING);
    expect(res.organization.status).toBe(OrgStatus.PENDING);
    expect(res.inviteUrl).toContain('/register/vendor/invite?token=');
    expect((res as any).password).toBeUndefined();
    expect(prisma.__tx.vendorInvitation.create).toHaveBeenCalled();
    expect(prisma.__tx.auditLog.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          action: 'vendor.admin.create_with_invite',
        }),
      }),
    );
    expect(mailerProvider.sendMail).toHaveBeenCalledWith(
      expect.objectContaining({
        to: 'contact@apex.example',
        subject: expect.stringContaining('invited to join Jesmond as a Vendor'),
      }),
    );
  });

  it('adminCreateVendorWithInvite rejects duplicate ABN and duplicate email', async () => {
    const prismaEmailDup = makePrisma();
    prismaEmailDup.user.findUnique.mockResolvedValue({ id: 'existing-u' });
    const svcEmailDup = new VendorRegistrationService(prismaEmailDup);
    await expect(
      svcEmailDup.adminCreateVendorWithInvite(
        { id: 'admin-1', email: 'admin@jesmond.qa', role: 'SUPER_ADMIN' },
        {
          legalName: 'Dup Email Pty Ltd',
          businessCategory: BusinessCategory.RETAIL,
          contactName: 'Jane',
          businessEmail: 'existing@apex.example',
        },
      ),
    ).rejects.toBeInstanceOf(ConflictException);

    const prismaAbnDup = makePrisma();
    prismaAbnDup.organization.findFirst.mockResolvedValue({ id: 'existing-org' });
    const svcAbnDup = new VendorRegistrationService(prismaAbnDup);
    await expect(
      svcAbnDup.adminCreateVendorWithInvite(
        { id: 'admin-1', email: 'admin@jesmond.qa', role: 'ADMIN' },
        {
          legalName: 'Dup ABN Pty Ltd',
          abn: '51 824 753 556',
          businessCategory: BusinessCategory.RETAIL,
          contactName: 'Jane',
          businessEmail: 'new@apex.example',
        },
      ),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  describe('AdminVendorController RBAC (RolesGuard)', () => {
    const makeCtx = (user: { role: UserRole; orgRole?: string; organizationId?: string }) =>
      ({
        getHandler: () => AdminVendorController.prototype.createVendorWithInvite,
        getClass: () => AdminVendorController,
        switchToHttp: () => ({
          getRequest: () => ({ user }),
        }),
      }) as any;

    const guard = new RolesGuard(new Reflector());

    it('allows SUPER_ADMIN globally', () => {
      expect(guard.canActivate(makeCtx({ role: UserRole.SUPER_ADMIN }))).toBe(true);
    });

    it('allows platform ADMIN per existing platform policy', () => {
      expect(guard.canActivate(makeCtx({ role: UserRole.ADMIN }))).toBe(true);
    });

    it('denies ORG_STAFF even when orgRole is ADMIN (prevents cross-org vendor creation)', () => {
      expect(
        guard.canActivate(
          makeCtx({
            role: UserRole.ORG_STAFF,
            orgRole: 'ADMIN',
            organizationId: 'org-buyer-1',
          }),
        ),
      ).toBe(false);
    });

    it('denies STUDENT role', () => {
      expect(guard.canActivate(makeCtx({ role: UserRole.STUDENT }))).toBe(false);
    });
  });
});
