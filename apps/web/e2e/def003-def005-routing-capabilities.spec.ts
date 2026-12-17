import { test, expect } from '@playwright/test';
import {
  CategoryCapabilities,
  canUseBusinessCapability,
} from '../utils/capabilities';
import {
  getDashboardRouteForUser,
  getHostAwareDashboardRouteForUser,
  isAuthorizedRouteForUser,
  resolvePortalRouteForHost,
} from '../utils/auth';
import { buildApiEndpointUrl, getApiUrl, handleApiError } from '../utils/api';
import { resolveBusinessAuthDestination } from '../utils/sso';

test.describe('DEF-003: Food Capabilities & Route Authorization', () => {
  test('CategoryCapabilities.FOOD maps only MENU, MENU_ITEMS, and ORDERS', () => {
    expect(CategoryCapabilities.FOOD).toEqual([
      'MENU',
      'MENU_ITEMS',
      'ORDERS',
    ]);
    expect(canUseBusinessCapability('FOOD', 'MENU')).toBe(true);
    expect(canUseBusinessCapability('FOOD', 'MENU_ITEMS')).toBe(true);
    expect(canUseBusinessCapability('FOOD', 'ORDERS')).toBe(true);
    expect(canUseBusinessCapability('FOOD', 'POS')).toBe(false);
    expect(canUseBusinessCapability('FOOD', 'INVENTORY')).toBe(false);
    expect(canUseBusinessCapability('FOOD', 'APPOINTMENTS')).toBe(false);
  });

  test('isAuthorizedRouteForUser isolates Food portal routes from Retail, Services, Mechanics, and Students', () => {
    const foodAdmin = {
      role: 'ORG_STAFF' as const,
      orgType: 'RETAIL' as const,
      businessCategory: 'FOOD',
      orgRole: 'ADMIN',
    };
    const retailAdmin = {
      role: 'ORG_STAFF' as const,
      orgType: 'RETAIL' as const,
      businessCategory: 'RETAIL',
      orgRole: 'ADMIN',
    };
    const servicesAdmin = {
      role: 'ORG_STAFF' as const,
      orgType: 'RETAIL' as const,
      businessCategory: 'SERVICES',
      orgRole: 'ADMIN',
    };
    const student = { role: 'STUDENT' as const };

    expect(isAuthorizedRouteForUser(foodAdmin, '/portal/business/orders')).toBe(true);
    expect(isAuthorizedRouteForUser(foodAdmin, '/portal/business/menu')).toBe(true);
    expect(isAuthorizedRouteForUser(foodAdmin, '/portal/business/kitchen')).toBe(true);
    expect(isAuthorizedRouteForUser(foodAdmin, '/portal/retail')).toBe(false);

    expect(isAuthorizedRouteForUser(retailAdmin, '/portal/business/orders')).toBe(false);
    expect(isAuthorizedRouteForUser(retailAdmin, '/portal/business/menu')).toBe(false);
    expect(isAuthorizedRouteForUser(retailAdmin, '/portal/business/kitchen')).toBe(false);
    expect(isAuthorizedRouteForUser(retailAdmin, '/portal/retail')).toBe(true);

    expect(isAuthorizedRouteForUser(servicesAdmin, '/portal/business/orders')).toBe(false);
    expect(isAuthorizedRouteForUser(servicesAdmin, '/portal/business/kitchen')).toBe(false);
    expect(isAuthorizedRouteForUser(student, '/portal/business/orders')).toBe(false);
    expect(isAuthorizedRouteForUser(student, '/portal/business/menu')).toBe(false);
    expect(isAuthorizedRouteForUser(student, '/portal/business/kitchen')).toBe(false);
  });
});

test.describe('DEF-005: Host-Aware Business Login Routing', () => {
  test('maps business categories to valid /portal/* routes on localhost and preserves canonical routes on business.*', () => {
    const cases = [
      {
        label: 'Retail ADMIN',
        user: { role: 'ORG_STAFF' as const, orgType: 'RETAIL' as const, businessCategory: 'RETAIL' },
        localRoute: '/portal/retail',
        businessHostRoute: '/retail',
      },
      {
        label: 'Service Provider ADMIN',
        user: { role: 'ORG_STAFF' as const, orgType: 'RETAIL' as const, businessCategory: 'SERVICES' },
        localRoute: '/portal/business/appointments',
        businessHostRoute: '/services',
      },
      {
        label: 'Rentals ADMIN',
        user: { role: 'ORG_STAFF' as const, orgType: 'RETAIL' as const, businessCategory: 'RENTALS' },
        localRoute: '/portal/business/appointments',
        businessHostRoute: '/rentals',
      },
      {
        label: 'Mechanic ADMIN',
        user: { role: 'ORG_STAFF' as const, orgType: 'RETAIL' as const, businessCategory: 'MECHANICS' },
        localRoute: '/portal/business/appointments',
        businessHostRoute: '/mechanics',
      },
      {
        label: 'Food ADMIN',
        user: { role: 'ORG_STAFF' as const, orgType: 'RETAIL' as const, businessCategory: 'FOOD' },
        localRoute: '/portal/business/orders',
        businessHostRoute: '/food',
      },
      {
        label: 'Vendor ADMIN',
        user: {
          role: 'ORG_STAFF' as const,
          orgType: 'RETAIL' as const,
          businessCategory: 'RETAIL',
          hasVendorAccount: true,
          hasRetailBranches: false,
        },
        localRoute: '/portal/vendor',
        businessHostRoute: '/vendor',
      },
      {
        label: 'Accommodation Provider ADMIN',
        user: { role: 'ORG_STAFF' as const, orgType: 'PROVIDER' as const, businessCategory: 'ACCOMMODATION' },
        localRoute: '/portal',
        businessHostRoute: '/accommodation',
      },
    ];

    for (const tc of cases) {
      expect(getDashboardRouteForUser(tc.user)).toBe(tc.businessHostRoute);
      expect(getHostAwareDashboardRouteForUser(tc.user, false)).toBe(tc.localRoute);
      expect(getHostAwareDashboardRouteForUser(tc.user, true)).toBe(tc.businessHostRoute);
      expect(resolvePortalRouteForHost(tc.businessHostRoute, false)).toBe(tc.localRoute);
      expect(resolvePortalRouteForHost(tc.businessHostRoute, true)).toBe(tc.businessHostRoute);
    }
  });

  test('resolveBusinessAuthDestination respects localhost vs business.jesmond.com.au', () => {
    const origWindow = (globalThis as any).window;
    try {
      const user = {
        id: 'u-food-1',
        email: 'food@jesmond.local',
        role: 'ORG_STAFF' as const,
        orgType: 'RETAIL' as const,
        businessCategory: 'FOOD',
        firstName: 'Food',
        lastName: 'Admin',
      };

      (globalThis as any).window = { location: { hostname: 'localhost' } };
      const localRes = resolveBusinessAuthDestination(user as any, {
        hasBusinessAccess: true,
        organizations: [],
      });
      expect(localRes).toMatchObject({
        action: 'redirect',
        destination: '/portal/business/orders',
      });

      (globalThis as any).window = {
        location: { hostname: 'business.jesmond.com.au' },
      };
      const prodRes = resolveBusinessAuthDestination(user as any, {
        hasBusinessAccess: true,
        organizations: [],
      });
      expect(prodRes).toMatchObject({
        action: 'redirect',
        destination: '/food',
      });
    } finally {
      (globalThis as any).window = origWindow;
    }
  });
});

test.describe('DEF-003/DEF-005 Regression Fixes: Food Orders URL & Unauthorized Redirects', () => {
  test('buildApiEndpointUrl handles empty same-origin getApiUrl() and explicit base URLs without throwing', async () => {
    const origWindow = (globalThis as any).window;
    try {
      (globalThis as any).window = { location: { hostname: 'localhost' } };
      expect(getApiUrl()).toBe('');

      expect(
        buildApiEndpointUrl('/api/v1/food/business/orders', {
          status: undefined,
          limit: 50,
        }),
      ).toBe('/api/v1/food/business/orders?limit=50');

      expect(
        buildApiEndpointUrl('/api/v1/food/business/orders', {
          status: 'PENDING',
          limit: 50,
        }),
      ).toBe('/api/v1/food/business/orders?status=PENDING&limit=50');

      expect(
        buildApiEndpointUrl(
          '/api/v1/food/business/orders',
          { status: 'READY', limit: 50 },
          'http://127.0.0.1:3001/',
        ),
      ).toBe('http://127.0.0.1:3001/api/v1/food/business/orders?status=READY&limit=50');

      const fake403 = new Response('{}', { status: 403 });
      expect(await handleApiError(fake403)).toBe('forbidden');
    } finally {
      (globalThis as any).window = origWindow;
    }
  });

  test('unauthorized portal fallback resolves to valid /portal/* routes on localhost and canonical routes on business.*', () => {
    const retailAdmin = {
      role: 'ORG_STAFF' as const,
      orgType: 'RETAIL' as const,
      businessCategory: 'RETAIL',
      orgRole: 'ADMIN',
    };
    const retailStaff = {
      role: 'ORG_STAFF' as const,
      orgType: 'RETAIL' as const,
      businessCategory: 'RETAIL',
      orgRole: 'ORG_STAFF',
    };
    const foodStaff = {
      role: 'ORG_STAFF' as const,
      orgType: 'RETAIL' as const,
      businessCategory: 'FOOD',
      orgRole: 'ORG_STAFF',
    };

    expect(isAuthorizedRouteForUser(retailAdmin, '/portal/business/orders')).toBe(false);
    expect(isAuthorizedRouteForUser(retailStaff, '/portal/business/menu')).toBe(false);
    expect(isAuthorizedRouteForUser(foodStaff, '/portal/retail')).toBe(false);

    expect(getHostAwareDashboardRouteForUser(retailAdmin, false)).toBe('/portal/retail');
    expect(getHostAwareDashboardRouteForUser(retailStaff, false)).toBe('/portal/retail');
    expect(getHostAwareDashboardRouteForUser(foodStaff, false)).toBe('/portal/business/orders');

    expect(getHostAwareDashboardRouteForUser(retailAdmin, true)).toBe('/retail');
    expect(getHostAwareDashboardRouteForUser(foodStaff, true)).toBe('/food');
  });
});
