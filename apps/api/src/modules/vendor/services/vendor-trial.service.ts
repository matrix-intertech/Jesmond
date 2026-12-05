import { Injectable } from '@nestjs/common';
import {
  Prisma,
  SubscriptionActorType,
  SubscriptionBillingInterval,
  SubscriptionProfileType,
  SubscriptionSource,
  SubscriptionStatus,
} from '@prisma/client';
import { FeatureFlagService } from '../../admin/feature-flag.service';
import { PrismaService } from '../../prisma/prisma.service';
import { VENDOR_SUBSCRIPTIONS_ENABLED_FLAG } from './vendor-entitlement.service';

const TRIAL_DURATION_DAYS = 7;
const LIVE_SUBSCRIPTION_STATUSES: SubscriptionStatus[] = [
  SubscriptionStatus.TRIALING,
  SubscriptionStatus.ACTIVE,
  SubscriptionStatus.PAST_DUE,
  SubscriptionStatus.GRACE_PERIOD,
];

@Injectable()
export class VendorTrialService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly featureFlagService: FeatureFlagService,
  ) {}

  async startVendorTrial(
    vendorAccountId: string,
    organizationId: string,
    actorUserId = 'system',
  ) {
    const enabled = await this.featureFlagService.isEnabled(
      VENDOR_SUBSCRIPTIONS_ENABLED_FLAG,
    );
    if (!enabled) {
      return { started: false, reason: 'SUBSCRIPTIONS_DISABLED' as const };
    }

    try {
      return await this.prisma.$transaction(async (tx) => {
        const existingTrial = await tx.vendorTrialHistory.findUnique({
          where: { vendorAccountId },
        });
        if (existingTrial) {
          return {
            started: false,
            reason: 'TRIAL_ALREADY_USED' as const,
            trialHistory: existingTrial,
          };
        }

        const existingLiveSub = await tx.organizationSubscription.findFirst({
          where: {
            organizationId,
            profileType: SubscriptionProfileType.VENDOR,
            status: { in: LIVE_SUBSCRIPTION_STATUSES },
          },
        });
        if (existingLiveSub) {
          return {
            started: false,
            reason: 'ACTIVE_SUBSCRIPTION_EXISTS' as const,
            subscription: existingLiveSub,
          };
        }

        const trialPlan = await tx.subscriptionPlan.findFirst({
          where: {
            profileType: SubscriptionProfileType.VENDOR,
            isActive: true,
          },
          orderBy: [{ isFree: 'asc' }, { sortOrder: 'asc' }],
        });
        if (!trialPlan) {
          return {
            started: false,
            reason: 'NO_VENDOR_PLAN_CONFIGURED' as const,
          };
        }

        const now = new Date();
        const endsAt = new Date(
          now.getTime() + TRIAL_DURATION_DAYS * 24 * 60 * 60 * 1000,
        );

        const subscription = await tx.organizationSubscription.create({
          data: {
            organizationId,
            planId: trialPlan.id,
            planVersion: trialPlan.planVersion,
            profileType: SubscriptionProfileType.VENDOR,
            status: SubscriptionStatus.TRIALING,
            billingInterval: SubscriptionBillingInterval.MONTHLY,
            source: SubscriptionSource.FREE_AUTO,
            startsAt: now,
            currentPeriodStart: now,
            currentPeriodEnd: endsAt,
          },
        });

        const trialHistory = await tx.vendorTrialHistory.create({
          data: {
            vendorAccountId,
            organizationId,
            startedAt: now,
            endsAt,
            subscriptionId: subscription.id,
          },
        });

        await tx.subscriptionAuditEvent.create({
          data: {
            organizationId,
            subscriptionId: subscription.id,
            actorId: actorUserId,
            actorType: SubscriptionActorType.USER,
            action: 'VENDOR_TRIAL_STARTED',
            beforeState: Prisma.JsonNull,
            afterState: {
              status: SubscriptionStatus.TRIALING,
              endsAt: endsAt.toISOString(),
            },
            reason: '7-day vendor trial started',
          },
        });

        await tx.auditLog.create({
          data: {
            actorId: actorUserId,
            actorType: 'USER',
            action: 'VENDOR_TRIAL_STARTED',
            resourceType: 'VendorTrialHistory',
            resourceId: trialHistory.id,
            changes: {
              organizationId,
              vendorAccountId,
              subscriptionId: subscription.id,
              endsAt: endsAt.toISOString(),
            },
          },
        });

        return {
          started: true,
          subscription,
          trialHistory,
        };
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        const raced = await this.prisma.vendorTrialHistory.findUnique({
          where: { vendorAccountId },
        });
        return {
          started: false,
          reason: 'TRIAL_ALREADY_USED' as const,
          trialHistory: raced,
        };
      }
      throw error;
    }
  }
}
