import { ForbiddenException } from '@nestjs/common';
import {
  OrgType,
  Prisma,
  PrismaClient,
  SubscriptionBillingInterval,
  SubscriptionPlanTier,
  SubscriptionProfileType,
  SubscriptionSource,
  SubscriptionStatus,
} from '@prisma/client';
import { ProfileTypeResolverService } from '../subscriptions/services/profile-type-resolver.service';
import { SubscriptionStatusService } from '../subscriptions/services/subscription-status.service';
import { VendorEntitlementService } from './services/vendor-entitlement.service';
import { VendorSubscriptionJobsService } from './services/vendor-subscription-jobs.service';
import { VendorTrialService } from './services/vendor-trial.service';

describe('Vendor Subscriptions, Trials & Multi-Profile Coexistence', () => {
  const mockFeatureFlagService = {
    isEnabled: jest.fn(),
  };

  const mockEntitlementResolver = {
    resolveForOrganization: jest.fn(),
  };

  const mockNotificationsService = {
    notifyOrganizationAdmins: jest.fn().mockResolvedValue(undefined),
  };

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('ProfileTypeResolverService resolves VENDOR explicitly while preserving non-vendor rules', () => {
    const resolver = new ProfileTypeResolverService();
    expect(
      resolver.resolve({ type: OrgType.UNIVERSITY }, SubscriptionProfileType.VENDOR),
    ).toEqual({ eligible: true, profileType: SubscriptionProfileType.VENDOR });

    expect(resolver.resolve({ type: OrgType.UNIVERSITY })).toEqual({
      eligible: false,
      reason: 'EXCLUDED_UNIVERSITY',
    });
  });

  it('VendorEntitlementService bypasses gating when VENDOR_SUBSCRIPTIONS_ENABLED is false and enforces when true', async () => {
    const prisma: any = {
      organizationSubscription: {
        findFirst: jest.fn().mockResolvedValue(null),
      },
    };
    const service = new VendorEntitlementService(
      prisma,
      mockFeatureFlagService as any,
      mockEntitlementResolver as any,
      new SubscriptionStatusService(),
    );

    mockFeatureFlagService.isEnabled.mockResolvedValue(false);
    await expect(
      service.assertVendorCanAcceptNewBuyerRequests('org-1'),
    ).resolves.toEqual({ allowed: true, enforced: false });

    mockFeatureFlagService.isEnabled.mockResolvedValue(true);
    await expect(
      service.assertVendorCanAcceptNewBuyerRequests('org-1'),
    ).rejects.toThrow(ForbiddenException);

    prisma.organizationSubscription.findFirst.mockResolvedValue({
      id: 'sub-1',
      status: SubscriptionStatus.TRIALING,
      billingInterval: SubscriptionBillingInterval.MONTHLY,
      cancelAtPeriodEnd: false,
      currentPeriodEnd: new Date(Date.now() + 86400000),
      graceEndsAt: null,
      canceledAt: null,
      plan: { isFree: false },
    });

    await expect(
      service.assertVendorCanAcceptNewBuyerRequests('org-1'),
    ).resolves.toEqual({ allowed: true, enforced: true });
  });

  it('VendorTrialService does not start trial when feature flag is disabled or no VENDOR plan exists', async () => {
    const prisma: any = {
      $transaction: jest.fn(async (cb: any) =>
        cb({
          vendorTrialHistory: { findUnique: jest.fn().mockResolvedValue(null) },
          organizationSubscription: {
            findFirst: jest.fn().mockResolvedValue(null),
          },
          subscriptionPlan: { findFirst: jest.fn().mockResolvedValue(null) },
        }),
      ),
    };
    const trialService = new VendorTrialService(
      prisma,
      mockFeatureFlagService as any,
    );

    mockFeatureFlagService.isEnabled.mockResolvedValue(false);
    await expect(
      trialService.startVendorTrial('va-1', 'org-1', 'user-1'),
    ).resolves.toEqual({ started: false, reason: 'SUBSCRIPTIONS_DISABLED' });

    mockFeatureFlagService.isEnabled.mockResolvedValue(true);
    await expect(
      trialService.startVendorTrial('va-1', 'org-1', 'user-1'),
    ).resolves.toEqual({ started: false, reason: 'NO_VENDOR_PLAN_CONFIGURED' });
  });

  const dbUrl = process.env.DATABASE_URL ?? '';
  const canRunDisposableDbTests = dbUrl.includes('jesmond_vendor_disposable');

  (canRunDisposableDbTests ? describe : describe.skip)(
    'Disposable DB Multi-Profile Partial Index, 7-Day Trial & Cron Expiry',
    () => {
      let db: PrismaClient;

      beforeAll(async () => {
        db = new PrismaClient({ datasources: { db: { url: dbUrl } } });
        await db.$connect();
      });

      afterAll(async () => {
        await db.$disconnect();
      });

      it('allows simultaneous RETAIL + VENDOR subscriptions, blocks duplicate active VENDOR, enforces 7-day trial, and expires due trials', async () => {
        const suffix = Date.now().toString();
        const org = await db.organization.create({
          data: {
            name: `SubVendorOrg-${suffix}`,
            type: 'RETAIL',
            businessCategory: 'RETAIL',
          },
        });
        const va = await db.vendorAccount.create({
          data: {
            organizationId: org.id,
            status: 'APPROVED',
          },
        });
        const retailPlan = await db.subscriptionPlan.create({
          data: {
            profileType: SubscriptionProfileType.RETAIL,
            code: `RETAIL_TEST_${suffix}`,
            name: 'Retail Test',
            tier: SubscriptionPlanTier.STANDARD,
          },
        });
        const vendorPlan = await db.subscriptionPlan.create({
          data: {
            profileType: SubscriptionProfileType.VENDOR,
            code: `VENDOR_TEST_${suffix}`,
            name: 'Vendor Test',
            tier: SubscriptionPlanTier.STANDARD,
          },
        });

        try {
          // 1. Coexistence: RETAIL + VENDOR active simultaneously on same org
          const retailSub = await db.organizationSubscription.create({
            data: {
              organizationId: org.id,
              planId: retailPlan.id,
              profileType: SubscriptionProfileType.RETAIL,
              status: SubscriptionStatus.ACTIVE,
              billingInterval: SubscriptionBillingInterval.MONTHLY,
              source: SubscriptionSource.MANUAL_ADMIN,
            },
          });
          expect(retailSub.profileType).toBe(SubscriptionProfileType.RETAIL);

          // 2. Concurrent VENDOR subscription creations: only 1 succeeds
          const concurrentSubs = await Promise.allSettled([
            db.organizationSubscription.create({
              data: {
                organizationId: org.id,
                planId: vendorPlan.id,
                profileType: SubscriptionProfileType.VENDOR,
                status: SubscriptionStatus.TRIALING,
                billingInterval: SubscriptionBillingInterval.MONTHLY,
                source: SubscriptionSource.FREE_AUTO,
              },
            }),
            db.organizationSubscription.create({
              data: {
                organizationId: org.id,
                planId: vendorPlan.id,
                profileType: SubscriptionProfileType.VENDOR,
                status: SubscriptionStatus.TRIALING,
                billingInterval: SubscriptionBillingInterval.MONTHLY,
                source: SubscriptionSource.FREE_AUTO,
              },
            }),
          ]);
          expect(
            concurrentSubs.filter((r) => r.status === 'fulfilled'),
          ).toHaveLength(1);
          expect(
            concurrentSubs.filter((r) => r.status === 'rejected'),
          ).toHaveLength(1);

          const activeVendorSub = (
            concurrentSubs.find(
              (r) => r.status === 'fulfilled',
            ) as PromiseFulfilledResult<any>
          ).value;

          // 3. Composite FK rejects linking VendorTrialHistory to a non-VENDOR (RETAIL) subscription
          const now = new Date();
          const sevenDays = new Date(now.getTime() + 7 * 86400000);
          await expect(
            db.vendorTrialHistory.create({
              data: {
                vendorAccountId: va.id,
                organizationId: org.id,
                startedAt: now,
                endsAt: sevenDays,
                subscriptionId: retailSub.id,
              },
            }),
          ).rejects.toThrow();

          // 4. 7-day CHECK constraint rejects 14-day trial
          const fourteenDays = new Date(now.getTime() + 14 * 86400000);
          await expect(
            db.vendorTrialHistory.create({
              data: {
                vendorAccountId: va.id,
                organizationId: org.id,
                startedAt: now,
                endsAt: fourteenDays,
                subscriptionId: activeVendorSub.id,
              },
            }),
          ).rejects.toThrow();

          // 5. Concurrent trial creation: only 1 succeeds
          const eightDaysAgo = new Date(now.getTime() - 8 * 86400000);
          const oneDayAgo = new Date(eightDaysAgo.getTime() + 7 * 86400000);
          const concurrentTrials = await Promise.allSettled([
            db.vendorTrialHistory.create({
              data: {
                vendorAccountId: va.id,
                organizationId: org.id,
                startedAt: eightDaysAgo,
                endsAt: oneDayAgo,
                subscriptionId: activeVendorSub.id,
              },
            }),
            db.vendorTrialHistory.create({
              data: {
                vendorAccountId: va.id,
                organizationId: org.id,
                startedAt: eightDaysAgo,
                endsAt: oneDayAgo,
                subscriptionId: activeVendorSub.id,
              },
            }),
          ]);
          expect(
            concurrentTrials.filter((r) => r.status === 'fulfilled'),
          ).toHaveLength(1);
          expect(
            concurrentTrials.filter((r) => r.status === 'rejected'),
          ).toHaveLength(1);
          const trial = (
            concurrentTrials.find(
              (r) => r.status === 'fulfilled',
            ) as PromiseFulfilledResult<any>
          ).value;

          const jobsService = new VendorSubscriptionJobsService(
            db as any,
            mockNotificationsService as any,
          );
          const res = await jobsService.handleTrialExpiryJob();
          expect(res.expiredCount).toBeGreaterThanOrEqual(1);

          const refreshedTrial = await db.vendorTrialHistory.findUnique({
            where: { id: trial.id },
          });
          const refreshedSub = await db.organizationSubscription.findUnique({
            where: { id: activeVendorSub.id },
          });
          expect(refreshedTrial?.expiredAt).not.toBeNull();
          expect(refreshedSub?.status).toBe(SubscriptionStatus.EXPIRED);
        } finally {
          await db.subscriptionAuditEvent.deleteMany({
            where: { organizationId: org.id },
          });
          await db.vendorTrialHistory.deleteMany({
            where: { vendorAccountId: va.id },
          });
          await db.organizationSubscription.deleteMany({
            where: { organizationId: org.id },
          });
          await db.subscriptionPlan.deleteMany({
            where: { id: { in: [retailPlan.id, vendorPlan.id] } },
          });
          await db.vendorAccount.deleteMany({ where: { id: va.id } });
          await db.organization.deleteMany({ where: { id: org.id } });
        }
      });
    },
  );
});
