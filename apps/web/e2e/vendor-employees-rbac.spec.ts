import { test, expect } from '@playwright/test';

test.describe('Vendor Employee Management & Permission Gating', () => {
  const ownerUser = {
    id: '90000000-0000-4000-8000-000000000002',
    email: 'demo-vendor@jesmond.demo',
    role: 'ORG_STAFF',
    organizationId: '90000000-0000-4000-8000-000000000001',
    orgType: 'RETAIL',
    businessCategory: 'RETAIL',
    orgRole: 'ADMIN',
    permissions: ['*'],
    hasVendorAccount: true,
    vendorAccountStatus: 'APPROVED',
    hasRetailBranches: false,
    isVendorOwner: true,
    vendorPermissions: ['*'],
  };

  test('owner sees Employees, Roles & Permissions, and Activity Logs and loads employee table', async ({
    page,
  }) => {
    await page.addInitScript(
      ({ usr }: { usr: any }) => {
        localStorage.setItem('access_token', 'mock-owner-jwt');
        localStorage.setItem('user', JSON.stringify(usr));
      },
      { usr: ownerUser },
    );

    await page.route(/\/api\/v1\//, async (route: any) => {
      const url = route.request().url();
      if (url.includes('/auth/me')) {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ user: ownerUser }),
        });
        return;
      }
      if (url.includes('/credentials/requirements')) {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            organizationId: ownerUser.organizationId,
            overallStatus: 'NOT_SUBMITTED',
            isCompleted: false,
            requirements: [],
          }),
        });
        return;
      }
      if (url.includes('/vendor/employees')) {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            items: [
              {
                id: 'emp-owner',
                email: 'demo-vendor@jesmond.demo',
                firstName: 'Demo',
                lastName: 'Vendor',
                status: 'ACTIVE',
                isOwner: true,
                branchScope: 'ALL_BRANCHES',
                vendorRole: { id: 'role-owner', name: 'Owner', slug: 'owner' },
              },
            ],
            total: 1,
          }),
        });
        return;
      }
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ items: [], total: 0 }),
      });
    });

    await page.goto('/portal/vendor/employees');
    await expect(page.getByTestId('vendor-employees-page')).toBeVisible();
    await expect(page.getByRole('link', { name: 'Employees' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Roles & Permissions' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Activity Logs' })).toBeVisible();
    await expect(page.getByText('demo-vendor@jesmond.demo')).toBeVisible();
  });

  test('restricted employee hides unauthorized sidebar items and blocks protected pages', async ({
    page,
  }) => {
    const restrictedUser = {
      ...ownerUser,
      id: 'user-emp-1',
      email: 'readonly@jesmond.demo',
      orgRole: 'ORG_STAFF',
      permissions: ['vendor.overview.view', 'vendor.orders.view'],
      isVendorOwner: false,
      vendorRoleSlug: 'employee',
      vendorPermissions: ['vendor.overview.view', 'vendor.orders.view'],
    };

    await page.addInitScript(
      ({ usr }: { usr: any }) => {
        localStorage.setItem('access_token', 'mock-emp-jwt');
        localStorage.setItem('user', JSON.stringify(usr));
      },
      { usr: restrictedUser },
    );

    await page.route(/\/api\/v1\//, async (route: any) => {
      const url = route.request().url();
      if (url.includes('/auth/me')) {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ user: restrictedUser }),
        });
        return;
      }
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ items: [], total: 0 }),
      });
    });

    await page.goto('/portal/vendor/employees');
    await expect(page.getByText(/Access restricted: missing permission/i)).toBeVisible();
    await expect(page.getByRole('link', { name: 'Roles & Permissions' })).toHaveCount(0);
    await expect(page.getByRole('link', { name: 'Invoice History' })).toHaveCount(0);
  });
});
