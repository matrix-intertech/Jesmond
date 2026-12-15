import { test, expect } from '@playwright/test';

const user = { id: 'u', email: 'vendor@example.com', role: 'ORG_STAFF', organizationId: 'org', orgType: 'RETAIL', businessCategory: 'RETAIL', orgRole: 'ADMIN', permissions: ['*'], hasVendorAccount: true, vendorAccountStatus: 'APPROVED' };

async function setup(page: import('@playwright/test').Page, initialStatus: string, fail = false) {
  await page.context().addCookies(['business-session', 'jesmond_sso_session'].map(name => ({ name, value: 'mock-session', domain: 'business.localhost', path: '/' })));
  await page.route('**/api/auth/session', route => route.fulfill({ json: { authenticated: true, user, organizationId: user.organizationId } }));
  await page.addInitScript(u => { localStorage.setItem('access_token', 'mock-token'); localStorage.setItem('user', JSON.stringify(u)); }, user);
  let status = initialStatus;
  let attempts = 0;
  await page.route(/\/api\/v1\//, async route => {
    const url = route.request().url();
    if (url.includes('/quotations/quote-1/withdraw')) {
      attempts++;
      if (fail && attempts === 1) return route.fulfill({ status: 409, json: { message: 'Quotation can no longer be withdrawn.' } });
      status = 'WITHDRAWN';
      return route.fulfill({ json: { status } });
    }
    if (url.includes('/vendor/quotations')) return route.fulfill({ json: { items: [{ id: 'quote-1', quoteNumber: 'QT-1', status, currency: 'AUD', totalMinor: 100 }], pagination: { totalPages: 1 } } });
    if (url.includes('/auth/me')) return route.fulfill({ json: { user } });
    return route.fulfill({ json: { items: [], pagination: { totalPages: 1 } } });
  });
  const host = new URL(process.env.PLAYWRIGHT_TEST_BASE_URL || 'http://localhost:3005');
  host.hostname = 'business.localhost';
  await page.goto(`${host.origin}/vendor/rfqs`);
  await expect(page.getByText('Quote #QT-1')).toBeVisible();
  return () => attempts;
}

for (const status of ['SUBMITTED', 'VIEWED', 'DRAFT']) {
  test(`withdraws a ${status} quotation after confirmation`, async ({ page }) => {
    const attempts = await setup(page, status);
    page.once('dialog', dialog => dialog.dismiss());
    await page.getByRole('button', { name: 'Withdraw' }).click();
    expect(attempts()).toBe(0);
    page.once('dialog', dialog => dialog.accept());
    await page.getByRole('button', { name: 'Withdraw' }).click();
    await expect(page.getByText('Quotation withdrawn.')).toBeVisible();
    await expect(page.getByText('WITHDRAWN', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Withdraw' })).toHaveCount(0);
    expect(attempts()).toBe(1);
  });
}

test('does not offer withdrawal for ineligible quotation statuses', async ({ page }) => {
  for (const status of ['ACCEPTED', 'REJECTED', 'EXPIRED', 'WITHDRAWN', 'SUPERSEDED']) {
    await setup(page, status);
    await expect(page.getByRole('button', { name: 'Withdraw' })).toHaveCount(0);
    await page.unrouteAll({ behavior: 'wait' });
  }
});

test('shows a failed withdrawal and allows retry', async ({ page }) => {
  const attempts = await setup(page, 'VIEWED', true);
  page.on('dialog', dialog => dialog.accept());
  await page.getByRole('button', { name: 'Withdraw' }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'Quotation can no longer be withdrawn.' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Withdraw' })).toBeEnabled();
  await page.getByRole('button', { name: 'Withdraw' }).click();
  await expect(page.getByText('WITHDRAWN', { exact: true })).toBeVisible();
  expect(attempts()).toBe(2);
});
