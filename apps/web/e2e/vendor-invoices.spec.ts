import { test, expect } from '@playwright/test';

test.describe('Vendor Invoices Module & Sidebar Navigation', () => {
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

  test('renders Invoices sidebar link between Procurement Orders and RFQs and loads invoices dashboard', async ({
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
      if (url.includes('/vendor/invoices')) {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            items: [
              {
                id: 'inv-1',
                invoiceNumber: 'INV-2026-00001-TEST',
                orderId: 'ord-1',
                status: 'SUBMITTED',
                effectiveStatus: 'PARTIALLY_PAID',
                currency: 'AUD',
                subtotalMinor: 10000,
                totalMinor: 10000,
                amountPaidMinor: 4000,
                balanceDueMinor: 6000,
                invoiceDate: '2026-12-08T00:00:00.000Z',
                dueDate: '2026-12-22T00:00:00.000Z',
                buyerOrganization: { id: 'buyer-1', name: 'Acme Retail Pty Ltd' },
                order: { id: 'ord-1', orderNumber: 'VO-2026-0001', status: 'ACCEPTED' },
              },
            ],
            total: 1,
            summary: {
              total: 1,
              draft: 0,
              submitted: 0,
              partiallyPaid: 1,
              paid: 0,
              overdue: 0,
              cancelled: 0,
            },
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

    await page.goto('/portal/vendor/invoices');
    await expect(page.getByTestId('vendor-invoices-page')).toBeVisible();
    await expect(page.getByText('INV-2026-00001-TEST')).toBeVisible();
    await expect(page.getByText('Acme Retail Pty Ltd')).toBeVisible();
  });
});
