import {
  BadRequestException,
  ForbiddenException,
  ServiceUnavailableException,
} from '@nestjs/common';
import {
  OrgType,
  SubscriptionProfileType,
  SubscriptionStatus,
} from '@prisma/client';
import { FeatureFlagService } from '../admin/feature-flag.service';
import { StripeSubscriptionAdapter } from '../subscriptions/payments/stripe-subscription.adapter';
import { ProfileTypeResolverService } from '../subscriptions/services/profile-type-resolver.service';
import { SubscriptionBillingService } from '../subscriptions/services/subscription-billing.service';
import { VendorSubscriptionsController } from './controllers/vendor-subscriptions.controller';
import { VendorEntitlementService } from './services/vendor-entitlement.service';
import { VendorSubscriptionJobsService } from './services/vendor-subscription-jobs.service';

describe('Phase 6 Final Remediation — Billing Portal & 24h Trial Reminders', () => {
  const vendorUser: any = {
    id: 'user-vendor-1',
    email: 'vendor@example.com',
    role: 'ORG_STAFF',
    organizationId: 'org-vendor-1',
    orgRole: 'ADMIN',
    permissions: ['*'],
  };

  const vendorAccount: any = {
    id: 'va-1',
    organizationId: 'org-vendor-1',
    status: 'APPROVED',
  };

  describe('StripeSubscriptionAdapter.createBillingPortalSession', () => {
    it('creates a portal session via Stripe SDK and rejects missing customer ID', async () => {
      const mockCreate = jest.fn().mockResolvedValue({
        id: 'bps_123',
        url: 'https://billing.stripe.com/p/session/bps_123',
      });
      const mockGateway: any = {
        getClient: () => ({
          billingPortal: { sessions: { create: mockCreate } },
        }),
      };
      const adapter = new StripeSubscriptionAdapter(mockGateway);

      await expect(
        adapter.createBillingPortalSession({
          externalCustomerId: '  ',
          returnUrl: 'https://app.example.com/portal/vendor/subscription',
        }),
      ).rejects.toThrow(BadRequestException);

      const res = await adapter.createBillingPortalSession({
        externalCustomerId: 'cus_vendor_123',
        returnUrl: 'https://app.example.com/portal/vendor/subscription',
        idempotencyKey: 'idem-1',
      });
      expect(res).toEqual({
        sessionId: 'bps_123',
        portalUrl: 'https://billing.stripe.com/p/session/bps_123',
      });
      expect(mockCreate).toHaveBeenCalledWith(
        {
          customer: 'cus_vendor_123',
          return_url: 'https://app.example.com/portal/vendor/subscription',
        },
        { idempotencyKey: 'idem-1' },
      );
    });
  });

  describe('VendorSubscriptionsController & SubscriptionBillingService Billing Portal', () => {
    function buildController(opts: {
      vendorFlag: boolean | null;
      stripeSwitch?: boolean;
      vendorCustomerId?: string | null;
      isAdmin?: boolean;
      stripeError?: Error;
    }) {
      const prisma: any = {
        featureFlag: {
          findUnique: jest.fn().mockImplementation(async ({ where }: any) => {
            if (where.key === 'VENDOR_SUBSCRIPTIONS_ENABLED') {
              return opts.vendorFlag === null
                ? null
                : { enabled: opts.vendorFlag };
            }
            if (where.key === 'STRIPE_PAYMENTS_ENABLED') {
              return { enabled: opts.stripeSwitch ?? true };
            }
            return { enabled: true };
          }),
        },
        organization: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'org-vendor-1',
            type: OrgType.RETAIL,
            businessCategory: 'RETAIL',
            deletedAt: null,
          }),
        },
        organizationSubscription: {
          findFirst: jest.fn().mockImplementation(async ({ where }: any) => {
            if (where.profileType !== SubscriptionProfileType.VENDOR) {
              return {
                id: 'sub-retail',
                externalCustomerId: 'cus_retail_should_never_be_used',
              };
            }
            if (!opts.vendorCustomerId) return null;
            return {
              id: 'sub-vendor',
              externalCustomerId: opts.vendorCustomerId,
            };
          }),
        },
      };

      const flagService = new FeatureFlagService(prisma);
      const entitlementService = new VendorEntitlementService(
        prisma,
        flagService,
        {} as any,
        {} as any,
      );

      const stripeAdapter: any = {
        isConfigured: () => true,
        createBillingPortalSession: opts.stripeError
          ? jest.fn().mockRejectedValue(opts.stripeError)
          : jest.fn().mockResolvedValue({
              sessionId: 'bps_vendor_1',
              portalUrl: 'https://billing.stripe.com/p/session/bps_vendor_1',
            }),
      };

      const billingService = new SubscriptionBillingService(
        prisma,
        flagService,
        stripeAdapter,
        new ProfileTypeResolverService(),
        {} as any,
      );

      const accessService: any = {
        assertOrgAdminOrVendorAdmin: jest.fn().mockImplementation(() => {
          if (opts.isAdmin === false) {
            throw new ForbiddenException('Admin required');
          }
        }),
      };

      const controller = new VendorSubscriptionsController(
        entitlementService,
        {} as any,
        billingService,
        accessService,
      );

      return { controller, billingService, stripeAdapter, prisma };
    }

    const origFrontendUrl = process.env.FRONTEND_URL;
    const origAppUrl = process.env.APP_URL;

    beforeEach(() => {
      process.env.FRONTEND_URL = 'https://app.jesmond.test';
      delete process.env.APP_URL;
    });

    afterEach(() => {
      if (origFrontendUrl !== undefined) {
        process.env.FRONTEND_URL = origFrontendUrl;
      } else {
        delete process.env.FRONTEND_URL;
      }
      if (origAppUrl !== undefined) {
        process.env.APP_URL = origAppUrl;
      } else {
        delete process.env.APP_URL;
      }
    });

    it('blocks Billing Portal when VENDOR_SUBSCRIPTIONS_ENABLED is OFF or missing', async () => {
      const off = buildController({
        vendorFlag: false,
        vendorCustomerId: 'cus_vendor_1',
      });
      await expect(
        off.controller.createBillingPortal(
          { user: vendorUser, vendorAccount },
          {},
        ),
      ).rejects.toThrow(ForbiddenException);

      const missing = buildController({
        vendorFlag: null,
        vendorCustomerId: 'cus_vendor_1',
      });
      await expect(
        missing.controller.createBillingPortal(
          { user: vendorUser, vendorAccount },
          {},
        ),
      ).rejects.toThrow(ForbiddenException);
    });

    it('uses configured FRONTEND_URL, ignores any extra client returnUrl, and falls back to APP_URL', async () => {
      const { controller, stripeAdapter } = buildController({
        vendorFlag: true,
        vendorCustomerId: 'cus_vendor_1',
      });

      const res = await controller.createBillingPortal(
        { user: vendorUser, vendorAccount },
        { returnUrl: 'https://evil.example.com/phish' } as any,
      );

      expect(res).toEqual({
        portalUrl: 'https://billing.stripe.com/p/session/bps_vendor_1',
      });
      expect((res as any).externalCustomerId).toBeUndefined();
      expect(stripeAdapter.createBillingPortalSession).toHaveBeenCalledWith(
        expect.objectContaining({
          externalCustomerId: 'cus_vendor_1',
          returnUrl: 'https://app.jesmond.test/portal/vendor/subscription',
        }),
      );

      delete process.env.FRONTEND_URL;
      process.env.APP_URL = 'https://fallback.jesmond.test';
      await controller.createBillingPortal(
        { user: vendorUser, vendorAccount },
        {},
      );
      expect(stripeAdapter.createBillingPortalSession).toHaveBeenLastCalledWith(
        expect.objectContaining({
          returnUrl: 'https://fallback.jesmond.test/portal/vendor/subscription',
        }),
      );
    });

    it('rejects external origin, malformed URL, untrusted schemes, credentials, and missing app URL config', async () => {
      const { billingService } = buildController({
        vendorFlag: true,
        vendorCustomerId: 'cus_vendor_1',
      });

      await expect(
        billingService.createBillingPortalSession({
          organizationId: 'org-vendor-1',
          profileType: SubscriptionProfileType.VENDOR,
          returnUrl: 'https://evil.example.com/steal',
        }),
      ).rejects.toThrow(BadRequestException);

      await expect(
        billingService.createBillingPortalSession({
          organizationId: 'org-vendor-1',
          profileType: SubscriptionProfileType.VENDOR,
          returnUrl: 'not-a-valid-url',
        }),
      ).rejects.toThrow(BadRequestException);

      await expect(
        billingService.createBillingPortalSession({
          organizationId: 'org-vendor-1',
          profileType: SubscriptionProfileType.VENDOR,
          returnUrl: 'javascript:alert(1)',
        }),
      ).rejects.toThrow(BadRequestException);

      await expect(
        billingService.createBillingPortalSession({
          organizationId: 'org-vendor-1',
          profileType: SubscriptionProfileType.VENDOR,
          returnUrl: 'https://user:pass@app.jesmond.test/portal/vendor/subscription',
        }),
      ).rejects.toThrow(BadRequestException);

      delete process.env.FRONTEND_URL;
      delete process.env.APP_URL;
      await expect(
        billingService.createBillingPortalSession({
          organizationId: 'org-vendor-1',
          profileType: SubscriptionProfileType.VENDOR,
        }),
      ).rejects.toThrow(ServiceUnavailableException);
    });

    it('blocks unauthorized staff and refuses to fall back to a RETAIL Stripe customer', async () => {
      const unauthorized = buildController({
        vendorFlag: true,
        vendorCustomerId: 'cus_vendor_1',
        isAdmin: false,
      });
      await expect(
        unauthorized.controller.createBillingPortal(
          { user: vendorUser, vendorAccount },
          {},
        ),
      ).rejects.toThrow(ForbiddenException);

      const retailOnly = buildController({
        vendorFlag: true,
        vendorCustomerId: null,
      });
      await expect(
        retailOnly.controller.createBillingPortal(
          { user: vendorUser, vendorAccount },
          {},
        ),
      ).rejects.toThrow(BadRequestException);
    });

    it('propagates Stripe adapter failures safely and honors flag OFF -> ON toggle', async () => {
      const failing = buildController({
        vendorFlag: true,
        vendorCustomerId: 'cus_vendor_1',
        stripeError: new ServiceUnavailableException('Stripe API unavailable'),
      });
      await expect(
        failing.controller.createBillingPortal(
          { user: vendorUser, vendorAccount },
          {},
        ),
      ).rejects.toThrow(ServiceUnavailableException);

      let flagState = false;
      const { controller, prisma } = buildController({
        vendorFlag: true,
        vendorCustomerId: 'cus_vendor_1',
      });
      prisma.featureFlag.findUnique.mockImplementation(async ({ where }: any) => {
        if (where.key === 'VENDOR_SUBSCRIPTIONS_ENABLED') {
          return { enabled: flagState };
        }
        return { enabled: true };
      });

      await expect(
        controller.createBillingPortal(
          { user: vendorUser, vendorAccount },
          {},
        ),
      ).rejects.toThrow(ForbiddenException);

      flagState = true;
      const reopened = await controller.createBillingPortal(
        { user: vendorUser, vendorAccount },
        {},
      );
      expect(reopened.portalUrl).toContain('bps_vendor_1');
    });
  });

  describe('VendorSubscriptionJobsService 24-hour Trial Reminder', () => {
    it('sends 24h reminders with idempotency key, excludes >24h/expired/converted, and uses explicit Australia/Sydney timezone', async () => {
      const now = new Date('2026-12-05T10:00:00.000Z');
      const within24h = new Date(now.getTime() + 20 * 60 * 60 * 1000);
      const outside24h = new Date(now.getTime() + 36 * 60 * 60 * 1000);

      const allTrials = [
        {
          id: 'trial-due-20h',
          organizationId: 'org-1',
          endsAt: within24h,
          expiredAt: null,
          convertedAt: null,
          status: SubscriptionStatus.TRIALING,
        },
        {
          id: 'trial-36h',
          organizationId: 'org-2',
          endsAt: outside24h,
          expiredAt: null,
          convertedAt: null,
          status: SubscriptionStatus.TRIALING,
        },
        {
          id: 'trial-converted',
          organizationId: 'org-3',
          endsAt: within24h,
          expiredAt: null,
          convertedAt: new Date(),
          status: SubscriptionStatus.ACTIVE,
        },
        {
          id: 'trial-expired',
          organizationId: 'org-4',
          endsAt: new Date(now.getTime() - 1000),
          expiredAt: new Date(),
          convertedAt: null,
          status: SubscriptionStatus.EXPIRED,
        },
      ];

      const prisma: any = {
        $transaction: jest.fn(async (cb: any) =>
          cb({
            $queryRaw: jest.fn().mockImplementation(async () => {
              const threshold = new Date(now.getTime() + 24 * 60 * 60 * 1000);
              return allTrials.filter(
                (t) =>
                  t.expiredAt === null &&
                  t.convertedAt === null &&
                  t.endsAt > now &&
                  t.endsAt <= threshold &&
                  t.status === SubscriptionStatus.TRIALING,
              );
            }),
          }),
        ),
      };

      const notifications: any = {
        notifyOrganizationAdmins: jest.fn().mockResolvedValue(undefined),
      };

      const jobs = new VendorSubscriptionJobsService(prisma, notifications);
      const res = await jobs.handleTrialReminderJob(now);

      expect(res).toEqual({ remindedCount: 1 });
      expect(notifications.notifyOrganizationAdmins).toHaveBeenCalledTimes(1);
      expect(notifications.notifyOrganizationAdmins).toHaveBeenCalledWith(
        expect.objectContaining({
          organizationId: 'org-1',
          type: 'VENDOR_TRIAL_EXPIRING_SOON',
          idempotencyPrefix: 'vendor_trial_expiring:trial-due-20h',
        }),
      );

      // Verify explicit timezone metadata on Cron decorator
      const scheduleTz = Reflect.getMetadata(
        'SCHEDULE_CRON_OPTIONS',
        VendorSubscriptionJobsService.prototype.handleTrialReminderJob,
      );
      expect(scheduleTz?.timeZone).toBe(
        process.env.APP_TIMEZONE || 'Australia/Sydney',
      );
    });
  });
});
