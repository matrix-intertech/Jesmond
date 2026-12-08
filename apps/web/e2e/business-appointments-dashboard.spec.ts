import { test, expect } from '@playwright/test';

test.describe('Business Appointments Dashboard (Services & Mechanics)', () => {
  const setupSession = async (
    page: any,
    businessCategory: 'SERVICES' | 'MECHANICS',
  ) => {
    const user = {
      id: 'user-biz-1',
      email: 'owner@services.jesmond.demo',
      role: 'ORG_STAFF',
      organizationId: 'org-biz-1',
      orgType: 'RETAIL',
      businessCategory,
      orgRole: 'ADMIN',
      permissions: ['*'],
      accountStatus: 'ACTIVE',
    };

    await page.addInitScript(
      ({ usr, tok }: { usr: any; tok: string }) => {
        localStorage.setItem('access_token', tok);
        localStorage.setItem('user', JSON.stringify(usr));
      },
      { usr: user, tok: 'mock-jwt-token' },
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
      await route.continue();
    });
  };

  test('renders error state without misleading zero counts and retries on click', async ({
    page,
  }) => {
    await setupSession(page, 'SERVICES');

    let attempts = 0;
    const nowIso = new Date().toISOString();
    await page.route('**/api/v1/business-appointments/timezone', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ timezone: 'Australia/Perth' }),
      });
    });

    await page.route('**/api/v1/business-appointments', async (route) => {
      attempts += 1;
      if (attempts === 1) {
        await route.fulfill({
          status: 500,
          contentType: 'application/json',
          body: JSON.stringify({ message: 'Database connection interrupted' }),
        });
        return;
      }
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify([
          {
            id: 'appt-1',
            status: 'PENDING_APPROVAL',
            startTime: nowIso,
            endTime: nowIso,
            timezone: 'Australia/Perth',
            service: { name: 'Emergency Plumbing' },
            customer: { firstName: 'Alice', lastName: 'Ng', email: 'alice@example.com' },
            branch: { name: 'Perth Central' },
          },
          {
            id: 'appt-2',
            status: 'CONFIRMED',
            startTime: nowIso,
            endTime: nowIso,
            timezone: 'Australia/Perth',
            service: { name: 'Tap Repair' },
            customer: { firstName: 'Bob', lastName: 'Lee', email: 'bob@example.com' },
            branch: { name: 'Perth Central' },
          },
        ]),
      });
    });

    await page.goto('/portal/business/appointments');

    await expect(page.getByTestId('appointments-error-state')).toBeVisible();
    await expect(
      page.getByText('Failed to fetch appointments: Database connection interrupted'),
    ).toBeVisible();
    await expect(page.getByText('All Appointments (0)')).toHaveCount(0);

    await page.getByTestId('appointments-retry-btn').click();

    await expect(page.getByText('All Appointments (2)')).toBeVisible();
    await expect(page.getByText('Pending Requests (1)')).toBeVisible();
    await expect(page.getByText("Today's Schedule (2)")).toBeVisible();
    expect(attempts).toBe(2);
  });

  test('renders genuine empty state when API returns empty array', async ({
    page,
  }) => {
    await setupSession(page, 'MECHANICS');

    await page.route('**/api/v1/business-appointments/timezone', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ timezone: 'Australia/Sydney' }),
      });
    });

    await page.route('**/api/v1/business-appointments', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify([]),
      });
    });

    await page.goto('/portal/business/appointments');

    await expect(page.getByText('All Appointments (0)')).toBeVisible();
    await expect(page.getByText('No appointments scheduled for today.')).toBeVisible();
    await expect(page.getByText('No pending appointment requests.')).toBeVisible();
  });
});
