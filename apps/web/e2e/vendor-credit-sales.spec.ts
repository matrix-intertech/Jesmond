import { test, expect } from '@playwright/test';

test.describe('Vendor Invoice History & Credit Sales Navigation', () => {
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

  test('renders Credit Sales summary cards, outstanding table, and Invoice History sidebar label', async ({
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
      if (url.includes('/vendor/invoices/credit-sales')) {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            currency: 'AUD',
            summary: {
              totalCreditSalesMinor: 168000,
              totalOutstandingMinor: 109000,
              partiallyPaidCount: 1,
              partiallyPaidBalanceMinor: 25000,
              overdueAmountMinor: 48000,
              overdueCount: 1,
              fullyPaidCount: 1,
              fullyPaidAmountMinor: 24000,
            },
            items: [
              {
                id: 'inv-2',
                invoiceNumber: 'INV-DEMO-2026-0002',
                orderId: 'ord-2',
                effectiveStatus: 'OVERDUE',
                isOverdue: true,
                currency: 'AUD',
                totalMinor: 48000,
                amountPaidMinor: 0,
                balanceDueMinor: 48000,
                invoiceDate: '2026-11-18T00:00:00.000Z',
                dueDate: '2026-12-03T00:00:00.000Z',
                buyerOrganization: { id: 'buyer-1', name: 'Jesmond Demo Buyer Hospitality (DEMO)' },
                order: { id: 'ord-2', orderNumber: 'VO-DEMO-2026-0002', status: 'ACCEPTED' },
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

    await page.goto('/portal/vendor/credit-sales');
    await expect(page.getByTestId('vendor-credit-sales-page')).toBeVisible();
    await expect(page.getByRole('link', { name: 'Invoice History' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Credit Sales' })).toBeVisible();
    await expect(page.getByText('INV-DEMO-2026-0002')).toBeVisible();
    await expect(page.getByText('AUD 1090.00')).toBeVisible();
  });
});
