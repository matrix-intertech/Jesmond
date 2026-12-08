import { ForbiddenException } from '@nestjs/common';
import { OrgType, UserRole, VendorAccountStatus } from '@prisma/client';
import { JwtStrategy } from './strategies/jwt.strategy';
import { SsoService } from './services/sso.service';

describe('Vendor Dashboard Auth & Organization Context', () => {
  it('JwtStrategy.validate returns hasVendorAccount, vendorAccountStatus, and hasRetailBranches for VendorAccount user', async () => {
    const prisma: any = {
      user: {
        findUnique: jest.fn().mockResolvedValue({
          id: '90000000-0000-4000-8000-000000000002',
          email: 'demo-vendor@jesmond.demo',
          role: UserRole.ORG_STAFF,
          accountStatus: 'ACTIVE',
          deletedAt: null,
          orgStaffRoles: [
            {
              organizationId: '90000000-0000-4000-8000-000000000001',
              role: 'ADMIN',
              permissions: ['*'],
              retailBranchId: null,
              deletedAt: null,
              branches: [],
              organization: {
                id: '90000000-0000-4000-8000-000000000001',
                type: OrgType.RETAIL,
                businessCategory: 'RETAIL',
                deletedAt: null,
                vendorAccount: {
                  id: '90000000-0000-4000-8000-000000000004',
                  status: VendorAccountStatus.APPROVED,
                },
                _count: { RetailBranch: 0 },
              },
            },
          ],
        }),
      },
      session: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'sess-1',
          isRevoked: false,
          expiresAt: new Date(Date.now() + 60000),
        }),
      },
    };

    const strategy = new JwtStrategy(prisma);
    const req: any = { headers: {} };
    const result = await strategy.validate(req, {
      sub: '90000000-0000-4000-8000-000000000002',
      sessionId: 'sess-1',
    });

    expect(result.organizationId).toBe(
      '90000000-0000-4000-8000-000000000001',
    );
    expect(result.hasVendorAccount).toBe(true);
    expect(result.vendorAccountStatus).toBe(VendorAccountStatus.APPROVED);
    expect(result.hasRetailBranches).toBe(false);
    expect(result.vendorSubscriptionsEnabled).toBe(false);

    // Unauthorized X-Organization-Id must still be rejected with 403
    await expect(
      strategy.validate(
        { headers: { 'x-organization-id': 'foreign-org-id' } },
        {
          sub: '90000000-0000-4000-8000-000000000002',
          sessionId: 'sess-1',
        },
      ),
    ).rejects.toThrow(ForbiddenException);
  });

  it('SsoService.checkBusinessAccess exposes vendor flags and distinguishes Vendor-only from Retail+Vendor', async () => {
    const prisma: any = {
      user: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'user-multi',
          email: 'multi@example.com',
          role: UserRole.ORG_STAFF,
          deletedAt: null,
          orgStaffRoles: [
            {
              organizationId: 'org-vendor-only',
              role: 'ADMIN',
              permissions: ['*'],
              retailBranchId: null,
              organization: {
                id: 'org-vendor-only',
                name: 'Vendor Only',
                type: OrgType.RETAIL,
                businessCategory: 'RETAIL',
                status: 'PENDING',
                vendorAccount: {
                  id: 'va-1',
                  status: VendorAccountStatus.APPROVED,
                },
                _count: { RetailBranch: 0 },
              },
            },
            {
              organizationId: 'org-retail-only',
              role: 'ADMIN',
              permissions: ['*'],
              retailBranchId: 'br-1',
              organization: {
                id: 'org-retail-only',
                name: 'Retail Only',
                type: OrgType.RETAIL,
                businessCategory: 'RETAIL',
                status: 'VERIFIED',
                vendorAccount: null,
                _count: { RetailBranch: 2 },
              },
            },
          ],
        }),
      },
    };

    const ssoService = new SsoService(prisma, {} as any, {} as any);
    const res = await ssoService.checkBusinessAccess('user-multi');

    expect(res.requiresOrganizationSelection).toBe(true);
    expect(res.organizations).toHaveLength(2);
    expect(res.organizations[0]).toMatchObject({
      organizationId: 'org-vendor-only',
      hasVendorAccount: true,
      vendorAccountStatus: VendorAccountStatus.APPROVED,
      hasRetailBranches: false,
    });
    expect(res.organizations[1]).toMatchObject({
      organizationId: 'org-retail-only',
      hasVendorAccount: false,
      vendorAccountStatus: null,
      hasRetailBranches: true,
      vendorSubscriptionsEnabled: false,
    });
  });

  it('exposes vendorSubscriptionsEnabled from FeatureFlag VENDOR_SUBSCRIPTIONS_ENABLED in JwtStrategy and SsoService', async () => {
    const featureFlagFindUnique = jest
      .fn()
      .mockResolvedValueOnce({ enabled: false })
      .mockResolvedValueOnce({ enabled: true })
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ enabled: true });

    const prisma: any = {
      user: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'vendor-user-1',
          email: 'vendor@example.com',
          role: UserRole.ORG_STAFF,
          accountStatus: 'ACTIVE',
          deletedAt: null,
          orgStaffRoles: [
            {
              organizationId: 'org-vendor-1',
              role: 'ADMIN',
              permissions: ['*'],
              retailBranchId: null,
              deletedAt: null,
              branches: [],
              organization: {
                id: 'org-vendor-1',
                name: 'Vendor Org',
                type: OrgType.RETAIL,
                businessCategory: 'RETAIL',
                status: 'PENDING',
                deletedAt: null,
                vendorAccount: {
                  id: 'va-1',
                  status: VendorAccountStatus.APPROVED,
                },
                _count: { RetailBranch: 0 },
              },
            },
          ],
        }),
      },
      session: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'sess-1',
          isRevoked: false,
          expiresAt: new Date(Date.now() + 60000),
        }),
      },
      featureFlag: {
        findUnique: featureFlagFindUnique,
      },
    };

    const strategy = new JwtStrategy(prisma);
    const jwtOff = await strategy.validate(
      { headers: {} } as any,
      { sub: 'vendor-user-1', sessionId: 'sess-1' },
    );
    expect(jwtOff.vendorSubscriptionsEnabled).toBe(false);

    const jwtOn = await strategy.validate(
      { headers: {} } as any,
      { sub: 'vendor-user-1', sessionId: 'sess-1' },
    );
    expect(jwtOn.vendorSubscriptionsEnabled).toBe(true);

    const ssoService = new SsoService(prisma, {} as any, {} as any);
    const ssoMissing = await ssoService.checkBusinessAccess('vendor-user-1');
    expect(ssoMissing.activeOrganization?.vendorSubscriptionsEnabled).toBe(
      false,
    );

    const ssoOn = await ssoService.checkBusinessAccess('vendor-user-1');
    expect(ssoOn.activeOrganization?.vendorSubscriptionsEnabled).toBe(true);
  });
});
