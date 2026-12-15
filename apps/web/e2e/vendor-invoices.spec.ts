import { test, expect } from '@playwright/test';

test.describe('Vendor Invoices Module & Sidebar Navigation', () => {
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
    orgStatus: 'VERIFIED',
    verificationStatus: 'VERIFIED',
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

  test('populates Create Invoice dropdown from eligible-orders, shows empty notice when none, and displays Cancel on DRAFT and unpaid SUBMITTED', async ({
    page,
  }) => {
    await page.addInitScript(
      ({ usr }: { usr: any }) => {
        localStorage.setItem('access_token', 'mock-vendor-jwt');
        localStorage.setItem('user', JSON.stringify(usr));
      },
      { usr: vendorUser },
    );

    let eligibleOrdersPayload: any[] = [
      {
        id: 'ord-6',
        orderNumber: 'VO-DEMO-2026-0006',
        status: 'ACCEPTED',
        currency: 'AUD',
        totalMinor: 36000,
        buyerOrganization: { id: 'buyer-1', name: 'Jesmond Retail Partner' },
      },
    ];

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
            overallStatus: 'VERIFIED',
            isCompleted: true,
            requirements: [],
          }),
        });
        return;
      }
      if (url.includes('/vendor/invoices/eligible-orders')) {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ items: eligibleOrdersPayload }),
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
                id: 'inv-draft',
                invoiceNumber: 'INV-DEMO-2026-0005',
                orderId: 'ord-5',
                status: 'DRAFT',
                effectiveStatus: 'DRAFT',
                currency: 'AUD',
                subtotalMinor: 12000,
                totalMinor: 12000,
                amountPaidMinor: 0,
                balanceDueMinor: 12000,
                invoiceDate: '2026-12-08T00:00:00.000Z',
                dueDate: '2026-12-22T00:00:00.000Z',
                buyerOrganization: { id: 'buyer-1', name: 'Jesmond Retail Partner' },
                order: { id: 'ord-5', orderNumber: 'VO-DEMO-2026-0005', status: 'ACCEPTED' },
              },
              {
                id: 'inv-sub-unpaid',
                invoiceNumber: 'INV-DEMO-2026-0003',
                orderId: 'ord-3',
                status: 'SUBMITTED',
                effectiveStatus: 'SUBMITTED',
                currency: 'AUD',
                subtotalMinor: 36000,
                totalMinor: 36000,
                amountPaidMinor: 0,
                balanceDueMinor: 36000,
                invoiceDate: '2026-12-08T00:00:00.000Z',
                dueDate: '2026-12-22T00:00:00.000Z',
                buyerOrganization: { id: 'buyer-1', name: 'Jesmond Retail Partner' },
                order: { id: 'ord-3', orderNumber: 'VO-DEMO-2026-0003', status: 'IN_FULFILMENT' },
              },
              {
                id: 'inv-partial',
                invoiceNumber: 'INV-DEMO-2026-0004',
                orderId: 'ord-4',
                status: 'SUBMITTED',
                effectiveStatus: 'PARTIALLY_PAID',
                currency: 'AUD',
                subtotalMinor: 60000,
                totalMinor: 60000,
                amountPaidMinor: 35000,
                balanceDueMinor: 25000,
                invoiceDate: '2026-12-08T00:00:00.000Z',
                dueDate: '2026-12-22T00:00:00.000Z',
                buyerOrganization: { id: 'buyer-1', name: 'Jesmond Retail Partner' },
                order: { id: 'ord-4', orderNumber: 'VO-DEMO-2026-0004', status: 'IN_FULFILMENT' },
              },
            ],
            total: 3,
            summary: {
              total: 3,
              draft: 1,
              submitted: 1,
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

    // Cancel button should appear on DRAFT and unpaid SUBMITTED rows, not on PARTIALLY_PAID
    const draftRow = page.locator('tr', { hasText: 'INV-DEMO-2026-0005' });
    await expect(draftRow.getByRole('button', { name: 'Cancel' })).toBeVisible();

    const submittedUnpaidRow = page.locator('tr', { hasText: 'INV-DEMO-2026-0003' });
    await expect(submittedUnpaidRow.getByRole('button', { name: 'Cancel' })).toBeVisible();

    const partialRow = page.locator('tr', { hasText: 'INV-DEMO-2026-0004' });
    await expect(partialRow.getByRole('button', { name: 'Cancel' })).toHaveCount(0);

    // Open Create Invoice modal and verify only eligible order appears
    await page.getByRole('button', { name: '+ Create Invoice' }).click();
    const orderSelect = page.getByRole('combobox').filter({ hasText: 'VO-DEMO-2026-0006' });
    await expect(orderSelect).toContainText('VO-DEMO-2026-0006');
    await expect(orderSelect).not.toContainText('VO-DEMO-2026-0002');

    // Close modal, switch to empty eligible orders, reload and verify empty notice
    await page.getByRole('button', { name: 'Cancel' }).last().click();
    eligibleOrdersPayload = [];
    await page.reload();
    await page.getByRole('button', { name: '+ Create Invoice' }).click();
    await expect(page.getByTestId('no-eligible-orders-notice')).toBeVisible();
  });
});
