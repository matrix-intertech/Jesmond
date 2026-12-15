import { test, expect, Page } from '@playwright/test';

const BUYER_HOST = 'http://business.localhost:3005';

const buyerUser = {
  id: '90000000-0000-4000-8000-000000000011',
  email: 'demo-buyer@jesmond.demo',
  role: 'ORG_STAFF',
  organizationId: '90000000-0000-4000-8000-000000000010',
  orgType: 'RETAIL',
  businessCategory: 'RETAIL',
  orgRole: 'ORG_STAFF',
  permissions: ['buyer.marketplace.view', 'buyer.saved_suppliers.manage'],
  hasVendorAccount: false,
  vendorAccountStatus: null,
  hasRetailBranches: false,
  vendorSubscriptionsEnabled: false,
};

async function setupAuthenticatedSession(page: Page, usr: any) {
  await page.context().addCookies([
    {
      name: 'business-session',
      value: 'mock-e2e-session-handle',
      domain: 'business.localhost',
      path: '/',
    },
    {
      name: 'jesmond_sso_session',
      value: '1',
      domain: 'business.localhost',
      path: '/',
    },
  ]);

  await page.addInitScript(
    ({ userObj }: { userObj: any }) => {
      localStorage.setItem(
        'access_token',
        'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiI5MDAwMDAwMC0wMDAwLTQwMDAtODAwMC0wMDAwMDAwMDAwMTEifQ.mock-sig',
      );
      localStorage.setItem('user', JSON.stringify(userObj));
      if (userObj.organizationId) {
        sessionStorage.setItem(
          'jesmond_selected_organization_id',
          userObj.organizationId,
        );
      }
    },
    { userObj: usr },
  );

  await page.route('**/api/auth/session', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        authenticated: true,
        user: usr,
        organizationId: usr.organizationId || null,
      }),
    });
  });
}

function attachConsoleAndHydrationListeners(page: Page) {
  const errors: string[] = [];
  page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      const txt = msg.text();
      if (
        txt.includes('favicon') ||
        txt.includes('Failed to load resource: the server responded with a status of 409') ||
        txt.includes('Failed to load resource: the server responded with a status of 500')
      ) {
        return;
      }
      errors.push(`console.error: ${txt}`);
    }
  });
  return errors;
}

test.describe('Buyer Marketplace Phase 1 & Phase 2 E2E', () => {
  test('full buyer journey: dashboard, discover search/filters/pagination, profile modal, save/duplicate/remove, and layout responsiveness', async ({
    page,
  }) => {
    const errors = attachConsoleAndHydrationListeners(page);
    await setupAuthenticatedSession(page, buyerUser);

    let isSaved = false;
    let triggerDuplicateOnSave = false;
    let triggerDeleteFailure = false;

    const prof1 = {
      profileId: 'prof-1',
      vendorAccountId: 'va-1',
      name: 'Sydney Coffee Roasters',
      slug: 'sydney-coffee-roasters',
      description: 'Specialty Australian wholesale coffee beans and syrups',
      logoUrl: null,
      fulfilmentOptions: ['VENDOR_DELIVERY'],
      verificationStatus: 'VERIFIED',
      isVerifiedBusiness: true,
      publishedOfferingsCount: 2,
      categories: [{ id: 'cat-1', name: 'Beverages', slug: 'beverages' }],
      primaryLocation: {
        id: 'loc-1',
        name: 'Alexandria Roastery',
        suburb: 'Alexandria',
        city: 'Sydney',
        state: 'NSW',
        country: 'Australia',
        postcode: '2015',
      },
    };

    const prof2 = {
      profileId: 'prof-2',
      vendorAccountId: 'va-2',
      name: 'Melbourne Packaging Co',
      slug: 'melbourne-packaging',
      description: 'Eco takeaway cups and boxes',
      logoUrl: null,
      fulfilmentOptions: ['BUYER_PICKUP'],
      verificationStatus: 'PARTIALLY_VERIFIED',
      isVerifiedBusiness: false,
      publishedOfferingsCount: 1,
      categories: [{ id: 'cat-2', name: 'Packaging', slug: 'packaging' }],
      primaryLocation: {
        id: 'loc-2',
        name: 'Port Melbourne Hub',
        suburb: 'Port Melbourne',
        city: 'Melbourne',
        state: 'VIC',
        country: 'Australia',
        postcode: '3207',
      },
    };

    await page.route(/\/api\/v1\//, async (route) => {
      const req = route.request();
      const url = new URL(req.url());
      const path = url.pathname;

      if (path.endsWith('/auth/me')) {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ user: buyerUser }),
        });
        return;
      }

      if (path.includes('/credentials/requirements')) {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            organizationId: buyerUser.organizationId,
            overallStatus: 'VERIFIED',
            isCompleted: true,
            requirements: [],
          }),
        });
        return;
      }

      if (path.endsWith('/buyer/me') || path.endsWith('/buyer/dashboard')) {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            user: {
              id: buyerUser.id,
              email: buyerUser.email,
              orgRole: 'ORG_STAFF',
              permissions: buyerUser.permissions,
            },
            organization: {
              id: buyerUser.organizationId,
              name: 'Jesmond Demo Buyer Hospitality (DEMO)',
              abn: '98 765 432 109',
              orgType: 'RETAIL',
              businessCategory: 'RETAIL',
              status: 'VERIFIED',
            },
            verification: { overallStatus: 'VERIFIED', isVerified: true },
            buyerEligibility: {
              isEligible: true,
              canDiscoverSuppliers: true,
              canSubmitRfqAndProcure: true,
              ineligibleReason: null,
            },
            branchContext: { retailBranchId: null, branchIds: [] },
            summary: {
              savedSuppliersCount: isSaved ? 1 : 0,
              publishedSuppliersCount: 2,
            },
            recentSavedSuppliers: isSaved
              ? [
                  {
                    id: 'saved-1',
                    vendorAccountId: 'va-1',
                    profileId: 'prof-1',
                    name: prof1.name,
                    logoUrl: null,
                    description: prof1.description,
                    verificationStatus: 'VERIFIED',
                    savedAt: '2026-12-09T00:00:00.000Z',
                  },
                ]
              : [],
            featuredCategories: [
              { id: 'cat-1', name: 'Beverages', slug: 'beverages' },
              { id: 'cat-2', name: 'Packaging', slug: 'packaging' },
            ],
          }),
        });
        return;
      }

      if (path.endsWith('/buyer/suppliers/filters')) {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            categories: [
              { id: 'cat-1', name: 'Beverages', slug: 'beverages' },
              { id: 'cat-2', name: 'Packaging', slug: 'packaging' },
            ],
            countries: [{ id: 'country-au', isoCode: 'AU', name: 'Australia' }],
            states: [
              { id: 'state-nsw', code: 'NSW', name: 'New South Wales', countryId: 'country-au' },
              { id: 'state-vic', code: 'VIC', name: 'Victoria', countryId: 'country-au' },
            ],
            cities: [{ id: 'city-syd', name: 'Sydney', stateId: 'state-nsw' }],
            suburbs: [{ id: 'sub-alex', name: 'Alexandria', cityId: 'city-syd', stateId: 'state-nsw' }],
          }),
        });
        return;
      }

      if (path.endsWith('/buyer/suppliers/prof-1/catalogue')) {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            supplier: { profileId: 'prof-1', vendorAccountId: 'va-1', name: prof1.name },
            items: [
              {
                id: 'off-pub-1',
                type: 'PRODUCT',
                name: 'Single Origin Espresso Beans 1kg',
                sku: 'ESP-1KG',
                description: 'Freshly roasted Arabica blend for cafes.',
                unitOfMeasure: 'bag',
                pricingModel: 'FIXED',
                basePriceMinor: 3200,
                currency: 'AUD',
                minOrderQty: 5,
                minOrderValueMinor: null,
                inventoryMode: 'FULL_INVENTORY',
                availability: { status: 'IN_STOCK', availableQty: 42 },
                category: { id: 'cat-1', name: 'Beverages', slug: 'beverages' },
                media: [],
                priceTiers: [
                  { id: 'tier-1', minQty: 10, maxQty: 24, unitPriceMinor: 2900 },
                ],
              },
            ],
            pagination: { page: 1, limit: 12, total: 1, totalPages: 1 },
          }),
        });
        return;
      }

      if (path.endsWith('/buyer/suppliers/prof-1')) {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            profileId: 'prof-1',
            vendorAccountId: 'va-1',
            name: prof1.name,
            slug: prof1.slug,
            description: prof1.description,
            logoUrl: null,
            fulfilmentOptions: prof1.fulfilmentOptions,
            businessIdentity: {
              organizationName: 'Sydney Coffee Roasters Pty Ltd',
              abn: '12 345 678 901',
              verificationStatus: 'VERIFIED',
              isVerifiedBusiness: true,
            },
            catalogueStatus: 'PUBLISHED',
            publishedOfferingsCount: 1,
            isSaved,
            locations: [
              {
                id: 'loc-1',
                name: 'Alexandria Roastery',
                address: '88 Bourke Road',
                postcode: '2015',
                isPrimary: true,
                suburb: 'Alexandria',
                city: 'Sydney',
                state: 'NSW',
                country: 'Australia',
              },
            ],
            categories: prof1.categories,
          }),
        });
        return;
      }

      if (path.endsWith('/buyer/suppliers')) {
        const search = (url.searchParams.get('search') || '').toLowerCase();
        const catId = url.searchParams.get('categoryId') || '';
        const stateId = url.searchParams.get('stateId') || '';
        const pageNum = Number(url.searchParams.get('page') || '1');

        if (search === 'nonexistent-xyz') {
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
              items: [],
              pagination: { page: 1, limit: 12, total: 0, totalPages: 1 },
            }),
          });
          return;
        }

        if (pageNum === 2) {
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
              items: [{ ...prof2, isSaved: false }],
              pagination: { page: 2, limit: 12, total: 14, totalPages: 2 },
            }),
          });
          return;
        }

        const filtered = [{ ...prof1, isSaved }, { ...prof2, isSaved: false }].filter(
          (s) => {
            if (search && !s.name.toLowerCase().includes(search)) return false;
            if (catId && !s.categories.some((c) => c.id === catId)) return false;
            if (stateId === 'state-nsw' && s.profileId !== 'prof-1') return false;
            return true;
          },
        );

        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            items: filtered,
            pagination: {
              page: 1,
              limit: 12,
              total: !search && !catId && !stateId ? 14 : filtered.length,
              totalPages: !search && !catId && !stateId ? 2 : 1,
            },
          }),
        });
        return;
      }

      if (path.endsWith('/buyer/saved-suppliers') && req.method() === 'GET') {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            items: isSaved
              ? [
                  {
                    id: 'saved-1',
                    vendorAccountId: 'va-1',
                    profileId: 'prof-1',
                    name: prof1.name,
                    logoUrl: null,
                    description: prof1.description,
                    abn: '12 345 678 901',
                    verificationStatus: 'VERIFIED',
                    publishedOfferingsCount: 1,
                    primaryLocation: prof1.primaryLocation,
                    notes: null,
                    savedAt: '2026-12-09T00:00:00.000Z',
                  },
                ]
              : [],
            total: isSaved ? 1 : 0,
          }),
        });
        return;
      }

      if (path.endsWith('/buyer/saved-suppliers') && req.method() === 'POST') {
        if (triggerDuplicateOnSave) {
          await route.fulfill({
            status: 409,
            contentType: 'application/json',
            body: JSON.stringify({
              message: 'Supplier is already saved for this organization.',
            }),
          });
          return;
        }
        isSaved = true;
        await route.fulfill({
          status: 201,
          contentType: 'application/json',
          body: JSON.stringify({
            id: 'saved-1',
            buyerOrganizationId: buyerUser.organizationId,
            vendorAccountId: 'va-1',
            profileId: 'prof-1',
          }),
        });
        return;
      }

      if (
        path.includes('/buyer/saved-suppliers/') &&
        req.method() === 'DELETE'
      ) {
        if (triggerDeleteFailure) {
          await route.fulfill({
            status: 500,
            contentType: 'application/json',
            body: JSON.stringify({
              message: 'Temporary error removing saved supplier.',
            }),
          });
          return;
        }
        isSaved = false;
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ removed: true, vendorAccountId: 'va-1' }),
        });
        return;
      }

      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ items: [], total: 0, unreadCount: 0 }),
      });
    });

    // 1. Buyer Dashboard (/buyer)
    await page.goto(`${BUYER_HOST}/buyer`);
    await expect(page.getByTestId('buyer-dashboard-page')).toBeVisible();
    await expect(
      page.getByText('Jesmond Demo Buyer Hospitality (DEMO)').first(),
    ).toBeVisible();
    await expect(page.getByText('Verified Business')).toBeVisible();
    await expect(page.getByText('Published Suppliers')).toBeVisible();

    const overflowDashboard = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth + 1,
    );
    expect(overflowDashboard).toBe(false);

    // 2. Discover Suppliers (/buyer/discover) — search, filters, pagination, empty state, save + duplicate error
    await page.goto(`${BUYER_HOST}/buyer/discover`);
    await expect(page.getByTestId('buyer-discover-page')).toBeVisible();
    await expect(page.getByText('Sydney Coffee Roasters')).toBeVisible();
    await expect(page.getByText('Melbourne Packaging Co')).toBeVisible();

    // Pagination to Page 2
    await page
      .getByTestId('buyer-discover-page')
      .getByRole('button', { name: 'Next', exact: true })
      .click();
    await expect(page.getByText('Page 2 of 2')).toBeVisible();
    await expect(page.getByText('Melbourne Packaging Co')).toBeVisible();

    // Search
    const searchInput = page.getByPlaceholder(
      'Search by supplier name, product title, SKU, category, or keyword...',
    );
    await searchInput.fill('Sydney');
    await expect(page.getByText('Sydney Coffee Roasters')).toBeVisible();
    await expect(page.getByText('Melbourne Packaging Co')).toHaveCount(0);

    // Category & State filter
    await searchInput.fill('');
    await page.getByLabel('Category filter').selectOption('cat-1');
    await page.getByLabel('State filter').selectOption('state-nsw');
    await expect(page.getByText('Sydney Coffee Roasters')).toBeVisible();

    // Empty state
    await searchInput.fill('nonexistent-xyz');
    await expect(page.getByText('No matching suppliers found')).toBeVisible();

    // Reset filters and save supplier
    await page.getByRole('button', { name: 'Reset filters' }).click();
    await expect(page.getByText('Sydney Coffee Roasters')).toBeVisible();
    await page
      .getByTestId('supplier-card-prof-1')
      .getByRole('button', { name: 'Save supplier' })
      .click();
    await expect(
      page
        .getByTestId('supplier-card-prof-1')
        .getByRole('button', { name: 'Remove from saved suppliers' }),
    ).toBeVisible();

    // Duplicate save error feedback (409)
    triggerDuplicateOnSave = true;
    // Reset local card state via reload with isSaved=false on card or test error on toggle
    await page
      .getByTestId('supplier-card-prof-1')
      .getByRole('button', { name: 'Remove from saved suppliers' })
      .click();
    await page
      .getByTestId('supplier-card-prof-1')
      .getByRole('button', { name: 'Save supplier' })
      .click();
    await expect(page.getByTestId('discover-action-error')).toContainText(
      'already saved',
    );
    triggerDuplicateOnSave = false;
    await page
      .getByTestId('supplier-card-prof-1')
      .getByRole('button', { name: 'Save supplier' })
      .click();

    // 3. Supplier Profile (/buyer/suppliers/prof-1) + Product Detail Modal
    await page.goto(`${BUYER_HOST}/buyer/suppliers/prof-1`);
    await expect(page.getByTestId('buyer-supplier-profile-page')).toBeVisible();
    await expect(page.getByText('ABN: 12 345 678 901')).toBeVisible();
    await expect(page.getByText('Alexandria Roastery')).toBeVisible();
    await expect(
      page.getByText('Single Origin Espresso Beans 1kg'),
    ).toBeVisible();
    await expect(page.getByText('Draft Hidden Item')).toHaveCount(0);

    await page.getByRole('button', { name: /Inspect Details/i }).click();
    await expect(page.getByTestId('offering-detail-modal')).toBeVisible();
    await expect(page.getByText('Volume Pricing Tiers')).toBeVisible();
    await page.getByRole('button', { name: 'Close product details' }).click();
    await expect(page.getByTestId('offering-detail-modal')).toHaveCount(0);

    // 4. Saved Suppliers (/buyer/saved-suppliers) — error message & removal
    await page.goto(`${BUYER_HOST}/buyer/saved-suppliers`);
    await expect(page.getByTestId('buyer-saved-suppliers-page')).toBeVisible();
    await expect(page.getByText('Sydney Coffee Roasters')).toBeVisible();

    triggerDeleteFailure = true;
    await page
      .getByRole('button', { name: 'Remove Sydney Coffee Roasters' })
      .click();
    await expect(page.getByTestId('saved-suppliers-action-error')).toContainText(
      'Temporary error removing saved supplier.',
    );

    triggerDeleteFailure = false;
    await page
      .getByRole('button', { name: 'Remove Sydney Coffee Roasters' })
      .click();
    await expect(page.getByText('No saved suppliers yet')).toBeVisible();

    expect(errors).toEqual([]);
  });

  test('authorization: anonymous redirects to login, ineligible shows onboarding, vendor-only employee sees access denied', async ({
    page,
  }) => {
    // 1. Anonymous user -> redirected to /business/login
    await page.route('**/api/auth/session', async (route) => {
      await route.fulfill({
        status: 401,
        contentType: 'application/json',
        body: JSON.stringify({ authenticated: false, user: null }),
      });
    });
    await page.goto(`${BUYER_HOST}/buyer`);
    await expect(page).toHaveURL(/\/(business\/login|login)/);

    // 2. Suspended/ineligible organization -> onboarding banner on /buyer, ineligible card on /buyer/discover
    await setupAuthenticatedSession(page, buyerUser);
    await page.route(/\/api\/v1\//, async (route) => {
      const url = route.request().url();
      if (url.includes('/credentials/requirements')) {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            organizationId: buyerUser.organizationId,
            overallStatus: 'NOT_SUBMITTED',
            isCompleted: false,
            requirements: [],
          }),
        });
        return;
      }
      if (url.includes('/buyer/me') || url.includes('/buyer/dashboard')) {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            user: { id: buyerUser.id, email: buyerUser.email, orgRole: 'ORG_STAFF', permissions: buyerUser.permissions },
            organization: {
              id: buyerUser.organizationId,
              name: 'Suspended Business Pty Ltd',
              abn: null,
              orgType: 'RETAIL',
              businessCategory: 'RETAIL',
              status: 'SUSPENDED',
            },
            verification: { overallStatus: 'NOT_SUBMITTED', isVerified: false },
            buyerEligibility: {
              isEligible: false,
              canBrowseVendors: false,
              canPlaceVendorOrders: false,
              canDiscoverSuppliers: false,
              canSubmitRfqAndProcure: false,
              ineligibleReason: 'This organization is currently suspended.',
            },
            branchContext: { retailBranchId: null, branchIds: [] },
            summary: { savedSuppliersCount: 0, publishedSuppliersCount: 0 },
            recentSavedSuppliers: [],
            featuredCategories: [],
          }),
        });
        return;
      }
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({}) });
    });

    await page.goto(`${BUYER_HOST}/buyer`);
    await expect(page.getByTestId('buyer-onboarding-banner')).toBeVisible();

    await page.goto(`${BUYER_HOST}/buyer/discover`);
    await expect(page.getByTestId('buyer-ineligible-onboarding')).toBeVisible();

    // 3. Vendor-only employee without Buyer permissions -> 403 buyer-access-denied
    const vendorEmployeeUser = {
      ...buyerUser,
      hasVendorAccount: true,
      vendorAccountStatus: 'APPROVED',
      permissions: ['vendor.orders.view'],
      vendorPermissions: ['vendor.orders.view'],
      isVendorOwner: false,
    };
    await setupAuthenticatedSession(page, vendorEmployeeUser);
    await page.route(/\/api\/v1\//, async (route) => {
      const url = route.request().url();
      if (url.includes('/buyer/me')) {
        await route.fulfill({
          status: 403,
          contentType: 'application/json',
          body: JSON.stringify({
            message: 'Vendor employee accounts do not automatically grant Buyer Marketplace access.',
          }),
        });
        return;
      }
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({}) });
    });

    await page.goto(`${BUYER_HOST}/buyer`);
    await expect(page.getByTestId('buyer-access-denied')).toBeVisible();
  });

  test('regression: Vendor portal routes still load and Buyer nav does not leak into Retail navigation', async ({
    page,
  }) => {
    const vendorOwner = {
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
      isVendorOwner: true,
      vendorPermissions: ['*'],
    };

    await setupAuthenticatedSession(page, vendorOwner);
    await page.route(/\/api\/v1\//, async (route) => {
      const url = route.request().url();
      if (url.includes('/credentials/requirements')) {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            organizationId: vendorOwner.organizationId,
            overallStatus: 'VERIFIED',
            isCompleted: true,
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
            items: [],
            total: 0,
            summary: { total: 0, draft: 0, submitted: 0, partiallyPaid: 0, paid: 0, overdue: 0, cancelled: 0 },
          }),
        });
        return;
      }
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ items: [], total: 0 }) });
    });

    await page.goto(`${BUYER_HOST}/vendor/invoices`);
    await expect(page.getByTestId('vendor-invoices-page')).toBeVisible();
    await expect(page.getByTestId('sidebar-nav-list')).not.toContainText('Discover Suppliers');

    // Retail user on /retail sees Retail nav without Buyer nav items
    const retailUser = {
      ...vendorOwner,
      hasVendorAccount: false,
      vendorAccountStatus: null,
      hasRetailBranches: true,
      isVendorOwner: false,
    };
    await setupAuthenticatedSession(page, retailUser);
    await page.goto(`${BUYER_HOST}/retail`);
    await expect(page.getByTestId('sidebar-nav-list')).not.toContainText('Discover Suppliers');
    await expect(page.getByTestId('sidebar-nav-list')).not.toContainText('Saved Suppliers');
  });

  test('Businesses Dashboard Vendors sidebar item: visible for eligible PENDING & VERIFIED buyers (with order restriction notice for PENDING), hidden for SUSPENDED/unpermitted users', async ({
    page,
    isMobile,
  }) => {
    const eligibleRetailBuyer = {
      ...buyerUser,
      orgRole: 'ADMIN',
      orgStatus: 'VERIFIED',
      hasRetailBranches: true,
      canBrowseVendors: true,
      canPlaceVendorOrders: true,
      permissions: ['*'],
    };

    await setupAuthenticatedSession(page, eligibleRetailBuyer);
    await page.route(/\/api\/v1\//, async (route) => {
      const url = route.request().url();
      if (url.includes('/credentials/requirements')) {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            organizationId: eligibleRetailBuyer.organizationId,
            overallStatus: 'VERIFIED',
            isCompleted: true,
            requirements: [],
          }),
        });
        return;
      }
      if (url.includes('/buyer/me')) {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            user: { id: eligibleRetailBuyer.id, email: eligibleRetailBuyer.email, orgRole: 'ADMIN', permissions: ['*'] },
            organization: {
              id: eligibleRetailBuyer.organizationId,
              name: 'Eligible Retail Business',
              abn: null,
              orgType: 'RETAIL',
              businessCategory: 'RETAIL',
              status: 'VERIFIED',
            },
            verification: { overallStatus: 'VERIFIED', isVerified: true },
            buyerEligibility: {
              isEligible: true,
              canBrowseVendors: true,
              canPlaceVendorOrders: true,
              canDiscoverSuppliers: true,
              canSubmitRfqAndProcure: true,
              ineligibleReason: null,
            },
            branchContext: { retailBranchId: null, branchIds: [] },
          }),
        });
        return;
      }
      if (url.includes('/buyer/suppliers/filters')) {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ categories: [], countries: [], states: [], cities: [], suburbs: [] }),
        });
        return;
      }
      if (url.includes('/buyer/suppliers')) {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            items: [],
            pagination: { page: 1, limit: 12, total: 0, totalPages: 1 },
          }),
        });
        return;
      }
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ items: [], total: 0 }) });
    });

    await page.goto(`${BUYER_HOST}/retail`);
    if (isMobile) {
      await page.getByRole('button', { name: 'Toggle navigation' }).click();
    }
    const vendorsLink = page.getByTestId('sidebar-nav-list').getByRole('link', { name: 'Vendors', exact: true });
    await expect(vendorsLink).toBeVisible();
    await vendorsLink.click();
    await expect(page).toHaveURL(/\/portal\/buyer\/discover/);
    await expect(page.getByTestId('buyer-discover-page')).toBeVisible();

    // PENDING business with buyer viewing permission -> sees Vendors, can browse, and sees verification order notice
    const pendingUser = {
      ...eligibleRetailBuyer,
      orgStatus: 'PENDING',
      canBrowseVendors: true,
      canPlaceVendorOrders: false,
    };
    await setupAuthenticatedSession(page, pendingUser);
    await page.route(/\/api\/v1\//, async (route) => {
      const url = route.request().url();
      if (url.includes('/buyer/me')) {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            user: { id: pendingUser.id, email: pendingUser.email, orgRole: 'ADMIN', permissions: ['*'] },
            organization: {
              id: pendingUser.organizationId,
              name: 'Pending Retail Business',
              abn: null,
              orgType: 'RETAIL',
              businessCategory: 'RETAIL',
              status: 'PENDING',
            },
            verification: { overallStatus: 'NOT_SUBMITTED', isVerified: false },
            buyerEligibility: {
              isEligible: true,
              canBrowseVendors: true,
              canPlaceVendorOrders: false,
              canDiscoverSuppliers: true,
              canSubmitRfqAndProcure: false,
              ineligibleReason: null,
            },
            branchContext: { retailBranchId: null, branchIds: [] },
          }),
        });
        return;
      }
      if (url.includes('/buyer/suppliers/filters')) {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ categories: [], countries: [], states: [], cities: [], suburbs: [] }),
        });
        return;
      }
      if (url.includes('/buyer/suppliers')) {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            items: [],
            pagination: { page: 1, limit: 12, total: 0, totalPages: 1 },
          }),
        });
        return;
      }
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ items: [], total: 0 }) });
    });

    await page.goto(`${BUYER_HOST}/retail`);
    if (isMobile) {
      await page.getByRole('button', { name: 'Toggle navigation' }).click();
    }
    const pendingVendorsLink = page.getByTestId('sidebar-nav-list').getByRole('link', { name: 'Vendors', exact: true });
    await expect(pendingVendorsLink).toBeVisible();
    await pendingVendorsLink.click();
    await expect(page.getByTestId('buyer-discover-page')).toBeVisible();
    await expect(page.getByTestId('buyer-verification-order-notice')).toBeVisible();

    // SUSPENDED business -> Vendors menu hidden
    const suspendedUser = {
      ...eligibleRetailBuyer,
      orgStatus: 'SUSPENDED',
      canBrowseVendors: false,
      canPlaceVendorOrders: false,
    };
    await setupAuthenticatedSession(page, suspendedUser);
    await page.goto(`${BUYER_HOST}/retail`);
    if (isMobile) {
      await page.getByRole('button', { name: 'Toggle navigation' }).click();
    }
    await expect(
      page.getByTestId('sidebar-nav-list').getByRole('link', { name: 'Vendors', exact: true }),
    ).toHaveCount(0);

    // Limited Retail staff without buyer or RETAIL_DASHBOARD_VIEW permission -> Vendors menu hidden
    const limitedStaff = {
      ...eligibleRetailBuyer,
      orgRole: 'ORG_STAFF',
      canBrowseVendors: false,
      canPlaceVendorOrders: false,
      permissions: ['POS_VIEW'],
    };
    await setupAuthenticatedSession(page, limitedStaff);
    await page.goto(`${BUYER_HOST}/retail`);
    if (isMobile) {
      await page.getByRole('button', { name: 'Toggle navigation' }).click();
    }
    await expect(
      page.getByTestId('sidebar-nav-list').getByRole('link', { name: 'Vendors', exact: true }),
    ).toHaveCount(0);

    // Incognito-style Pending Retail Dashboard user (empty localStorage, RETAIL_DASHBOARD_VIEW) -> Vendors visible & order notice shown
    const pendingRetailStaff = {
      ...buyerUser,
      orgRole: 'ORG_STAFF',
      orgStatus: 'PENDING',
      hasRetailBranches: true,
      canBrowseVendors: true,
      canPlaceVendorOrders: false,
      permissions: ['RETAIL_DASHBOARD_VIEW'],
    };
    await page.addInitScript(() => {
      localStorage.clear();
      sessionStorage.clear();
    });
    await page.route('**/api/auth/session', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          authenticated: true,
          user: pendingRetailStaff,
          organizationId: pendingRetailStaff.organizationId,
        }),
      });
    });
    await page.route(/\/api\/v1\//, async (route) => {
      const url = route.request().url();
      if (url.includes('/buyer/me')) {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            user: { id: pendingRetailStaff.id, email: pendingRetailStaff.email, orgRole: 'ORG_STAFF', permissions: pendingRetailStaff.permissions },
            organization: {
              id: pendingRetailStaff.organizationId,
              name: 'Pending Retail Incognito Store',
              abn: null,
              orgType: 'RETAIL',
              businessCategory: 'RETAIL',
              status: 'PENDING',
            },
            verification: { overallStatus: 'NOT_SUBMITTED', isVerified: false },
            buyerEligibility: {
              isEligible: true,
              canBrowseVendors: true,
              canPlaceVendorOrders: false,
              canDiscoverSuppliers: true,
              canSubmitRfqAndProcure: false,
              ineligibleReason: null,
            },
            branchContext: { retailBranchId: null, branchIds: [] },
          }),
        });
        return;
      }
      if (url.includes('/buyer/suppliers/filters')) {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ categories: [], countries: [], states: [], cities: [], suburbs: [] }),
        });
        return;
      }
      if (url.includes('/buyer/suppliers')) {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            items: [],
            pagination: { page: 1, limit: 12, total: 0, totalPages: 1 },
          }),
        });
        return;
      }
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ items: [], total: 0 }) });
    });

    await page.goto(`${BUYER_HOST}/retail`);
    if (isMobile) {
      await page.getByRole('button', { name: 'Toggle navigation' }).click();
    }
    const incognitoVendors = page
      .getByTestId('sidebar-nav-list')
      .getByRole('link', { name: 'Vendors', exact: true });
    await expect(incognitoVendors).toBeVisible();
    await incognitoVendors.click();
    await expect(page.getByTestId('buyer-discover-page')).toBeVisible();
    await expect(page.getByTestId('buyer-verification-order-notice')).toBeVisible();
    if (isMobile) {
      await page.getByRole('button', { name: 'Toggle navigation' }).click();
    }
    const navList = page.getByTestId('sidebar-nav-list');
    await expect(
      navList.getByRole('link', { name: 'Business Overview', exact: true }),
    ).toBeVisible();
    await expect(
      navList.getByRole('link', { name: 'Vendors', exact: true }),
    ).toBeVisible();
  });

  test('verified buyer vs pending buyer order restriction with unverified (NOT_SUBMITTED) supplier', async ({
    page,
    isMobile,
  }) => {
    const baseBuyer = {
      id: 'user-buyer-ver-check',
      email: 'buyer-check@jesmond.demo',
      role: 'ORG_STAFF',
      firstName: 'Alex',
      lastName: 'Buyer',
      organizationId: 'org-buyer-check',
      orgType: 'RETAIL',
      businessCategory: 'RETAIL',
      orgRole: 'ADMIN',
      permissions: ['*'],
      retailBranchId: 'branch-1',
      hasRetailBranches: true,
      hasVendorAccount: false,
      canBrowseVendors: true,
    };

    const unverifiedSupplierProfile = {
      profileId: 'prof-unverified',
      vendorAccountId: 'va-unverified',
      name: 'Unverified Supplier Co',
      slug: 'unverified-supplier-co',
      description: 'Supplier with approved vendor account and NOT_SUBMITTED verification.',
      logoUrl: null,
      fulfilmentOptions: ['DELIVERY'],
      businessIdentity: {
        organizationName: 'Unverified Supplier Org',
        abn: null,
        verificationStatus: 'NOT_SUBMITTED',
        isVerifiedBusiness: false,
      },
      catalogueStatus: 'PUBLISHED',
      publishedOfferingsCount: 1,
      isSaved: false,
      locations: [],
      categories: [{ id: 'cat-1', name: 'Packaging', slug: 'packaging' }],
    };

    const offeringItem = {
      id: 'off-unver-1',
      type: 'PRODUCT',
      name: 'Kraft Takeaway Boxes (500ct)',
      sku: 'BOX-500',
      description: 'Recyclable kraft boxes.',
      unitOfMeasure: 'carton',
      pricingModel: 'FIXED',
      basePriceMinor: 4500,
      currency: 'AUD',
      minOrderQty: 1,
      minOrderValueMinor: null,
      inventoryMode: 'SIMPLE',
      availability: { status: 'AVAILABLE', availableQty: null },
      category: { id: 'cat-1', name: 'Packaging', slug: 'packaging' },
      media: [],
      priceTiers: [],
    };

    let currentOrgStatus: 'VERIFIED' | 'PENDING' = 'VERIFIED';
    let currentCanPlace = true;

    await page.route('**/api/auth/session', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          authenticated: true,
          user: {
            ...baseBuyer,
            orgStatus: currentOrgStatus,
            canPlaceVendorOrders: currentCanPlace,
          },
          organizationId: baseBuyer.organizationId,
        }),
      });
    });

    await page.route(/\/api\/v1\//, async (route) => {
      const url = route.request().url();
      if (url.includes('/business/credentials/requirements')) {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            organizationId: baseBuyer.organizationId,
            overallStatus: 'VERIFIED',
            requirements: [],
          }),
        });
        return;
      }
      if (url.includes('/buyer/me')) {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            user: {
              id: baseBuyer.id,
              email: baseBuyer.email,
              orgRole: 'ADMIN',
              permissions: ['*'],
            },
            organization: {
              id: baseBuyer.organizationId,
              name: 'Retail Check Org',
              abn: '51824753556',
              orgType: 'RETAIL',
              businessCategory: 'RETAIL',
              status: currentOrgStatus,
            },
            verification: { overallStatus: 'VERIFIED', isVerified: true },
            buyerEligibility: {
              isEligible: true,
              canBrowseVendors: true,
              canPlaceVendorOrders: currentCanPlace,
              canDiscoverSuppliers: true,
              canSubmitRfqAndProcure: currentCanPlace,
              ineligibleReason: null,
            },
            branchContext: { retailBranchId: 'branch-1', branchIds: ['branch-1'] },
          }),
        });
        return;
      }
      if (url.includes('/buyer/suppliers/prof-unverified/catalogue')) {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            items: [offeringItem],
            pagination: { page: 1, limit: 12, total: 1, totalPages: 1 },
          }),
        });
        return;
      }
      if (url.includes('/buyer/suppliers/prof-unverified')) {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(unverifiedSupplierProfile),
        });
        return;
      }
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ items: [], total: 0, unreadCount: 0 }),
      });
    });

    // 1. Fully verified buyer + NOT_SUBMITTED supplier -> Verified Partner badge + NO order restriction notice
    await page.goto(`${BUYER_HOST}/buyer/suppliers/prof-unverified`);
    await expect(page.getByText('Unverified Supplier Co')).toBeVisible();
    await expect(page.getByText(/Business Verification:\s*NOT SUBMITTED/i)).toBeVisible();
    if (!isMobile) {
      await expect(page.getByTestId('header-verification-verified-pill')).toBeVisible();
    }
    await page.getByRole('button', { name: /Inspect Details/i }).first().click();
    await expect(page.getByTestId('offering-detail-modal')).toBeVisible();
    await expect(page.getByText('Kraft Takeaway Boxes (500ct)').first()).toBeVisible();
    await expect(page.getByTestId('offering-verification-order-notice')).toHaveCount(0);
    await page.getByRole('button', { name: 'Close product details' }).click();

    // 2. Pending org.status buyer (even with VERIFIED profileCompletion) -> NO Verified Partner badge + order restriction notice shown
    currentOrgStatus = 'PENDING';
    currentCanPlace = false;
    await page.reload();
    await expect(page.getByText('Unverified Supplier Co')).toBeVisible();
    if (!isMobile) {
      await expect(page.getByTestId('header-verification-verified-pill')).toHaveCount(0);
      await expect(page.getByTestId('header-verification-pill')).toBeVisible();
    }
    await page.getByRole('button', { name: /Inspect Details/i }).first().click();
    await expect(page.getByTestId('offering-detail-modal')).toBeVisible();
    await expect(page.getByTestId('offering-verification-order-notice')).toBeVisible();
  });

  test('Retail header verification badge reflects authoritative orgStatus and credentials verificationStatus', async ({
    page,
    isMobile,
  }) => {
    let orgStatus: 'VERIFIED' | 'PENDING' = 'VERIFIED';
    let overallStatus: 'VERIFIED' | 'NOT_SUBMITTED' = 'VERIFIED';

    await page.route('**/api/auth/session', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          authenticated: true,
          user: {
            id: 'user-retail-header',
            email: 'retail-header@jesmond.demo',
            role: 'ORG_STAFF',
            firstName: 'Sam',
            lastName: 'Retail',
            organizationId: 'org-retail-header',
            orgType: 'RETAIL',
            orgStatus,
            verificationStatus: overallStatus,
            businessCategory: 'RETAIL',
            orgRole: 'ADMIN',
            permissions: ['*'],
            retailBranchId: 'branch-1',
            hasRetailBranches: true,
            hasVendorAccount: false,
            canBrowseVendors: true,
            canPlaceVendorOrders: orgStatus === 'VERIFIED' && overallStatus === 'VERIFIED',
          },
          organizationId: 'org-retail-header',
        }),
      });
    });

    await page.route(/\/api\/v1\//, async (route) => {
      const url = route.request().url();
      if (url.includes('/business/credentials/requirements')) {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            organizationId: 'org-retail-header',
            overallStatus,
            requirements: [],
          }),
        });
        return;
      }
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ items: [], total: 0, unreadCount: 0 }),
      });
    });

    // 1. Fully verified Retail org -> displays Verified Partner
    await page.goto(`${BUYER_HOST}/retail`);
    if (!isMobile) {
      await expect(page.getByTestId('header-verification-verified-pill')).toBeVisible();
      await expect(page.getByTestId('header-verification-pill')).toHaveCount(0);
    }

    // 2. Pending orgStatus with VERIFIED credentials -> displays Verification Incomplete
    orgStatus = 'PENDING';
    overallStatus = 'VERIFIED';
    await page.reload();
    if (!isMobile) {
      await expect(page.getByTestId('header-verification-verified-pill')).toHaveCount(0);
      await expect(page.getByTestId('header-verification-pill')).toBeVisible();
    }

    // 3. After recalculation/promotion to VERIFIED -> reload reflects Verified Partner
    orgStatus = 'VERIFIED';
    overallStatus = 'VERIFIED';
    await page.reload();
    if (!isMobile) {
      await expect(page.getByTestId('header-verification-verified-pill')).toBeVisible();
    }
  });

  test('verified ORG_STAFF without buyer.orders.create sees permission notice instead of verification-required notice', async ({
    page,
  }) => {
    const staffUser = {
      id: 'user-verified-no-perm',
      email: 'staff-noperm@jesmond.demo',
      role: 'ORG_STAFF',
      firstName: 'Sam',
      lastName: 'Staff',
      organizationId: 'org-verified-no-perm',
      orgType: 'RETAIL',
      orgStatus: 'VERIFIED',
      verificationStatus: 'VERIFIED',
      businessCategory: 'RETAIL',
      orgRole: 'ORG_STAFF',
      permissions: ['RETAIL_DASHBOARD_VIEW'],
      retailBranchId: 'branch-1',
      hasRetailBranches: true,
      hasVendorAccount: false,
      canBrowseVendors: true,
      canPlaceVendorOrders: false,
    };

    await page.route('**/api/auth/session', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          authenticated: true,
          user: staffUser,
          organizationId: staffUser.organizationId,
        }),
      });
    });

    await page.route(/\/api\/v1\//, async (route) => {
      const url = route.request().url();
      if (url.includes('/buyer/me')) {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            user: {
              id: staffUser.id,
              email: staffUser.email,
              orgRole: 'ORG_STAFF',
              permissions: staffUser.permissions,
            },
            organization: {
              id: staffUser.organizationId,
              name: 'Verified Retail Org',
              abn: null,
              orgType: 'RETAIL',
              businessCategory: 'RETAIL',
              status: 'VERIFIED',
            },
            verification: { overallStatus: 'VERIFIED', isVerified: true },
            buyerEligibility: {
              isEligible: true,
              canBrowseVendors: true,
              canPlaceVendorOrders: false,
              canDiscoverSuppliers: true,
              canSubmitRfqAndProcure: false,
              ineligibleReason: null,
            },
            branchContext: { retailBranchId: 'branch-1', branchIds: ['branch-1'] },
          }),
        });
        return;
      }
      if (url.includes('/buyer/suppliers/filters')) {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ categories: [], countries: [], states: [], cities: [], suburbs: [] }),
        });
        return;
      }
      if (url.includes('/buyer/suppliers/prof-1/catalogue')) {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            items: [
              {
                id: 'off-1',
                type: 'PRODUCT',
                name: 'Espresso Beans 1kg',
                sku: 'ESP-1KG',
                description: 'Fresh beans',
                unitOfMeasure: 'bag',
                pricingModel: 'FIXED',
                basePriceMinor: 2500,
                currency: 'AUD',
                minOrderQty: 1,
                minOrderValueMinor: null,
                inventoryMode: 'SIMPLE',
                availability: { status: 'AVAILABLE', availableQty: null },
                category: null,
                media: [],
                priceTiers: [],
              },
            ],
            pagination: { page: 1, limit: 12, total: 1, totalPages: 1 },
          }),
        });
        return;
      }
      if (url.includes('/buyer/suppliers/prof-1')) {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            profileId: 'prof-1',
            vendorAccountId: 'va-1',
            name: 'Sydney Coffee Roasters',
            slug: 'sydney-coffee',
            description: 'Approved vendor',
            logoUrl: null,
            fulfilmentOptions: ['DELIVERY'],
            businessIdentity: {
              organizationName: 'Sydney Coffee',
              abn: null,
              verificationStatus: 'NOT_SUBMITTED',
              isVerifiedBusiness: false,
            },
            catalogueStatus: 'PUBLISHED',
            publishedOfferingsCount: 1,
            isSaved: false,
            locations: [],
            categories: [],
          }),
        });
        return;
      }
      if (url.includes('/buyer/suppliers')) {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ items: [], pagination: { page: 1, limit: 12, total: 0, totalPages: 1 } }),
        });
        return;
      }
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ items: [], total: 0, unreadCount: 0 }),
      });
    });

    await page.goto(`${BUYER_HOST}/portal/buyer/discover`);
    await expect(page.getByTestId('buyer-permission-order-notice')).toBeVisible();
    await expect(page.getByTestId('buyer-verification-order-notice')).toHaveCount(0);

    await page.goto(`${BUYER_HOST}/portal/buyer/suppliers/prof-1`);
    await page.getByRole('button', { name: /Inspect Details/i }).first().click();
    await expect(page.getByTestId('offering-permission-order-notice')).toBeVisible();
    await expect(page.getByTestId('offering-verification-order-notice')).toHaveCount(0);

    // Save button should also be disabled when buyer.saved_suppliers.manage is absent
    await page.getByRole('button', { name: 'Close product details' }).click();
    await expect(page.getByRole('button', { name: /Save Supplier/i })).toBeDisabled();
  });

  test('verified buyer with buyer.orders.create can place direct FIXED order, submit QUOTE_REQUIRED RFQ, and view Order History', async ({
    page,
  }) => {
    const buyerUser = {
      id: 'user-retail-order',
      email: 'shikharshaurya.01@gmail.com',
      role: 'ORG_STAFF',
      firstName: 'Demo',
      lastName: 'Retail',
      organizationId: '14f9a57a-a209-4e8e-b4f6-4ed86d5f86fb',
      orgType: 'RETAIL',
      orgStatus: 'VERIFIED',
      verificationStatus: 'VERIFIED',
      businessCategory: 'RETAIL',
      orgRole: 'ORG_STAFF',
      permissions: ['RETAIL_DASHBOARD_VIEW', 'buyer.orders.create', 'buyer.saved_suppliers.manage'],
      retailBranchId: '2772e0a5-12d5-4703-85ff-512e4133a02e',
      hasRetailBranches: true,
      hasVendorAccount: false,
      canBrowseVendors: true,
      canPlaceVendorOrders: true,
    };

    let ordersMode: 'LIST' | 'EMPTY' | 'ERROR' = 'LIST';
    let failOrderSubmit = false;
    let submittedRfqBranch: string | undefined;

    await page.route('**/api/auth/session', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          authenticated: true,
          user: buyerUser,
          organizationId: buyerUser.organizationId,
        }),
      });
    });

    await page.route(/\/api\/v1\//, async (route) => {
      const req = route.request();
      const url = req.url();
      if (url.includes('/buyer/me')) {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            user: {
              id: buyerUser.id,
              email: buyerUser.email,
              orgRole: buyerUser.orgRole,
              permissions: buyerUser.permissions,
            },
            organization: {
              id: buyerUser.organizationId,
              name: 'Jesmond Demo Retail Store',
              abn: null,
              orgType: 'RETAIL',
              businessCategory: 'RETAIL',
              status: 'VERIFIED',
            },
            verification: { overallStatus: 'VERIFIED', isVerified: true },
            buyerEligibility: {
              isEligible: true,
              canBrowseVendors: true,
              canPlaceVendorOrders: true,
              canDiscoverSuppliers: true,
              canSubmitRfqAndProcure: true,
              ineligibleReason: null,
            },
            branchContext: {
              retailBranchId: buyerUser.retailBranchId,
              branchIds: [buyerUser.retailBranchId],
            },
          }),
        });
        return;
      }
      if (url.includes('/buyer/suppliers/prof-proc/catalogue')) {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            items: [
              {
                id: 'off-fixed',
                type: 'PRODUCT',
                name: 'Arabica Beans 5kg',
                sku: 'ARB-5KG',
                description: 'Wholesale roast',
                unitOfMeasure: 'bag',
                pricingModel: 'FIXED',
                basePriceMinor: 5000,
                currency: 'AUD',
                minOrderQty: 2,
                minOrderValueMinor: null,
                inventoryMode: 'SIMPLE',
                availability: { status: 'AVAILABLE', availableQty: null },
                category: null,
                media: [],
                priceTiers: [],
              },
              {
                id: 'off-quote',
                type: 'PRODUCT',
                name: 'Custom Espresso Machine',
                sku: 'MAC-PRO',
                description: 'Commercial machine',
                unitOfMeasure: 'unit',
                pricingModel: 'QUOTE_REQUIRED',
                basePriceMinor: null,
                currency: 'AUD',
                minOrderQty: 1,
                minOrderValueMinor: null,
                inventoryMode: 'SIMPLE',
                availability: { status: 'AVAILABLE', availableQty: null },
                category: null,
                media: [],
                priceTiers: [],
              },
            ],
            pagination: { page: 1, limit: 12, total: 2, totalPages: 1 },
          }),
        });
        return;
      }
      if (url.includes('/buyer/suppliers/prof-proc')) {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            profileId: 'prof-proc',
            vendorAccountId: 'va-proc',
            name: 'Jesmond Demo Supply Co.',
            slug: 'jesmond-demo-supply',
            description: 'Approved wholesale supplier',
            logoUrl: null,
            fulfilmentOptions: ['DELIVERY'],
            businessIdentity: {
              organizationName: 'Jesmond Demo Supply Co.',
              abn: null,
              verificationStatus: 'NOT_SUBMITTED',
              isVerifiedBusiness: false,
            },
            catalogueStatus: 'PUBLISHED',
            publishedOfferingsCount: 2,
            isSaved: false,
            locations: [
              {
                id: 'loc-1',
                name: 'Sydney Warehouse',
                address: '100 George St',
                postcode: '2000',
                isPrimary: true,
                suburb: 'Sydney',
                city: 'Sydney',
                state: 'NSW',
                country: 'Australia',
              },
            ],
            categories: [],
          }),
        });
        return;
      }
      if (url.includes('/buyer/vendor/orders') && req.method() === 'POST') {
        if (failOrderSubmit) {
          await route.fulfill({
            status: 400,
            contentType: 'application/json',
            body: JSON.stringify({ message: 'Insufficient stock for this offering.' }),
          });
          return;
        }
        await route.fulfill({
          status: 201,
          contentType: 'application/json',
          body: JSON.stringify({
            id: 'ord-new-1',
            orderNumber: 'VO-20261210-AAA111',
            totalMinor: 10000,
            currency: 'AUD',
          }),
        });
        return;
      }
      if (url.includes('/buyer/vendor/rfqs') && req.method() === 'POST') {
        submittedRfqBranch = req.postDataJSON().buyerBranchId;
        await route.fulfill({
          status: 201,
          contentType: 'application/json',
          body: JSON.stringify({
            id: 'rfq-new-1',
            rfqNumber: 'RFQ-20261210-BBB222',
          }),
        });
        return;
      }
      if (url.includes('/buyer/vendor/orders/ord-new-1') && req.method() === 'GET') {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            id: 'ord-new-1',
            orderNumber: 'VO-20261210-AAA111',
            status: 'SUBMITTED',
            subtotalMinor: 10000,
            totalMinor: 10000,
            currency: 'AUD',
            buyerNotes: 'Deliver before 9am',
            vendorNotes: null,
            createdAt: '2026-12-10T00:00:00Z',
            profile: { id: 'prof-proc', name: 'Jesmond Demo Supply Co.', slug: 'jesmond-demo-supply' },
            location: { id: 'loc-1', name: 'Sydney Warehouse' },
            items: [
              {
                id: 'item-1',
                offeringId: 'off-fixed',
                offeringName: 'Arabica Beans 5kg',
                sku: 'ARB-5KG',
                unitOfMeasure: 'bag',
                quantity: 2,
                unitPriceMinor: 5000,
                currency: 'AUD',
                lineTotalMinor: 10000,
              },
            ],
          }),
        });
        return;
      }
      if (url.includes('/buyer/vendor/orders') && req.method() === 'GET') {
        if (ordersMode === 'ERROR') {
          await route.fulfill({
            status: 500,
            contentType: 'application/json',
            body: JSON.stringify({ message: 'Failed to load orders.' }),
          });
          return;
        }
        if (ordersMode === 'EMPTY') {
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({ items: [], total: 0 }),
          });
          return;
        }
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            items: [
              {
                id: 'ord-new-1',
                orderNumber: 'VO-20261210-AAA111',
                status: 'SUBMITTED',
                subtotalMinor: 10000,
                totalMinor: 10000,
                currency: 'AUD',
                createdAt: '2026-12-10T00:00:00Z',
                profile: { id: 'prof-proc', name: 'Jesmond Demo Supply Co.', slug: 'jesmond-demo-supply' },
                items: [
                  {
                    id: 'item-1',
                    offeringId: 'off-fixed',
                    offeringName: 'Arabica Beans 5kg',
                    sku: 'ARB-5KG',
                    unitOfMeasure: 'bag',
                    quantity: 2,
                    unitPriceMinor: 5000,
                    currency: 'AUD',
                    lineTotalMinor: 10000,
                  },
                ],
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
        body: JSON.stringify({ items: [], total: 0, unreadCount: 0 }),
      });
    });

    // 1. Direct FIXED order: MOQ validation -> failure -> success
    await page.goto(`${BUYER_HOST}/portal/buyer/suppliers/prof-proc`);
    await page.getByRole('button', { name: /Inspect Details/i }).first().click();
    await expect(page.getByTestId('offering-detail-modal')).toBeVisible();

    await page.locator('#procurement-qty').fill('1');
    await page.getByRole('button', { name: 'Review & Place Procurement Order' }).click();
    await expect(page.getByTestId('procurement-submission-error')).toContainText('at least 2 bag');

    await page.locator('#procurement-qty').fill('2');
    await page.getByRole('button', { name: 'Review & Place Procurement Order' }).click();
    failOrderSubmit = true;
    await page.getByRole('button', { name: 'Confirm & Place Order' }).click();
    await expect(page.getByTestId('procurement-submission-error')).toContainText('Insufficient stock');

    failOrderSubmit = false;
    await page.getByRole('button', { name: 'Confirm & Place Order' }).click();
    await expect(page.getByTestId('procurement-submission-success')).toContainText('VO-20261210-AAA111');
    await page.getByRole('button', { name: 'Close product details' }).click();

    // 2. QUOTE_REQUIRED offering -> Request Quote (RFQ)
    await page.getByRole('button', { name: /Inspect Details/i }).nth(1).click();
    await expect(page.getByRole('button', { name: 'Request Quote (RFQ)' })).toBeVisible();
    await page.getByRole('button', { name: 'Request Quote (RFQ)' }).click();
    await expect(page.getByTestId('procurement-submission-success')).toContainText('RFQ-20261210-BBB222');
    expect(submittedRfqBranch).toBe(buyerUser.retailBranchId);

    // 3. Order History: populated, empty, error states
    await page.goto(`${BUYER_HOST}/portal/buyer/orders`);
    await expect(page.getByTestId('buyer-orders-page')).toBeVisible();
    await expect(page.getByText('VO-20261210-AAA111')).toBeVisible();
    await page.getByRole('button', { name: 'View Details' }).first().click();
    await expect(page.getByTestId('buyer-order-detail-modal')).toBeVisible();
    await page.getByRole('button', { name: 'Close order details' }).click();

    ordersMode = 'EMPTY';
    await page.getByRole('button', { name: 'Refresh' }).click();
    await expect(page.getByTestId('buyer-orders-empty')).toBeVisible();

    ordersMode = 'ERROR';
    await page.getByRole('button', { name: 'Refresh' }).click();
    await expect(page.getByTestId('buyer-orders-error')).toBeVisible();
  });

  test('Vendor Orders page renders valid status actions and calls /fulfilment instead of /prepare', async ({
    page,
  }) => {
    const calledActions: string[] = [];

    await page.route('**/api/auth/session', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          authenticated: true,
          user: {
            id: 'user-vendor-1',
            email: 'demo-vendor@jesmond.demo',
            role: 'ORG_STAFF',
            firstName: 'Demo',
            lastName: 'Vendor',
            organizationId: '90000000-0000-4000-8000-000000000001',
            orgType: 'RETAIL',
            orgStatus: 'VERIFIED',
            businessCategory: 'RETAIL',
            orgRole: 'ADMIN',
            permissions: ['*'],
            hasVendorAccount: true,
            vendorAccountStatus: 'APPROVED',
            hasRetailBranches: false,
            isVendorOwner: true,
            vendorPermissions: ['*'],
          },
          organizationId: '90000000-0000-4000-8000-000000000001',
        }),
      });
    });

    await page.route(/\/api\/v1\//, async (route) => {
      const req = route.request();
      const url = req.url();
      if (url.includes('/vendor/onboarding/status')) {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            hasVendorAccount: true,
            vendorAccount: { id: 'va-1', status: 'APPROVED' },
          }),
        });
        return;
      }
      if (url.match(/\/vendor\/orders\/[^/]+\/(accept|reject|fulfilment|complete|cancel|payment-status|credit-order)/)) {
        calledActions.push(`${req.method()} ${new URL(url).pathname}`);
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ ok: true }),
        });
        return;
      }
      if (url.match(/\/vendor\/orders\/ord-completed$/) && req.method() === 'GET') {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            id: 'ord-completed',
            orderNumber: 'VO-DONE',
            status: 'COMPLETED',
            paymentStatus: 'UNPAID',
            isCreditOrder: true,
            currency: 'AUD',
            totalMinor: 8000,
            buyerOrganization: { name: 'Buyer D' },
            invoices: [
              {
                id: 'inv-1',
                invoiceNumber: 'INV-2026-001',
                status: 'SUBMITTED',
                dueDate: '2026-12-30T00:00:00Z',
                totalMinor: 8000,
              },
            ],
            payments: [],
            paymentAuditHistory: [
              {
                id: 'aud-1',
                previousPaymentStatus: null,
                newPaymentStatus: 'UNPAID',
                previousIsCreditOrder: false,
                newIsCreditOrder: true,
                reason: '30-day credit terms',
                createdAt: '2026-12-11T00:00:00Z',
                actorUser: { firstName: 'Demo', lastName: 'Vendor', email: 'demo-vendor@jesmond.demo' },
              },
            ],
          }),
        });
        return;
      }
      if (url.includes('/vendor/orders') && req.method() === 'GET') {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            items: [
              {
                id: 'ord-pending',
                orderNumber: 'VO-PENDING',
                status: 'PENDING_VENDOR_ACCEPTANCE',
                paymentStatus: 'UNPAID',
                isCreditOrder: false,
                currency: 'AUD',
                totalMinor: 5000,
                buyerOrganization: { name: 'Buyer A' },
              },
              {
                id: 'ord-accepted',
                orderNumber: 'VO-ACCEPTED',
                status: 'ACCEPTED',
                paymentStatus: 'PARTIALLY_PAID',
                isCreditOrder: false,
                currency: 'AUD',
                totalMinor: 6000,
                buyerOrganization: { name: 'Buyer B' },
              },
              {
                id: 'ord-fulfilment',
                orderNumber: 'VO-FULFIL',
                status: 'IN_FULFILMENT',
                paymentStatus: 'OVERDUE',
                isCreditOrder: true,
                currency: 'AUD',
                totalMinor: 7000,
                buyerOrganization: { name: 'Buyer C' },
              },
              {
                id: 'ord-completed',
                orderNumber: 'VO-DONE',
                status: 'COMPLETED',
                paymentStatus: 'UNPAID',
                isCreditOrder: true,
                currency: 'AUD',
                totalMinor: 8000,
                buyerOrganization: { name: 'Buyer D' },
                invoices: [
                  {
                    id: 'inv-1',
                    invoiceNumber: 'INV-2026-001',
                    status: 'SUBMITTED',
                    dueDate: '2026-12-30T00:00:00Z',
                    totalMinor: 8000,
                  },
                ],
                payments: [],
              },
            ],
          }),
        });
        return;
      }
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ items: [], total: 0, unreadCount: 0 }),
      });
    });

    await page.goto(`${BUYER_HOST}/vendor/orders`);
    await expect(page.getByText('Order #VO-PENDING')).toBeVisible();
    await expect(page.getByText('Order #VO-ACCEPTED')).toBeVisible();
    await expect(page.getByText('Order #VO-FULFIL')).toBeVisible();
    await expect(page.getByText('Order #VO-DONE')).toBeVisible();

    // PENDING_VENDOR_ACCEPTANCE -> Accept Order & Reject visible
    await expect(page.getByRole('button', { name: 'Accept Order' })).toHaveCount(1);
    await expect(page.getByRole('button', { name: 'Reject' })).toHaveCount(1);

    // ACCEPTED -> Mark Preparing calls /fulfilment (not /prepare)
    await page.getByRole('button', { name: 'Mark Preparing' }).click();
    expect(calledActions).toContain('POST /api/v1/vendor/orders/ord-accepted/fulfilment');
    expect(calledActions.some((a) => a.includes('/prepare'))).toBe(false);

    // IN_FULFILMENT -> Mark Completed visible and calls /complete
    await page.getByRole('button', { name: 'Mark Completed' }).nth(1).click();
    expect(calledActions).toContain('POST /api/v1/vendor/orders/ord-fulfilment/complete');

    // Payment Status & Credit Order badges visible across all stages
    await expect(page.getByTestId('order-payment-badge-ord-completed')).toContainText('Unpaid');
    await expect(page.getByTestId('order-credit-badge-ord-completed')).toContainText('Credit Order');
    await expect(page.getByTestId('order-credit-badge-ord-pending')).toContainText('Non-Credit Order');

    // Update Payment Status on COMPLETED order -> PATCH /payment-status
    await page.getByLabel('Payment status for VO-DONE').selectOption('PAID');
    await page.getByRole('button', { name: 'Update Payment' }).nth(3).click();
    expect(calledActions).toContain('PATCH /api/v1/vendor/orders/ord-completed/payment-status');

    // Toggle Credit Order -> PATCH /credit-order
    await page.getByRole('button', { name: 'Mark Credit Order' }).first().click();
    expect(calledActions).toContain('PATCH /api/v1/vendor/orders/ord-pending/credit-order');

    // Order Details modal shows payment, credit, invoice due date, and audit history
    await page.getByRole('button', { name: 'Order Details' }).nth(3).click();
    await expect(page.getByTestId('vendor-order-detail-modal')).toBeVisible();
    await expect(page.getByTestId('vendor-order-detail-modal')).toContainText('INV-2026-001');
    await expect(page.getByTestId('vendor-order-detail-modal')).toContainText('30-day credit terms');
    await page.getByTestId('vendor-order-detail-modal').getByRole('button', { name: 'Close' }).click();
  });
});
