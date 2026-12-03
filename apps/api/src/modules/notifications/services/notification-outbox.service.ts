import { notificationProcessMode } from '../notification-process-mode';
import { randomUUID } from 'node:crypto';
import { lockAppointmentSchedule } from '../../appointments/services/appointment-reminder-lock';
import { Injectable, Logger, OnModuleInit, OnModuleDestroy } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { EmailService } from '../../email/email.service';
import { APPOINTMENT_EMAIL_QUEUE_NAME, EmailEvent } from '../../email/constants/email.constants';
import { WhatsAppService } from '../../whatsapp/whatsapp.service';
import { WhatsAppEvent } from '../../whatsapp/constants/whatsapp.constants';
import { APPOINTMENT_WHATSAPP_QUEUE_NAME } from '../../whatsapp/constants/whatsapp.constants';
import {
  AppointmentStatus,
  ReminderStatus,
  NotificationEventType,
  OutboxStatus,
  Prisma,
  NotificationChannel,
  NotificationCategory,
  DeliveryStatus,
  EmailNotificationStatus,
  WhatsAppNotificationStatus,
  UserRole,
} from '@prisma/client';
import * as os from 'os';

export interface OutboxClaimedItem {
  id: string;
  eventType: NotificationEventType;
  aggregateType: string;
  aggregateId: string;
  payload: any;
  retryCount: number;
  claimId: string;
}

@Injectable()
export class NotificationOutboxService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(NotificationOutboxService.name);
  private readonly workerId = `${os.hostname()}-${process.pid}-${Math.random().toString(36).substring(2, 7)}`;
  private pollIntervalHandle: NodeJS.Timeout | null = null;
  private staleRecoveryIntervalHandle: NodeJS.Timeout | null = null;
  private isProcessing = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly emailService: EmailService,
    private readonly whatsAppService: WhatsAppService,
  ) {}

  onModuleInit() {
    if (!['appointment-worker', 'combined'].includes(notificationProcessMode())) return;
    // Start automated background polling (every 10 seconds in development / production)
    this.pollIntervalHandle = setInterval(() => {
      this.processPendingOutbox(50).catch((err) =>
        this.logger.error(`Error in outbox poll tick: ${err.message}`, err.stack),
      );
    }, 10000);

    // Watchdog: recover stale PROCESSING rows every 60 seconds
    this.staleRecoveryIntervalHandle = setInterval(() => {
      this.recoverStaleProcessing().catch((err) =>
        this.logger.error(`Error in stale outbox recovery: ${err.message}`, err.stack),
      );
    }, 60000);
  }

  onModuleDestroy() {
    if (this.pollIntervalHandle) clearInterval(this.pollIntervalHandle);
    if (this.staleRecoveryIntervalHandle) clearInterval(this.staleRecoveryIntervalHandle);
  }

  /**
   * PostgreSQL SELECT ... FOR UPDATE SKIP LOCKED batch claiming.
   * Claims up to `batchSize` PENDING records with an ultra-short transaction.
   */
  async claimBatch(batchSize: number = 50): Promise<OutboxClaimedItem[]> {
    const claimId = this.workerId + '_' + randomUUID();
    return this.prisma.$transaction(async (tx) => {
      const claimable = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT id FROM "NotificationOutbox"
        WHERE status = 'PENDING'::"OutboxStatus"
          AND "scheduledFor" <= (NOW() AT TIME ZONE 'UTC')
        ORDER BY "scheduledFor" ASC
        LIMIT ${batchSize}
        FOR UPDATE SKIP LOCKED
      `;

      if (!claimable || claimable.length === 0) {
        return [];
      }

      const ids = claimable.map((c) => c.id);

      await tx.$executeRaw`
        UPDATE "NotificationOutbox"
        SET status = 'PROCESSING'::"OutboxStatus",
            "lockedBy" = ${claimId},
            "lockedAt" = (NOW() AT TIME ZONE 'UTC')
        WHERE id = ANY(${ids}::text[])
      `;

      const rows = await tx.notificationOutbox.findMany({
        where: { id: { in: ids } },
      });

      return rows.map((r) => ({
        id: r.id,
        eventType: r.eventType,
        aggregateType: r.aggregateType,
        aggregateId: r.aggregateId,
        payload: r.payload,
        retryCount: r.retryCount,
        claimId,
      }));
    });
  }

  /**
   * Processes all currently claimable outbox records.
   */
  async processPendingOutbox(batchSize: number = 50): Promise<number> {
    if (this.isProcessing) return 0;
    this.isProcessing = true;

    try {
      const batch = await this.claimBatch(batchSize);
      if (batch.length === 0) return 0;

      for (const item of batch) {
        await this.processSingleOutboxItem(item);
      }

      return batch.length;
    } finally {
      this.isProcessing = false;
    }
  }

  /**
   * Processes a single claimed outbox item.
   */
  private async processSingleOutboxItem(item: OutboxClaimedItem): Promise<void> {
    try {
      const payload = item.payload || {};
      const appointmentId = payload.appointmentId || item.aggregateId;

      const deliver = async () => {
        const recipients = await this.resolveRecipients(
          item.eventType,
          payload,
          appointmentId,
        );
        for (const recipient of recipients) {
          await this.dispatchToRecipient(item, recipient, payload);
        }
      };

      const active = await this.prisma.$executeRaw`
        UPDATE "NotificationOutbox"
        SET "lockedAt" = (NOW() AT TIME ZONE 'UTC')
        WHERE id = ${item.id}
          AND status = 'PROCESSING'::"OutboxStatus"
          AND "lockedBy" = ${item.claimId}
      `;
      if (!Number(active)) return;

      const skipped =
        this.isReminder(item) && !(await this.isCurrentReminderUnderScheduleLock(item, appointmentId));
      if (!skipped) await deliver();

      // 3. Mark outbox row as PROCESSED
      await this.prisma.$executeRaw`
        UPDATE "NotificationOutbox"
        SET status = 'PROCESSED'::"OutboxStatus",
            "processedAt" = (NOW() AT TIME ZONE 'UTC'),
            "errorMessage" = ${skipped ? 'Appointment reminder is no longer current' : null},
            "lockedBy" = NULL,
            "lockedAt" = NULL
        WHERE id = ${item.id}
          AND status = 'PROCESSING'::"OutboxStatus"
          AND "lockedBy" = ${item.claimId}
      `;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.error(
        `Failed processing outbox record ${item.id} (${item.eventType}): ${message}`,
      );

      const nextRetry = item.retryCount + 1;
      const willFail = nextRetry >= 3 || message === 'PROVIDER_OUTCOME_UNKNOWN';

      await this.prisma.$executeRaw`
        UPDATE "NotificationOutbox"
        SET status = CASE
              WHEN ${willFail} THEN 'FAILED'::"OutboxStatus"
              ELSE 'PENDING'::"OutboxStatus"
            END,
            "retryCount" = ${nextRetry},
            "errorMessage" = ${message},
            "lockedBy" = NULL,
            "lockedAt" = NULL,
            "scheduledFor" = CASE
              WHEN ${willFail} THEN "scheduledFor"
              ELSE (NOW() AT TIME ZONE 'UTC') + (${nextRetry} * INTERVAL '5 seconds')
            END
        WHERE id = ${item.id}
          AND status = 'PROCESSING'::"OutboxStatus"
          AND "lockedBy" = ${item.claimId}
      `;
    }
  }

  private isReminder(item: OutboxClaimedItem): boolean {
    return (
      item.eventType === NotificationEventType.APPOINTMENT_REMINDER_24H ||
      item.eventType === NotificationEventType.APPOINTMENT_REMINDER_1H
    );
  }

  /** Serialize the final reminder freshness check with appointment mutations. */
  private async isCurrentReminderUnderScheduleLock(
    item: OutboxClaimedItem,
    appointmentId: string,
  ): Promise<boolean> {
    return this.prisma.$transaction(async (tx) => {
      await lockAppointmentSchedule(tx, appointmentId);
      return this.isCurrentReminder(item, tx);
    });
  }

  private async isCurrentReminder(
    item: OutboxClaimedItem,
    tx: Prisma.TransactionClient = this.prisma,
  ): Promise<boolean> {
    const { reminderId, recipientUserId } = (item.payload ?? {}) as Record<
      string,
      unknown
    >;
    if (typeof reminderId !== 'string' || typeof recipientUserId !== 'string')
      return false;
    const reminder = await tx.appointmentReminder.findUnique({
      where: {
        id: reminderId,
        appointmentId: item.aggregateId,
        recipientUserId,
      },
      include: {
        appointment: {
          select: {
            status: true,
            scheduleVersion: true,
            startTime: true,
            deletedAt: true,
          },
        },
      },
    });
    const now = Date.now();
    return Boolean(
      reminder &&
      reminder.status === ReminderStatus.SENT &&
      reminder.scheduleVersion === reminder.appointment.scheduleVersion &&
      !reminder.appointment.deletedAt &&
      reminder.appointment.status === AppointmentStatus.CONFIRMED &&
      reminder.appointment.startTime.getTime() > now &&
      reminder.scheduledFor.getTime() + 15 * 60000 >= now,
    );
  }

  private async resolveRecipients(
    eventType: NotificationEventType,
    payload: any,
    appointmentId: string,
  ): Promise<Array<{ userId: string; email?: string; phone?: string; countryCode?: string; name: string; isBusiness: boolean }>> {
    const recipientMap = new Map<string, { userId: string; email?: string; phone?: string; countryCode?: string; name: string; isBusiness: boolean }>();

    // 0. Targeted recipient resolution (e.g. individual AppointmentReminder rows)
    if (
      (eventType === NotificationEventType.APPOINTMENT_REMINDER_24H ||
        eventType === NotificationEventType.APPOINTMENT_REMINDER_1H) &&
      payload.recipientUserId
    ) {
      const targetUser = await this.prisma.user.findUnique({
        where: { id: payload.recipientUserId },
        select: { id: true, email: true, phone: true, countryCode: true, firstName: true, lastName: true },
      });
      if (targetUser) {
        const isBusiness = payload.recipientType && payload.recipientType !== 'CUSTOMER';
        recipientMap.set(targetUser.id, {
          userId: targetUser.id,
          email: targetUser.email,
          phone: targetUser.phone || undefined,
          countryCode: targetUser.countryCode || undefined,
          name: `${targetUser.firstName || ''} ${targetUser.lastName || ''}`.trim() || (isBusiness ? 'Team Member' : 'Customer'),
          isBusiness: Boolean(isBusiness),
        });
      }
      return Array.from(recipientMap.values());
    }

    // 1. Customer resolution
    if (payload.customerId) {
      const customer = await this.prisma.user.findUnique({
        where: { id: payload.customerId },
        select: { id: true, email: true, phone: true, countryCode: true, firstName: true, lastName: true },
      });
      if (customer) {
        recipientMap.set(customer.id, {
          userId: customer.id,
          email: customer.email,
          phone: customer.phone || undefined,
          countryCode: customer.countryCode || undefined,
          name: `${customer.firstName || ''} ${customer.lastName || ''}`.trim() || 'Customer',
          isBusiness: false,
        });
      }
    }

    // 2. Assigned Staff resolution
    if (payload.staffUserId) {
      const staffUser = await this.prisma.user.findUnique({
        where: { id: payload.staffUserId },
        select: { id: true, email: true, phone: true, countryCode: true, firstName: true, lastName: true },
      });
      if (staffUser && !recipientMap.has(staffUser.id)) {
        recipientMap.set(staffUser.id, {
          userId: staffUser.id,
          email: staffUser.email,
          phone: staffUser.phone || undefined,
          countryCode: staffUser.countryCode || undefined,
          name: `${staffUser.firstName || ''} ${staffUser.lastName || ''}`.trim() || 'Team Member',
          isBusiness: true,
        });
      }
    }

    // 3. Organization Managers/Staff (for appointment booking requests or updates)
    if (
      (eventType === NotificationEventType.APPOINTMENT_REQUESTED ||
        eventType === NotificationEventType.APPOINTMENT_CANCELLED) &&
      payload.organizationId
    ) {
      const orgStaff = await this.prisma.orgStaff.findMany({
        where: {
          organizationId: payload.organizationId,
          role: { in: [UserRole.ADMIN, UserRole.ORG_STAFF] },
          deletedAt: null,
        },
        include: {
          user: {
            select: { id: true, email: true, phone: true, countryCode: true, firstName: true, lastName: true },
          },
        },
      });

      for (const s of orgStaff) {
        if (s.user && !recipientMap.has(s.user.id)) {
          recipientMap.set(s.user.id, {
            userId: s.user.id,
            email: s.user.email,
            phone: s.user.phone || undefined,
            countryCode: s.user.countryCode || undefined,
            name: `${s.user.firstName || ''} ${s.user.lastName || ''}`.trim() || 'Manager',
            isBusiness: true,
          });
        }
      }
    }

    return Array.from(recipientMap.values());
  }

  /**
   * Dispatches notifications to a recipient across In-App and Email channels.
   */
  private async dispatchToRecipient(
    outboxItem: OutboxClaimedItem,
    recipient: { userId: string; email?: string; phone?: string; countryCode?: string; name: string; isBusiness: boolean },
    payload: any,
  ): Promise<void> {
    const { title, body, actionUrl, emailEvent } = this.formatEventContent(
      outboxItem.eventType,
      payload,
      recipient,
    );

    const reminder = this.isReminder(outboxItem);
    const reminderId = reminder
      ? (payload as Record<string, unknown>).reminderId
      : undefined;
    const idempotencyKey =
      typeof reminderId === 'string'
        ? `notif_reminder_${reminderId}_${recipient.userId}`
        : `notif_${outboxItem.id}_${recipient.userId}`;

    // 1. In-App Notification Creation
    let notification = await this.prisma.notification.findUnique({
      where: { idempotencyKey },
    });

    if (!notification && typeof reminderId === 'string') {
      // Prefer evidence of an earlier or in-flight send among legacy duplicates.
      const legacy = {
        recipientId: recipient.userId,
        type: outboxItem.eventType,
        metadata: { path: ['reminderId'], equals: reminderId },
      };
      notification =
        (await this.prisma.notification.findFirst({
          where: {
            ...legacy,
            deliveries: {
              some: {
                channel: NotificationChannel.EMAIL,
                status: {
                  in: [
                    DeliveryStatus.SENT,
                    DeliveryStatus.DELIVERED,
                    DeliveryStatus.QUEUED,
                  ],
                },
              },
            },
          },
        })) ??
        (await this.prisma.notification.findFirst({
          where: legacy,
          orderBy: { createdAt: 'asc' },
        }));
    }

    if (!notification) {
      try {
        notification = await this.prisma.notification.create({
        data: {
          recipientId: recipient.userId,
          organizationId: recipient.isBusiness ? payload.organizationId : null,
          type: outboxItem.eventType,
          title,
          body,
          actionUrl,
          idempotencyKey,
          metadata: payload,
          deliveries: {
            create: {
              channel: NotificationChannel.IN_APP,
              status: DeliveryStatus.DELIVERED,
              recipientAddress: recipient.userId,
              sentAt: new Date(),
              deliveredAt: new Date(),
            },
          },
        },
        });
      } catch (error) {
        notification = await this.prisma.notification.findUnique({
          where: { idempotencyKey },
        });
        if (!notification) throw error;
      }
    }

    // Appointment reminders have one authoritative DB record per channel. The
    // queue is only a transport; the deterministic delivery row permits safe
    // re-enqueue after a PostgreSQL/Redis acknowledgement gap.
    if (reminder && recipient.phone) {
      const event = recipient.isBusiness
        ? WhatsAppEvent.SERVICE_PROVIDER_APPOINTMENT_REMINDER
        : WhatsAppEvent.APPOINTMENT_REMINDER;
      const canSend = await this.whatsAppService.canSendToUser(recipient.userId);
      let delivery = await this.prisma.notificationDelivery.findUnique({
        where: { notificationId_channel: { notificationId: notification.id, channel: NotificationChannel.WHATSAPP } },
      });
      if (!delivery) {
        delivery = await this.prisma.notificationDelivery.create({
          data: {
            notificationId: notification.id,
            channel: NotificationChannel.WHATSAPP,
            status: canSend ? DeliveryStatus.PENDING : DeliveryStatus.SKIPPED,
            recipientAddress: recipient.phone,
            failureReason: canSend ? undefined : 'USER_OPTED_OUT',
          },
        });
      }
      const terminalWhatsAppStates = new Set<DeliveryStatus>([DeliveryStatus.SENT, DeliveryStatus.DELIVERED, DeliveryStatus.IN_FLIGHT, DeliveryStatus.UNCERTAIN, DeliveryStatus.SKIPPED, DeliveryStatus.FAILED]);
      if (canSend && !terminalWhatsAppStates.has(delivery.status)) {
        if (!(await this.isCurrentReminder(outboxItem))) {
          await this.prisma.notificationDelivery.updateMany({
            where: { id: delivery.id, status: { in: [DeliveryStatus.PENDING, DeliveryStatus.QUEUED] } },
            data: { status: DeliveryStatus.SKIPPED, failureReason: 'APPOINTMENT_REMINDER_STALE' },
          });
        } else {
          const scheduleVersion = Number(payload.scheduleVersion);
          const deliveryId = `appointment_whatsapp_${delivery.id}`;
          const phone = recipient.phone.startsWith('+')
            ? recipient.phone
            : recipient.phone.startsWith('0') && recipient.countryCode
              ? `+${recipient.countryCode.replace(/^\+/, '')}${recipient.phone.slice(1)}`
              : recipient.countryCode
                ? `+${recipient.countryCode.replace(/^\+/, '')}${recipient.phone}`
                : recipient.phone;
          await this.prisma.notificationDelivery.updateMany({
            where: { id: delivery.id, status: { in: [DeliveryStatus.PENDING, DeliveryStatus.QUEUED] } },
            data: { status: DeliveryStatus.QUEUED, queueName: APPOINTMENT_WHATSAPP_QUEUE_NAME, bullJobId: deliveryId },
          });
          const waResult = await this.whatsAppService.sendNotificationAsync({
            event,
            recipient: phone,
            userId: recipient.userId,
            relatedEntityId: payload.appointmentId,
            idempotencyKey: deliveryId,
            notificationDeliveryId: delivery.id,
            appointmentReminder: { appointmentId: payload.appointmentId, scheduleVersion },
            variables: {
              customer_name: recipient.name,
              provider_name: recipient.name,
              service_name: payload.serviceName || 'Appointment',
              appointment_time: payload.startTime || '',
            },
            metadata: { ...payload, reminderId, scheduleVersion },
          });
          if (!waResult.success) {
            await this.prisma.notificationDelivery.updateMany({
              where: { id: delivery.id, status: DeliveryStatus.QUEUED },
              data: { status: DeliveryStatus.PENDING, queueName: null, bullJobId: null, failureReason: waResult.error || waResult.skippedReason || 'APPOINTMENT_QUEUE_UNAVAILABLE' },
            });
            if (waResult.skippedReason !== 'USER_OPTED_OUT') throw new Error(waResult.error || 'Appointment WhatsApp queue unavailable');
          }
        }
      }
    }

    // 2. Email delivery is handed to the dedicated appointment queue. The
    // database delivery row is the durable source of truth; no provider I/O
    // occurs while an appointment/outbox transaction is open.
    if (recipient.email) {
      const canSendEmail = await this.canSendEmailToUser(
        recipient.userId,
        outboxItem.eventType,
      );

      const existingDelivery = await this.prisma.notificationDelivery.findUnique({
        where: {
          notificationId_channel: {
            notificationId: notification.id,
            channel: NotificationChannel.EMAIL,
          },
        },
      });

      let delivery = existingDelivery;
      if (!delivery) {
        delivery = await this.prisma.notificationDelivery.create({
          data: {
            notificationId: notification.id,
            channel: NotificationChannel.EMAIL,
            status: canSendEmail ? DeliveryStatus.PENDING : DeliveryStatus.SKIPPED,
            recipientAddress: recipient.email,
            failureReason: canSendEmail ? undefined : 'USER_OPTED_OUT',
          },
        });
      }
      const terminalEmailStates = new Set<DeliveryStatus>([DeliveryStatus.SENT, DeliveryStatus.DELIVERED, DeliveryStatus.IN_FLIGHT, DeliveryStatus.UNCERTAIN, DeliveryStatus.SKIPPED]);
      if (!canSendEmail || terminalEmailStates.has(delivery.status)) return;
      if (delivery.status === DeliveryStatus.FAILED) return;
      if (reminder && !(await this.isCurrentReminder(outboxItem))) {
        await this.prisma.notificationDelivery.updateMany({
          where: { id: delivery.id, status: { in: [DeliveryStatus.PENDING, DeliveryStatus.QUEUED] } },
          data: { status: DeliveryStatus.SKIPPED, failureReason: 'APPOINTMENT_REMINDER_STALE' },
        });
        return;
      }

      const jobId = `appointment_email_${delivery.id}`;
      await this.prisma.notificationDelivery.updateMany({
        where: { id: delivery.id, status: { in: [DeliveryStatus.PENDING, DeliveryStatus.QUEUED] } },
        data: { status: DeliveryStatus.QUEUED, queueName: APPOINTMENT_EMAIL_QUEUE_NAME, bullJobId: jobId },
      });
      const tz = payload.timezone || 'Australia/Sydney';
      const formatTime = (iso?: string) => iso ? `${new Date(iso).toLocaleString('en-AU', { timeZone: tz, weekday: 'short', month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit', hour12: true })} (${tz})` : '';
      const emailResult = await this.emailService.sendEmailAsync({
        event: emailEvent,
        recipient: recipient.email,
        userId: recipient.userId,
        relatedEntityId: payload.appointmentId,
        variables: {
          customer_name: recipient.name,
          provider_name: recipient.name,
          service_name: payload.serviceName || 'Appointment',
          appointment_time: formatTime(payload.startTime || payload.newStartTime),
          old_time: formatTime(payload.oldStartTime),
          new_time: formatTime(payload.newStartTime || payload.startTime),
          reason: payload.cancellationReason || payload.rejectionReason || '',
        },
        idempotencyKey: jobId,
        notificationDeliveryId: delivery.id,
        ...(reminder && typeof reminderId === 'string' ? {
          appointmentReminder: {
            id: reminderId,
            scheduleVersion: Number(payload.scheduleVersion),
          },
        } : {}),
        metadata: payload,
      });
      if (!emailResult.success) {
        await this.prisma.notificationDelivery.updateMany({
          where: { id: delivery.id, status: DeliveryStatus.QUEUED },
          data: { status: DeliveryStatus.PENDING, queueName: null, bullJobId: null, failureReason: emailResult.error || 'APPOINTMENT_QUEUE_UNAVAILABLE' },
        });
        throw new Error(emailResult.error || 'Appointment email queue unavailable');
      }
    }
  }

  /**
   * Formats in-app title, body, actionUrl, and corresponding EmailEvent based on event type.
   */
  private formatEventContent(
    eventType: NotificationEventType,
    payload: any,
    recipient: { isBusiness: boolean },
  ): { title: string; body: string; actionUrl: string; emailEvent: EmailEvent } {
    const service = payload.serviceName || 'Appointment';
    const apptId = payload.appointmentId;
    const baseActionUrl = recipient.isBusiness
      ? `/portal/business/appointments/${apptId}`
      : `/my-appointments/${apptId}`;

    switch (eventType) {
      case NotificationEventType.APPOINTMENT_REQUESTED:
        return {
          title: recipient.isBusiness ? 'New Appointment Request' : 'Appointment Request Submitted',
          body: recipient.isBusiness
            ? `New request for ${service} awaiting review.`
            : `Your request for ${service} has been submitted and is awaiting approval.`,
          actionUrl: baseActionUrl,
          emailEvent: recipient.isBusiness
            ? EmailEvent.SERVICE_PROVIDER_NEW_APPOINTMENT
            : EmailEvent.APPOINTMENT_REQUEST_RECEIVED,
        };
      case NotificationEventType.APPOINTMENT_CONFIRMED:
        return {
          title: 'Appointment Confirmed',
          body: `Your appointment for ${service} is confirmed.`,
          actionUrl: baseActionUrl,
          emailEvent: recipient.isBusiness
            ? EmailEvent.SERVICE_PROVIDER_APPOINTMENT_CONFIRMED
            : EmailEvent.APPOINTMENT_CONFIRMED,
        };
      case NotificationEventType.APPOINTMENT_REJECTED:
        return {
          title: 'Appointment Request Declined',
          body: `Your appointment request for ${service} could not be approved.`,
          actionUrl: baseActionUrl,
          emailEvent: EmailEvent.APPOINTMENT_REJECTED,
        };
      case NotificationEventType.APPOINTMENT_CANCELLED:
        return {
          title: 'Appointment Cancelled',
          body: `The appointment for ${service} has been cancelled.`,
          actionUrl: baseActionUrl,
          emailEvent: recipient.isBusiness
            ? EmailEvent.SERVICE_PROVIDER_APPOINTMENT_CANCELLED
            : EmailEvent.APPOINTMENT_CANCELLED,
        };
      case NotificationEventType.APPOINTMENT_RESCHEDULED:
        return {
          title: 'Appointment Rescheduled',
          body: `The appointment for ${service} has been rescheduled to a new time.`,
          actionUrl: baseActionUrl,
          emailEvent: EmailEvent.APPOINTMENT_RESCHEDULED,
        };
      case NotificationEventType.APPOINTMENT_REMINDER_24H:
        return {
          title: 'Upcoming Appointment Reminder (24 Hours)',
          body: `Reminder: You have an appointment for ${service} tomorrow.`,
          actionUrl: baseActionUrl,
          emailEvent: recipient.isBusiness
            ? EmailEvent.SERVICE_PROVIDER_APPOINTMENT_REMINDER
            : EmailEvent.APPOINTMENT_REMINDER_24H,
        };
      case NotificationEventType.APPOINTMENT_REMINDER_1H:
        return {
          title: 'Upcoming Appointment Reminder (1 Hour)',
          body: `Reminder: Your appointment for ${service} begins in 1 hour.`,
          actionUrl: baseActionUrl,
          emailEvent: recipient.isBusiness
            ? EmailEvent.SERVICE_PROVIDER_APPOINTMENT_REMINDER
            : EmailEvent.APPOINTMENT_REMINDER_1H,
        };
      default:
        return {
          title: 'Appointment Update',
          body: `Update regarding your appointment for ${service}.`,
          actionUrl: baseActionUrl,
          emailEvent: EmailEvent.APPOINTMENT_CONFIRMED,
        };
    }
  }

  /**
   * Evaluates user notification preferences:
   * Defaults to true if no preference record exists.
   * Can opt out of APPOINTMENT_REMINDERS or APPOINTMENT_TRANSACTIONAL.
   */
  async canSendEmailToUser(userId: string, eventType: NotificationEventType): Promise<boolean> {
    const category =
      eventType === NotificationEventType.APPOINTMENT_REMINDER_24H ||
      eventType === NotificationEventType.APPOINTMENT_REMINDER_1H
        ? NotificationCategory.APPOINTMENT_REMINDERS
        : NotificationCategory.APPOINTMENT_TRANSACTIONAL;

    const pref = await this.prisma.notificationPreference.findUnique({
      where: {
        userId_category_channel: {
          userId,
          category,
          channel: NotificationChannel.EMAIL,
        },
      },
    });

    if (pref) {
      return pref.enabled;
    }

    // Default to true
    return true;
  }

  /**
   * Watchdog: Recovers rows stuck in PROCESSING for > 5 minutes (worker crashed mid-flight).
   */
  async recoverStaleProcessing(): Promise<number> {
    const staleDeliveries = await this.prisma.$queryRaw<Array<{
      id: string;
      channel: NotificationChannel;
      bullJobId: string | null;
    }>>`
      SELECT id, channel, "bullJobId"
      FROM "NotificationDelivery"
      WHERE status = 'IN_FLIGHT'::"DeliveryStatus"
        AND "handedOffAt" < (NOW() AT TIME ZONE 'UTC') - INTERVAL '5 minutes'
    `;
    if (staleDeliveries.length) {
      await this.prisma.$transaction(async (tx) => {
        const emailKeys = staleDeliveries.filter((d) => d.channel === NotificationChannel.EMAIL).map((d) => d.bullJobId).filter((v): v is string => Boolean(v));
        const whatsappKeys = staleDeliveries.filter((d) => d.channel === NotificationChannel.WHATSAPP).map((d) => d.bullJobId).filter((v): v is string => Boolean(v));
        const acceptedEmails = emailKeys.length
          ? await tx.emailNotificationLog.findMany({ where: { idempotencyKey: { in: emailKeys }, status: EmailNotificationStatus.SENT }, select: { idempotencyKey: true } })
          : [];
        const acceptedWhatsApp = whatsappKeys.length
          ? await tx.whatsAppNotificationLog.findMany({ where: { idempotencyKey: { in: whatsappKeys }, status: { in: [WhatsAppNotificationStatus.SENT, WhatsAppNotificationStatus.DELIVERED] } }, select: { idempotencyKey: true, providerMessageId: true } })
          : [];
        const acceptedEmailSet = new Set(acceptedEmails.map((row) => row.idempotencyKey).filter((v): v is string => Boolean(v)));
        const acceptedWhatsAppMap = new Map(acceptedWhatsApp.filter((row) => row.idempotencyKey).map((row) => [row.idempotencyKey!, row.providerMessageId]));
        const acceptedDeliveryIds = staleDeliveries.filter((delivery) => delivery.bullJobId && (
          delivery.channel === NotificationChannel.EMAIL
            ? acceptedEmailSet.has(delivery.bullJobId)
            : acceptedWhatsAppMap.has(delivery.bullJobId)
        ));
        const uncertainDeliveryIds = staleDeliveries.filter((delivery) => !acceptedDeliveryIds.some((accepted) => accepted.id === delivery.id)).map(({ id }) => id);
        if (acceptedDeliveryIds.length) {
          for (const delivery of acceptedDeliveryIds) {
            await tx.notificationDelivery.updateMany({
              where: { id: delivery.id, status: DeliveryStatus.IN_FLIGHT },
              data: { status: DeliveryStatus.SENT, sentAt: new Date(), claimToken: null, ...(delivery.channel === NotificationChannel.WHATSAPP ? { providerMessageId: acceptedWhatsAppMap.get(delivery.bullJobId!) } : {}) },
            });
          }
        }
        if (uncertainDeliveryIds.length) {
        await tx.notificationDelivery.updateMany({
          where: { id: { in: uncertainDeliveryIds }, status: DeliveryStatus.IN_FLIGHT },
          data: { status: DeliveryStatus.UNCERTAIN, failureReason: 'WORKER_LOST_AFTER_DELIVERY_CLAIM', claimToken: null },
        });
        const uncertainKeys = staleDeliveries.filter((delivery) => uncertainDeliveryIds.includes(delivery.id)).map((delivery) => delivery.bullJobId).filter((v): v is string => Boolean(v));
        if (uncertainKeys.length) {
          await tx.emailNotificationLog.updateMany({ where: { idempotencyKey: { in: uncertainKeys } }, data: { status: EmailNotificationStatus.UNCERTAIN, failureReason: 'WORKER_LOST_AFTER_DELIVERY_CLAIM' } });
          await tx.whatsAppNotificationLog.updateMany({ where: { idempotencyKey: { in: uncertainKeys } }, data: { status: WhatsAppNotificationStatus.UNCERTAIN, failureReason: 'WORKER_LOST_AFTER_DELIVERY_CLAIM' } });
        }
        }
      });
    }
    const result = await this.prisma.$executeRaw`
      UPDATE "NotificationOutbox"
      SET status = CASE WHEN "retryCount" >= 2 THEN 'FAILED'::"OutboxStatus" ELSE 'PENDING'::"OutboxStatus" END,
          "retryCount" = "retryCount" + 1,
          "lockedBy" = NULL,
          "lockedAt" = NULL
      WHERE status = 'PROCESSING'::"OutboxStatus"
        AND "lockedAt" < (NOW() AT TIME ZONE 'UTC') - INTERVAL '5 minutes'
    `;
    return Number(result) + staleDeliveries.length;
  }

  /**
   * Safe Data Retention Cleanup:
   * Only deletes PROCESSED outbox records older than retentionDays (default: 30 days).
   * NEVER deletes PENDING, PROCESSING, or FAILED records.
   */
  async safeCleanupOutbox(retentionDays: number = 30): Promise<number> {
    const result = await this.prisma.$executeRaw`
      DELETE FROM "NotificationOutbox"
      WHERE status = 'PROCESSED'::"OutboxStatus"
        AND "processedAt" < (NOW() AT TIME ZONE 'UTC') - (${retentionDays} || ' days')::INTERVAL
    `;
    return Number(result);
  }
}
