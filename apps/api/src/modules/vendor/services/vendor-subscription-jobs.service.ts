import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import {
  SubscriptionActorType,
  SubscriptionProfileType,
  SubscriptionStatus,
} from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { VendorNotificationsService } from './vendor-notifications.service';

@Injectable()
export class VendorSubscriptionJobsService {
  private readonly logger = new Logger(VendorSubscriptionJobsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly notificationsService: VendorNotificationsService,
  ) {}

  @Cron(CronExpression.EVERY_HOUR)
  async handleTrialExpiryJob() {
    const now = new Date();
    const expiredTrials = await this.prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<
        Array<{
          id: string;
          vendorAccountId: string;
          organizationId: string;
          subscriptionId: string | null;
        }>
      >`
        SELECT "id", "vendorAccountId", "organizationId", "subscriptionId"
        FROM "VendorTrialHistory"
        WHERE "expiredAt" IS NULL
          AND "convertedAt" IS NULL
          AND "endsAt" <= ${now}
        FOR UPDATE SKIP LOCKED
      `;

      for (const row of rows) {
        await tx.vendorTrialHistory.update({
          where: { id: row.id },
          data: { expiredAt: now },
        });

        if (row.subscriptionId) {
          const sub = await tx.organizationSubscription.findUnique({
            where: { id: row.subscriptionId },
            select: { id: true, status: true },
          });
          if (sub && sub.status === SubscriptionStatus.TRIALING) {
            await tx.organizationSubscription.update({
              where: { id: sub.id },
              data: { status: SubscriptionStatus.EXPIRED },
            });

            await tx.subscriptionAuditEvent.create({
              data: {
                organizationId: row.organizationId,
                subscriptionId: sub.id,
                actorId: 'vendor-trial-expiry-cron',
                actorType: SubscriptionActorType.SYSTEM,
                action: 'VENDOR_TRIAL_EXPIRED',
                beforeState: { status: SubscriptionStatus.TRIALING },
                afterState: { status: SubscriptionStatus.EXPIRED },
                reason: '7-day vendor trial expired',
              },
            });
          }
        }
      }

      return rows;
    });

    for (const row of expiredTrials) {
      await this.notificationsService.notifyOrganizationAdmins({
        organizationId: row.organizationId,
        type: 'VENDOR_TRIAL_EXPIRED',
        title: 'Your 7-day vendor trial has expired',
        body: 'Upgrade to a vendor subscription plan to continue receiving new buyer relationships and RFQs.',
        actionUrl: '/portal/vendor/subscription',
        metadata: { trialId: row.id, subscriptionId: row.subscriptionId },
        idempotencyPrefix: `vendor_trial_expired:${row.id}`,
      });
    }

    if (expiredTrials.length > 0) {
      this.logger.log(`Expired ${expiredTrials.length} vendor trial(s).`);
    }
    return { expiredCount: expiredTrials.length };
  }

  @Cron(CronExpression.EVERY_HOUR)
  async handleGraceAndCancellationExpiryJob() {
    const now = new Date();
    const transitioned = await this.prisma.$transaction(async (tx) => {
      const subs = await tx.$queryRaw<
        Array<{
          id: string;
          organizationId: string;
          status: SubscriptionStatus;
          cancelAtPeriodEnd: boolean;
        }>
      >`
        SELECT "id", "organizationId", "status", "cancelAtPeriodEnd"
        FROM "OrganizationSubscription"
        WHERE "profileType" = ${SubscriptionProfileType.VENDOR}::"SubscriptionProfileType"
          AND (
            ("status" IN ('PAST_DUE', 'GRACE_PERIOD') AND "graceEndsAt" IS NOT NULL AND "graceEndsAt" <= ${now})
            OR
            ("status" = 'ACTIVE' AND "cancelAtPeriodEnd" = true AND "currentPeriodEnd" IS NOT NULL AND "currentPeriodEnd" <= ${now})
          )
        FOR UPDATE SKIP LOCKED
      `;

      for (const sub of subs) {
        const nextStatus = sub.cancelAtPeriodEnd
          ? SubscriptionStatus.CANCELED
          : SubscriptionStatus.EXPIRED;
        await tx.organizationSubscription.update({
          where: { id: sub.id },
          data: {
            status: nextStatus,
            ...(nextStatus === SubscriptionStatus.CANCELED
              ? { canceledAt: now }
              : {}),
          },
        });
        await tx.subscriptionAuditEvent.create({
          data: {
            organizationId: sub.organizationId,
            subscriptionId: sub.id,
            actorId: 'vendor-sub-expiry-cron',
            actorType: SubscriptionActorType.SYSTEM,
            action: 'VENDOR_SUBSCRIPTION_EXPIRED',
            beforeState: { status: sub.status },
            afterState: { status: nextStatus },
            reason: 'Grace period or cancel-at-period-end elapsed',
          },
        });
      }

      return subs;
    });

    return { transitionedCount: transitioned.length };
  }

  @Cron(CronExpression.EVERY_HOUR, {
    timeZone: process.env.APP_TIMEZONE || 'Australia/Sydney',
  })
  async handleTrialReminderJob(now: Date = new Date()) {
    const threshold = new Date(now.getTime() + 24 * 60 * 60 * 1000);
    const expiringSoon = await this.prisma.$transaction(async (tx) => {
      return tx.$queryRaw<
        Array<{ id: string; organizationId: string; endsAt: Date }>
      >`
        SELECT t."id", t."organizationId", t."endsAt"
        FROM "VendorTrialHistory" t
        LEFT JOIN "OrganizationSubscription" s ON s."id" = t."subscriptionId"
        WHERE t."expiredAt" IS NULL
          AND t."convertedAt" IS NULL
          AND t."endsAt" > ${now}
          AND t."endsAt" <= ${threshold}
          AND (t."subscriptionId" IS NULL OR s."status" = 'TRIALING')
        FOR UPDATE OF t SKIP LOCKED
      `;
    });

    for (const trial of expiringSoon) {
      await this.notificationsService.notifyOrganizationAdmins({
        organizationId: trial.organizationId,
        type: 'VENDOR_TRIAL_EXPIRING_SOON',
        title: 'Your vendor trial expires within 24 hours',
        body: 'Your 7-day vendor trial ends within 24 hours. Choose a plan to avoid interruption.',
        actionUrl: '/portal/vendor/subscription',
        metadata: {
          trialId: trial.id,
          endsAt: new Date(trial.endsAt).toISOString(),
        },
        idempotencyPrefix: `vendor_trial_expiring:${trial.id}`,
      });
    }

    return { remindedCount: expiringSoon.length };
  }
}
