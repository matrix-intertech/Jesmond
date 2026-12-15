import { test, expect } from '@playwright/test';

test.describe('Vendor Dashboard Top 3 Sidebar Navigation', () => {
  const businessUrl = (path: string) => {
    const url = new URL(process.env.PLAYWRIGHT_TEST_BASE_URL || 'http://localhost:3005');
    url.hostname = 'business.localhost';
    return `${url.origin}${path}`;
  };
  test.beforeEach(async ({ page }) => {
    await page.route('**/api/auth/session', async route => {
      const user = await page.evaluate(() => JSON.parse(localStorage.getItem('user') || 'null'));
      await route.fulfill({ json: { authenticated: Boolean(user), user } });
    });
  });
  const vendorUser = {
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
    vendorSubscriptionsEnabled: false,
  };

  const setupVendorMocks = async (page: any) => {
    await page.addInitScript(
      ({ usr }: { usr: any }) => {
        localStorage.setItem('access_token', 'mock-vendor-jwt');
        localStorage.setItem('user', JSON.stringify(usr));
      },
      { usr: vendorUser },
    );

    await page.route(/\/api\/v1\//, async (route: any) => {
      const url = route.request().url();
      if (url.includes('/auth/me')) {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ user: vendorUser }),
        });
        return;
      }
      if (url.includes('/credentials/requirements')) {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            organizationId: vendorUser.organizationId,
            overallStatus: 'NOT_SUBMITTED',
            isCompleted: false,
            requirements: [],
          }),
        });
        return;
      }
      if (url.includes('/vendor/account')) {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            vendorAccount: { id: 'va-1', status: 'APPROVED' },
            organization: {
              id: vendorUser.organizationId,
              name: 'Jesmond Demo Vendor Pty Ltd',
              abn: null,
              status: 'PENDING',
            },
            statusSummary: {
              vendorAccount: { code: 'APPROVED', label: 'Approved', tone: 'green', reason: null },
              businessVerification: {
                code: 'NOT_VERIFIED',
                label: 'Not Verified',
                tone: 'amber',
                guidance: 'Complete your business verification and ABN details on Verification & Licences.',
              },
            },
          }),
        });
        return;
      }
      if (url.includes('/vendor/profiles/prof-1/locations')) {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify([
            {
              id: 'loc-1',
              profileId: 'prof-1',
              name: 'Sydney HQ',
              address: '100 George St, Sydney NSW',
              postcode: '2000',
              serviceRadiusKm: 50,
              isPrimary: true,
              isActive: true,
            },
          ]),
        });
        return;
      }
      if (url.includes('/vendor/profiles')) {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify([
            {
              id: 'prof-1',
              name: 'Jesmond Commercial Supply',
              description: 'B2B wholesale supplier',
              fulfilmentOptions: ['VENDOR_DELIVERY'],
              isActive: true,
              categories: [],
            },
          ]),
        });
        return;
      }
      if (url.includes('/vendor/categories')) {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify([]),
        });
        return;
      }
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ items: [], total: 0 }),
      });
    });
  };

  test('navigates between Vendor Overview, Business Profile, and Business Branches with distinct pages and active states', async ({
    page,
  }) => {
    await setupVendorMocks(page);

    await page.goto(businessUrl('/vendor'));
    await expect(page.getByRole('heading', { name: 'Vendor Dashboard', level: 1 })).toBeVisible();

    const closeReminder = page.getByRole('button', { name: 'Close profile completion popup' });
    if (await closeReminder.isVisible()) await closeReminder.click();
    const toggleNavigation = page.getByRole('button', { name: 'Toggle navigation' });
    if (await toggleNavigation.isVisible()) await toggleNavigation.click();
    await page.getByRole('link', { name: 'Business Profile' }).click();
    await expect(page).toHaveURL(/\/vendor\/profile|\/portal\/vendor\/profile/);
    await expect(page.getByTestId('vendor-profile-page')).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Vendor Business Profile', level: 1, exact: true })).toBeVisible();

    await page.reload();
    await expect(page.getByTestId('vendor-profile-page')).toBeVisible();

    if (await closeReminder.isVisible()) await closeReminder.click();
    if (await toggleNavigation.isVisible()) await toggleNavigation.click();
    await page.getByRole('link', { name: 'Business Branches' }).click();
    await expect(page).toHaveURL(/\/vendor\/branches|\/portal\/vendor\/branches/);
    await expect(page.getByTestId('vendor-branches-page')).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Vendor Business Branches', level: 1, exact: true })).toBeVisible();
    await expect(page.getByText('Sydney HQ')).toBeVisible();

    await page.reload();
    await expect(page.getByTestId('vendor-branches-page')).toBeVisible();
  });

  test('blocks unauthorized non-vendor users from accessing protected vendor routes', async ({
    page,
  }) => {
    const nonVendorUser = {
      id: 'user-retail-1',
      email: 'retail@example.com',
      role: 'ORG_STAFF',
      organizationId: 'org-retail-1',
      orgType: 'RETAIL',
      businessCategory: 'RETAIL',
      orgRole: 'ADMIN',
      permissions: ['*'],
      hasVendorAccount: false,
      hasRetailBranches: true,
    };

    await page.addInitScript(
      ({ usr }: { usr: any }) => {
        localStorage.setItem('access_token', 'mock-retail-jwt');
        localStorage.setItem('user', JSON.stringify(usr));
      },
      { usr: nonVendorUser },
    );

    await page.route(/\/api\/v1\/auth\/me/, async (route: any) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ user: nonVendorUser }),
      });
    });

    await page.goto(businessUrl('/vendor/profile'));
    await expect(page).not.toHaveURL(/\/(?:portal\/)?vendor\/profile/);
  });
});
