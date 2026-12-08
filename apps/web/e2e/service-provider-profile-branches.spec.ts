import { test, expect } from '@playwright/test';

test.describe('Service Provider & Mechanics Business Profile and Branches Navigation', () => {
  const setupBusinessSession = async (
    page: any,
    businessCategory: 'SERVICES' | 'MECHANICS',
  ) => {
    const user = {
      id: `user-${businessCategory.toLowerCase()}`,
      email: `owner@${businessCategory.toLowerCase()}.jesmond.demo`,
      role: 'ORG_STAFF',
      organizationId: `org-${businessCategory.toLowerCase()}`,
      orgType: 'RETAIL',
      businessCategory,
      orgRole: 'ADMIN',
      permissions: ['*'],
      hasVendorAccount: false,
      hasRetailBranches: true,
    };

    await page.addInitScript(
      ({ usr }: { usr: any }) => {
        localStorage.setItem('access_token', 'mock-biz-jwt');
        localStorage.setItem('user', JSON.stringify(usr));
      },
      { usr: user },
    );

    await page.route(/\/api\/v1\//, async (route: any) => {
      const url = route.request().url();
      if (url.includes('/auth/me')) {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ user }),
        });
        return;
      }
      if (url.includes('/credentials/requirements')) {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            organizationId: user.organizationId,
            overallStatus: 'VERIFIED',
            isCompleted: true,
            requirements: [],
          }),
        });
        return;
      }
      if (url.includes('/retail/businesses/profile')) {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            name: `${businessCategory} Demo Pty Ltd`,
            type: 'RETAIL',
            businessCategory,
            timezone: 'Australia/Sydney',
            isPubliclyVisible: true,
          }),
        });
        return;
      }
      if (url.includes('/retail/businesses/location')) {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            address: '500 Elizabeth St, Melbourne VIC',
            lat: -37.807,
            lng: 144.96,
          }),
        });
        return;
      }
      if (url.includes('/retail/branches')) {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify([
            {
              id: 'branch-1',
              name: `${businessCategory} Main Workshop`,
              address: '500 Elizabeth St, Melbourne VIC',
              phone: '0390000000',
              isActive: true,
              createdAt: '2026-12-01T00:00:00.000Z',
            },
          ]),
        });
        return;
      }
      if (url.includes('/business-appointments/timezone')) {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ timezone: 'Australia/Sydney' }),
        });
        return;
      }
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify([]),
      });
    });
  };

  for (const category of ['SERVICES', 'MECHANICS'] as const) {
    test(`${category} can navigate to Business Profile and Business Branches and refresh directly`, async ({
      page,
    }) => {
      await setupBusinessSession(page, category);

      await page.goto('/portal/business/appointments');
      await expect(
        page.getByRole('heading', { name: 'Appointments Management' }),
      ).toBeVisible();

      await page.getByRole('link', { name: 'Business Profile' }).click();
      await expect(page).toHaveURL(/\/portal\/retail\/business/);
      await expect(
        page.getByRole('heading', { name: /Business Profile/i }),
      ).toBeVisible();

      await page.reload();
      await expect(page).toHaveURL(/\/portal\/retail\/business/);

      await page.getByRole('link', { name: 'Business Branches' }).click();
      await expect(page).toHaveURL(/\/portal\/retail\/branches/);
      await expect(page.getByText(`${category} Main Workshop`)).toBeVisible();

      await page.reload();
      await expect(page).toHaveURL(/\/portal\/retail\/branches/);

      // Retail-only POS and Vendor-only routes remain blocked
      await page.goto('/portal/retail/pos');
      await expect(page).not.toHaveURL(/\/portal\/retail\/pos/);

      await page.goto('/portal/vendor/profile');
      await expect(page).not.toHaveURL(/\/portal\/vendor\/profile/);
    });
  }
});
