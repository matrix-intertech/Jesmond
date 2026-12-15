import { test, expect } from '@playwright/test';

test.describe('Vendor Payments UI & Demo Scenarios', () => {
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

  test('renders Vendor Payments heading, sidebar label, and confirm/dispute controls for PENDING_VERIFICATION', async ({
    page,
  }) => {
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
      if (url.includes('/vendor/payments')) {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            items: [
              {
                id: 'pay-1',
                amountMinor: 24000,
                currency: 'AUD',
                paymentMethod: 'BANK_TRANSFER',
                status: 'CONFIRMED',
                externalReference: 'EFT-DEMO-88412',
                order: { orderNumber: 'VO-DEMO-2026-0001' },
              },
              {
                id: 'pay-2',
                amountMinor: 48000,
                currency: 'AUD',
                paymentMethod: 'BANK_TRANSFER',
                status: 'PENDING_VERIFICATION',
                externalReference: 'EFT-DEMO-88495',
                order: { orderNumber: 'VO-DEMO-2026-0002' },
              },
            ],
            total: 2,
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

    await page.goto('/portal/vendor/payments');
    await expect(page.getByRole('heading', { name: 'Vendor Payments' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Vendor Payments' })).toBeVisible();
    await expect(page.getByText('EFT-DEMO-88412')).toBeVisible();
    await expect(page.getByText('EFT-DEMO-88495')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Confirm Receipt' })).toHaveCount(1);
    await expect(page.getByRole('button', { name: 'Dispute' })).toHaveCount(1);
  });
});
