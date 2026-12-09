import { test, expect } from '@playwright/test';

test.describe('Buyer Marketplace Phase 1 & Phase 2', () => {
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
  };

  test('renders Buyer Workspace, Discover Suppliers, Supplier Profile, and Saved Suppliers', async ({
    page,
  }) => {
    await page.addInitScript(
      ({ usr }: { usr: any }) => {
        localStorage.setItem('access_token', 'mock-buyer-jwt');
        localStorage.setItem('user', JSON.stringify(usr));
      },
      { usr: buyerUser },
    );

    await page.route(/\/api\/v1\//, async (route: any) => {
      const url = route.request().url();
      if (url.includes('/auth/me')) {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ user: buyerUser }),
        });
        return;
      }
      if (url.includes('/credentials/requirements')) {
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
      if (url.includes('/buyer/me') || url.includes('/buyer/dashboard')) {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            user: { id: buyerUser.id, email: buyerUser.email, orgRole: 'ORG_STAFF', permissions: buyerUser.permissions },
            organization: {
              id: buyerUser.organizationId,
              name: 'Jesmond Demo Buyer Hospitality (DEMO)',
              abn: null,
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
            summary: { savedSuppliersCount: 1, publishedSuppliersCount: 1 },
            recentSavedSuppliers: [],
            featuredCategories: [{ id: 'cat-1', name: 'Beverages', slug: 'beverages' }],
          }),
        });
        return;
      }
      if (url.includes('/buyer/suppliers/filters')) {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            categories: [{ id: 'cat-1', name: 'Beverages', slug: 'beverages' }],
            countries: [],
            states: [],
            cities: [],
            suburbs: [],
          }),
        });
        return;
      }
      if (url.includes('/buyer/suppliers/prof-1/catalogue')) {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            supplier: { profileId: 'prof-1', vendorAccountId: 'va-1', name: 'Jesmond Demo Supply Co.' },
            items: [
              {
                id: 'off-1',
                type: 'PRODUCT',
                name: 'Organic Sparkling Water 24-Pack',
                sku: 'OSW-24',
                description: 'Australian spring water',
                unitOfMeasure: 'case',
                pricingModel: 'FIXED',
                basePriceMinor: 3600,
                currency: 'AUD',
                minOrderQty: 2,
                minOrderValueMinor: null,
                inventoryMode: 'BASIC_AVAILABILITY',
                availability: { status: 'AVAILABLE', availableQty: null },
                category: { id: 'cat-1', name: 'Beverages', slug: 'beverages' },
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
            name: 'Jesmond Demo Supply Co.',
            slug: 'jesmond-demo-supply',
            description: 'Wholesale beverage supplier',
            logoUrl: null,
            fulfilmentOptions: ['VENDOR_DELIVERY'],
            businessIdentity: {
              organizationName: 'Jesmond Demo Supply Co.',
              abn: '12 345 678 901',
              verificationStatus: 'VERIFIED',
              isVerifiedBusiness: true,
            },
            catalogueStatus: 'PUBLISHED',
            publishedOfferingsCount: 1,
            isSaved: true,
            locations: [],
            categories: [{ id: 'cat-1', name: 'Beverages', slug: 'beverages' }],
          }),
        });
        return;
      }
      if (url.includes('/buyer/suppliers')) {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            items: [
              {
                profileId: 'prof-1',
                vendorAccountId: 'va-1',
                name: 'Jesmond Demo Supply Co.',
                slug: 'jesmond-demo-supply',
                description: 'Wholesale beverage supplier',
                logoUrl: null,
                fulfilmentOptions: ['VENDOR_DELIVERY'],
                verificationStatus: 'VERIFIED',
                isVerifiedBusiness: true,
                publishedOfferingsCount: 1,
                categories: [{ id: 'cat-1', name: 'Beverages', slug: 'beverages' }],
                primaryLocation: {
                  id: 'loc-1',
                  name: 'Sydney Warehouse',
                  suburb: 'Alexandria',
                  city: 'Sydney',
                  state: 'NSW',
                  country: 'Australia',
                  postcode: '2015',
                },
                isSaved: true,
              },
            ],
            pagination: { page: 1, limit: 12, total: 1, totalPages: 1 },
          }),
        });
        return;
      }
      if (url.includes('/buyer/saved-suppliers')) {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            items: [
              {
                id: 'saved-1',
                vendorAccountId: 'va-1',
                profileId: 'prof-1',
                name: 'Jesmond Demo Supply Co.',
                logoUrl: null,
                description: 'Wholesale beverage supplier',
                abn: '12 345 678 901',
                verificationStatus: 'VERIFIED',
                publishedOfferingsCount: 1,
                primaryLocation: null,
                notes: null,
                savedAt: '2026-12-09T00:00:00.000Z',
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
        body: JSON.stringify({}),
      });
    });

    await page.goto('/portal/buyer');
    await expect(page.getByTestId('buyer-dashboard-page')).toBeVisible();
    await expect(page.getByText('Jesmond Demo Buyer Hospitality (DEMO)')).toBeVisible();

    await page.goto('/portal/buyer/discover');
    await expect(page.getByTestId('buyer-discover-page')).toBeVisible();
    await expect(page.getByText('Jesmond Demo Supply Co.')).toBeVisible();

    await page.goto('/portal/buyer/suppliers/prof-1');
    await expect(page.getByTestId('buyer-supplier-profile-page')).toBeVisible();
    await expect(page.getByText('Organic Sparkling Water 24-Pack')).toBeVisible();

    await page.goto('/portal/buyer/saved-suppliers');
    await expect(page.getByTestId('buyer-saved-suppliers-page')).toBeVisible();
    await expect(page.getByText('Jesmond Demo Supply Co.')).toBeVisible();
  });
});
