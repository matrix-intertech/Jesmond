import { ForbiddenException, Injectable } from '@nestjs/common';
import {
  SubscriptionProfileType,
  SubscriptionStatus,
} from '@prisma/client';
import { FeatureFlagService } from '../../admin/feature-flag.service';
import { PrismaService } from '../../prisma/prisma.service';
import { EntitlementResolverService } from '../../subscriptions/services/entitlement-resolver.service';
import { SubscriptionStatusService } from '../../subscriptions/services/subscription-status.service';

export const VENDOR_SUBSCRIPTIONS_ENABLED_FLAG =
  'VENDOR_SUBSCRIPTIONS_ENABLED';

const LIVE_SUBSCRIPTION_STATUSES: SubscriptionStatus[] = [
  SubscriptionStatus.TRIALING,
  SubscriptionStatus.ACTIVE,
  SubscriptionStatus.PAST_DUE,
  SubscriptionStatus.GRACE_PERIOD,
];

@Injectable()
export class VendorEntitlementService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly featureFlagService: FeatureFlagService,
    private readonly entitlementResolver: EntitlementResolverService,
    private readonly statusService: SubscriptionStatusService,
  ) {}

  async isVendorSubscriptionsEnabled(): Promise<boolean> {
    return this.featureFlagService.isEnabled(VENDOR_SUBSCRIPTIONS_ENABLED_FLAG);
  }

  async hasActiveVendorEntitlement(
    organizationId: string,
    at: Date = new Date(),
  ): Promise<boolean> {
    const enabled = await this.isVendorSubscriptionsEnabled();
    if (!enabled) return true;

    const subscription = await this.prisma.organizationSubscription.findFirst({
      where: {
        organizationId,
        profileType: SubscriptionProfileType.VENDOR,
        status: { in: LIVE_SUBSCRIPTION_STATUSES },
      },
      include: { plan: { select: { isFree: true } } },
    });

    if (!subscription) {
      return false;
    }

    const evaluated = this.statusService.evaluateAccess(
      {
        status: subscription.status,
        billingInterval: subscription.billingInterval,
        isFreePlan: subscription.plan.isFree,
        cancelAtPeriodEnd: subscription.cancelAtPeriodEnd,
        currentPeriodEnd: subscription.currentPeriodEnd,
        graceEndsAt: subscription.graceEndsAt,
        canceledAt: subscription.canceledAt,
      },
      at,
    );

    return evaluated.isActive;
  }

  async assertVendorCanAcceptNewBuyerRequests(
    organizationId: string,
  ): Promise<{ allowed: true; enforced: boolean }> {
    const enabled = await this.isVendorSubscriptionsEnabled();
    if (!enabled) {
      return { allowed: true, enforced: false };
    }

    const active = await this.hasActiveVendorEntitlement(organizationId);
    if (!active) {
      throw new ForbiddenException(
        'An active vendor subscription or 7-day trial is required to accept new buyer relationships or RFQ invitations.',
      );
    }

    return { allowed: true, enforced: true };
  }

  async getVendorSubscriptionOverview(
    vendorAccountId: string,
    organizationId: string,
  ) {
    const [subscriptionsEnabled, trialHistory, availablePlans, subscription] =
      await Promise.all([
        this.isVendorSubscriptionsEnabled(),
        this.prisma.vendorTrialHistory.findUnique({
          where: { vendorAccountId },
        }),
        this.prisma.subscriptionPlan.findMany({
          where: {
            profileType: SubscriptionProfileType.VENDOR,
            isActive: true,
            isPublic: true,
          },
          orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
          include: {
            prices: {
              where: { isActive: true },
              orderBy: { unitAmountMinor: 'asc' },
            },
          },
        }),
        this.prisma.organizationSubscription.findFirst({
          where: {
            organizationId,
            profileType: SubscriptionProfileType.VENDOR,
          },
          orderBy: { createdAt: 'desc' },
          include: {
            plan: true,
            planPrice: true,
          },
        }),
      ]);

    let entitlements = null;
    if (subscription) {
      try {
        entitlements = await this.entitlementResolver.resolveForOrganization(
          organizationId,
          { profileType: SubscriptionProfileType.VENDOR },
        );
      } catch {
        entitlements = null;
      }
    }

    const hasStripeCustomer = Boolean(subscription?.externalCustomerId);
    const safeSubscription = subscription
      ? {
          id: subscription.id,
          status: subscription.status,
          billingInterval: subscription.billingInterval,
          currentPeriodStart: subscription.currentPeriodStart,
          currentPeriodEnd: subscription.currentPeriodEnd,
          cancelAtPeriodEnd: subscription.cancelAtPeriodEnd,
          graceEndsAt: subscription.graceEndsAt,
          plan: subscription.plan,
          planPrice: subscription.planPrice,
        }
      : null;

    return {
      subscriptionsEnabled,
      hasStripeCustomer,
      canOpenBillingPortal: subscriptionsEnabled && hasStripeCustomer,
      subscription: safeSubscription,
      trialHistory,
      entitlements,
      availablePlans,
    };
  }
}
