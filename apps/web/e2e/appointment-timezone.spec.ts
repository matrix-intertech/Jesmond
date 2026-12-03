import { createServer } from 'node:http';
import { expect, test } from '@playwright/test';

test.use({ timezoneId: 'America/Los_Angeles' });

test('customer selects a Sydney slot, submits its UTC instant and sees the Sydney time', async ({ page }) => {
  const port = Number(process.env.PLAYWRIGHT_BOOKING_FIXTURE_PORT);
  test.skip(!port, 'Requires the Next server to use the local booking fixture as INTERNAL_API_URL');

  const timezone = 'Australia/Sydney';
  const branchId = 'sydney-booking-fixture';
  const booking = {
    id: 'booking-fixture',
    status: 'PENDING_APPROVAL',
    startTime: '2026-12-06T22:00:00.000Z',
    endTime: '2026-12-06T23:00:00.000Z',
    timezone,
    serviceName: 'Sydney consultation',
    durationMins: 60,
  };
  const branch = {
    id: branchId, name: 'Sydney Office', address: 'Sydney NSW',
    organization: { name: 'Sydney Office', timezone, businessCategory: 'SERVICES' },
  };
  const service = {
    id: 'service-fixture', name: booking.serviceName, description: 'Consultation',
    locationType: 'AT_BRANCH', durationMins: 60, price: 10000, currency: 'AUD',
  };
  const fixture = createServer((req, res) => {
    const url = req.url ?? '';
    res.setHeader('Content-Type', 'application/json');
    if (url.includes('/retail/marketplace/stores/') && url.endsWith('/catalog')) {
      res.end(JSON.stringify({ branch, products: [] }));
    } else if (url.startsWith('/api/v1/appointments/services')) {
      res.end(JSON.stringify([service]));
    } else {
      res.writeHead(404);
      res.end('{}');
    }
  });
  await new Promise<void>((resolve, reject) => {
    fixture.once('error', reject);
    fixture.listen(port, '127.0.0.1', resolve);
  });

  try {
    await page.clock.setFixedTime(new Date('2026-12-06T22:00:00.000Z'));
    await page.addInitScript(() => {
      const user = { id: 'fixture-customer', role: 'STUDENT', firstName: 'Sydney', lastName: 'Customer' };
      window.localStorage.setItem('user', JSON.stringify(user));
      window.localStorage.setItem('access_token', 'fixture.customer.token');
    });
    await page.route('**/api/v1/appointments/availability?*', async (route) => {
      const { searchParams } = new URL(route.request().url());
      const slot = {
        startTime: '09:00', endTime: '10:00',
        startsAt: booking.startTime, endsAt: booking.endTime, slotToken: 'fixture-slot', isAvailable: true,
      };
      await route.fulfill({ json: {
        availabilityDate: searchParams.get('date'),
        timezone, isBranchOpen: true, availableSlots: [slot], slots: [slot],
      } });
    });
    await page.route('**/api/v1/appointments/request', (route) =>
      route.fulfill({ status: 201, json: booking }));
    await page.route('**/api/v1/appointments/my/booking-fixture', (route) =>
      route.fulfill({ json: booking }));

    await page.goto('/businesses/store/' + branchId + '/book?step=2&serviceId=' + service.id);
    await page.getByRole('button', { name: /09:00/ }).click();
    const submitted = page.waitForRequest((req) =>
      req.method() === 'POST' && req.url().endsWith('/api/v1/appointments/request'));
    await page.getByRole('button', { name: 'Request Appointment' }).click();
    expect((await submitted).postDataJSON()).toMatchObject({
      startTime: booking.startTime, endTime: booking.endTime, timezone, slotToken: 'fixture-slot',
    });

    await page.goto('/my-appointments/' + booking.id);
    await expect(page.getByText(/09:00/)).toBeVisible();
    await expect(page.getByText(/\bDec\b/i).first()).toBeVisible();
  } finally {
    fixture.closeAllConnections();
    await new Promise<void>((resolve) => fixture.close(() => resolve()));
  }
});

