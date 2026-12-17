import { Injectable, Logger, Optional } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { PrismaService } from '../prisma/prisma.service';
import {
  APPOINTMENT_EMAIL_EVENTS,
  APPOINTMENT_EMAIL_QUEUE_NAME,
  EMAIL_JOB_NAME,
  EMAIL_QUEUE_NAME,
  EmailEvent,
  INTERNAL_OPERATIONAL_EMAIL_EVENTS,
  SECURITY_EMAIL_EVENTS,
} from './constants/email.constants';
import {
  EmailJobData,
  SendEmailOptions,
  SendEmailResult,
} from './interfaces/email.interface';
import { EmailLogService } from './services/email-log.service';
import { EmailTemplateService } from './services/email-template.service';
import { NodemailerProvider } from './providers/nodemailer.provider';
import { AppointmentStatus, DeliveryStatus, EmailNotificationStatus, Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { lockAppointmentSchedule } from '../appointments/services/appointment-reminder-lock';

@Injectable()
export class EmailService {
  private readonly logger = new Logger(EmailService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly templateService: EmailTemplateService,
    private readonly logService: EmailLogService,
    private readonly mailerProvider: NodemailerProvider,
    @Optional()
    @InjectQueue(EMAIL_QUEUE_NAME)
    private readonly emailQueue?: Queue<EmailJobData>,
    @Optional()
    @InjectQueue(APPOINTMENT_EMAIL_QUEUE_NAME)
    private readonly appointmentEmailQueue?: Queue<EmailJobData>,
  ) {}

  private async isAppointmentEventCurrent(
    options: SendEmailOptions,
    db: Prisma.TransactionClient | PrismaService,
  ): Promise<boolean> {
    if (!options.relatedEntityId) return false;
    const appointment = await db.appointment.findUnique({
      where: { id: options.relatedEntityId },
      include: {
        customer: { select: { id: true, email: true } },
        staff: { include: { user: { select: { id: true, email: true } } } },
      },
    });
    const providerEvent = options.event.startsWith('SERVICE_PROVIDER_');
    let expectedUser = providerEvent ? appointment?.staff?.user : appointment?.customer;
    const managerEvents = [
      EmailEvent.SERVICE_PROVIDER_NEW_APPOINTMENT,
      EmailEvent.SERVICE_PROVIDER_APPOINTMENT_REMINDER,
    ];
    if (
      providerEvent && appointment && options.userId &&
      expectedUser?.id !== options.userId && managerEvents.includes(options.event)
    ) {
      const managerMembership = await db.orgStaff.findFirst({
        where: {
          organizationId: appointment.organizationId,
          userId: options.userId,
          deletedAt: null,
          role: { in: ['ADMIN', 'ORG_STAFF'] },
        },
        include: { user: { select: { id: true, email: true } } },
      });
      expectedUser = managerMembership?.user ?? undefined;
    }
    const allowedStatuses: AppointmentStatus[] =
      options.event === EmailEvent.APPOINTMENT_REQUEST_RECEIVED ||
      options.event === EmailEvent.SERVICE_PROVIDER_NEW_APPOINTMENT
        ? [AppointmentStatus.PENDING_APPROVAL]
        : [EmailEvent.APPOINTMENT_CONFIRMED,
           EmailEvent.SERVICE_PROVIDER_APPOINTMENT_CONFIRMED,
           EmailEvent.APPOINTMENT_REMINDER,
           EmailEvent.APPOINTMENT_REMINDER_24H,
           EmailEvent.APPOINTMENT_REMINDER_1H,
           EmailEvent.SERVICE_PROVIDER_APPOINTMENT_REMINDER].includes(options.event)
          ? [AppointmentStatus.CONFIRMED]
          : options.event === EmailEvent.APPOINTMENT_REJECTED
            ? [AppointmentStatus.REJECTED]
            : [EmailEvent.APPOINTMENT_CANCELLED,
               EmailEvent.SERVICE_PROVIDER_APPOINTMENT_CANCELLED].includes(options.event)
              ? [AppointmentStatus.CANCELLED]
              : options.event === EmailEvent.APPOINTMENT_RESCHEDULED
                ? [AppointmentStatus.PENDING_APPROVAL, AppointmentStatus.CONFIRMED]
                : [];
    const expectedVersion =
      options.appointmentReminder?.scheduleVersion ?? options.metadata?.scheduleVersion;
    return Boolean(
      appointment && !appointment.deletedAt &&
      allowedStatuses.includes(appointment.status) && options.userId &&
      expectedUser?.id === options.userId && expectedUser.email &&
      expectedUser.email.toLowerCase() === options.recipient.toLowerCase() &&
      typeof expectedVersion === 'number' && Number.isSafeInteger(expectedVersion) && expectedVersion > 0 &&
      expectedVersion === appointment.scheduleVersion,
    );
  }

  /**
   * Checks whether the recipient user has consented to transactional email notifications.
   * Security OTP events (AUTH_REGISTER_OTP, AUTH_LOGIN_OTP, AUTH_PASSWORD_RESET_OTP)
   * bypass consent checks so users are never locked out of verification flows.
   */
  async canSendToUser(userId: string, event: EmailEvent): Promise<boolean> {
    if (
      SECURITY_EMAIL_EVENTS.has(event) ||
      INTERNAL_OPERATIONAL_EMAIL_EVENTS.has(event)
    ) {
      return true;
    }

    if (!userId) {
      return true;
    }

    try {
      const user = await this.prisma.user.findUnique({
        where: { id: userId },
        select: { emailNotifications: true },
      });

      if (!user) return true;
      return user.emailNotifications !== false;
    } catch (err: any) {
      this.logger.warn(
        `Failed to query user email preferences for ${userId}: ${err.message}. Defaulting to true.`,
      );
      return true;
    }
  }

  /**
   * Synchronous / direct dispatch of an email notification.
   */
  async sendEmail(options: SendEmailOptions): Promise<SendEmailResult> {
    const {
      event,
      recipient,
      variables,
      userId,
      relatedEntityId,
      idempotencyKey,
      metadata,
    } = options;

    // 1. Consent check
    if (userId) {
      const hasConsent = await this.canSendToUser(userId, event);
      if (!hasConsent) {
        this.logger.log(
          `User ${userId} has opted out of email notifications. Skipping event "${event}".`,
        );
        return {
          success: false,
          status: 'SKIPPED',
          skippedReason: 'USER_OPTED_OUT',
        };
      }
    }

    // 2. Idempotency check
    if (idempotencyKey) {
      const existing = await this.logService.findByIdempotencyKey(
        idempotencyKey,
      );
      if (
        existing &&
        (existing.status === EmailNotificationStatus.SENT ||
          existing.status === EmailNotificationStatus.QUEUED)
      ) {
        this.logger.log(
          `Idempotent duplicate detected for key "${idempotencyKey}". Skipping email delivery.`,
        );
        return {
          success: true,
          logId: existing.id,
          status: existing.status,
        };
      }
    }

    // 3. Render template
    let rendered;
    try {
      rendered = this.templateService.render(event, variables);
    } catch (err: any) {
      this.logger.error(`Template rendering failed for "${event}": ${err.message}`);
      return {
        success: false,
        status: EmailNotificationStatus.FAILED,
        error: err.message,
      };
    }

    // 4. Create initial log
    let log;
    try {
      log = await this.logService.createLog({
        eventType: event,
        recipient,
        subject: rendered.subject,
        userId,
        relatedEntityId,
        idempotencyKey,
        metadata,
        status: EmailNotificationStatus.PENDING,
      });
    } catch (err: any) {
      this.logger.warn(`Failed to create email log: ${err.message}`);
    }

    // 5. Dispatch via Nodemailer provider
    const result = await this.mailerProvider.sendMail({
      to: recipient,
      subject: rendered.subject,
      text: rendered.text,
      html: rendered.html,
    });

    if (result.success) {
      if (log) {
        await this.logService.updateSuccess(log.id, {
          messageId: result.messageId,
        });
      }
      return {
        success: true,
        logId: log?.id,
        status: EmailNotificationStatus.SENT,
        messageId: result.messageId,
      };
    } else {
      const errorMsg = result.error || 'Nodemailer dispatch failure';
      if (log) {
        await this.logService.updateFailure(log.id, errorMsg, false);
      }
      return {
        success: false,
        logId: log?.id,
        status: EmailNotificationStatus.FAILED,
        error: errorMsg,
        retryable: result.retryable,
      };
    }
  }

  /**
   * Asynchronous non-blocking dispatch using Redis Queue (BullMQ) with graceful fallback.
   * Operations like bookings, orders, and authentication will never be blocked by email dispatch.
   */
  async sendEmailAsync(options: SendEmailOptions): Promise<SendEmailResult> {
    const {
      event,
      recipient,
      userId,
      relatedEntityId,
      idempotencyKey,
      metadata,
      delayMs,
    } = options;

    // Fast-path consent check
    if (userId) {
      const hasConsent = await this.canSendToUser(userId, event);
      if (!hasConsent) {
        return {
          success: false,
          status: 'SKIPPED',
          skippedReason: 'USER_OPTED_OUT',
        };
      }
    }

    const appointmentEvent = APPOINTMENT_EMAIL_EVENTS.has(event);
    let existingLog: Awaited<ReturnType<EmailLogService['findByIdempotencyKey']>> = null;
    let durableDeliveryCanEnqueue = false;
    if (appointmentEvent && options.notificationDeliveryId) {
      const delivery = await this.prisma.notificationDelivery.findUnique({
        where: { id: options.notificationDeliveryId },
        select: { status: true },
      });
      durableDeliveryCanEnqueue = delivery?.status === DeliveryStatus.PENDING || delivery?.status === DeliveryStatus.QUEUED;
      if (!delivery) {
        return {
          success: false,
          status: EmailNotificationStatus.FAILED,
          skippedReason: 'APPOINTMENT_DELIVERY_NOT_FOUND',
        };
      }
      if (!durableDeliveryCanEnqueue) {
        const sent = delivery.status === DeliveryStatus.SENT || delivery.status === DeliveryStatus.DELIVERED;
        const status = delivery.status === DeliveryStatus.UNCERTAIN
          ? EmailNotificationStatus.UNCERTAIN
          : delivery.status === DeliveryStatus.SKIPPED
            ? EmailNotificationStatus.SKIPPED
            : sent
              ? EmailNotificationStatus.SENT
              : delivery.status === DeliveryStatus.IN_FLIGHT
                ? EmailNotificationStatus.QUEUED
                : EmailNotificationStatus.FAILED;
        return { success: sent || delivery.status === DeliveryStatus.IN_FLIGHT, status };
      }
    }
    // Upfront idempotency check
    if (idempotencyKey) {
      const existing = await this.logService.findByIdempotencyKey(
        idempotencyKey,
      );
      existingLog = existing;
      if (appointmentEvent && existing) {
        if (existing.status === EmailNotificationStatus.SENT) {
          return { success: true, logId: existing.id, status: existing.status };
        }
        if (existing.status === EmailNotificationStatus.UNCERTAIN) {
          return { success: false, logId: existing.id, status: existing.status, skippedReason: 'PROVIDER_OUTCOME_UNCERTAIN' };
        }
        if (existing.status === EmailNotificationStatus.PENDING) {
          return { success: Boolean(existing.claimToken), logId: existing.id, status: existing.status, skippedReason: existing.claimToken ? undefined : 'DELIVERY_RECONCILIATION_REQUIRED' };
        }
      }
      if (
        existing &&
        (existing.status === EmailNotificationStatus.SENT ||
          (existing.status === EmailNotificationStatus.QUEUED && !appointmentEvent))
      ) {
        return {
          success: true,
          logId: existing.id,
          status: existing.status,
        };
      }
    }

    // Initial log creation with QUEUED status
    let log = appointmentEvent && existingLog?.status === EmailNotificationStatus.QUEUED &&
      (!options.notificationDeliveryId || durableDeliveryCanEnqueue)
      ? existingLog
      : null;
    try {
      if (!log) {
        const template = this.templateService.getTemplate(event);
        const subject = template.subject(options.variables || {});
        log = await this.logService.createLog({
          eventType: event,
          recipient,
          subject,
          userId,
          relatedEntityId,
          idempotencyKey,
          metadata,
          status: EmailNotificationStatus.QUEUED,
        });
      } else if (log.status !== EmailNotificationStatus.QUEUED) {
        await this.prisma.emailNotificationLog.updateMany({
          where: { id: log.id, status: log.status },
          data: { status: EmailNotificationStatus.QUEUED, failureReason: null },
        });
      }
    } catch {
      // Non-blocking log creation fallback
    }

    // Appointment workers require a durable log claim before provider handoff.
    // Do not enqueue a job with an empty logId if persistence failed.
    if (appointmentEvent && !log) {
      return {
        success: false,
        status: EmailNotificationStatus.FAILED,
        error: 'Appointment email delivery log could not be created',
      };
    }

    const queue = appointmentEvent ? this.appointmentEmailQueue : this.emailQueue;

    // Enqueue in the event's owning BullMQ queue. Appointment events never
    // fall back to the general queue or to an in-memory/direct send.
    let queueError: string | undefined;
    if (queue) {
      try {
        await queue.add(
          EMAIL_JOB_NAME,
          {
            options,
            logId: log?.id || '',
            attempt: 1,
          },
          {
            jobId:
              idempotencyKey ||
              `email_${Buffer.from(`${event}:${recipient}:${relatedEntityId || ''}`).toString('base64url')}`,
            delay: delayMs || undefined,
          },
        );

        return {
          success: true,
          logId: log?.id,
          status: EmailNotificationStatus.QUEUED,
        };
      } catch (queueErr: unknown) {
        queueError = queueErr instanceof Error ? queueErr.message : 'BullMQ enqueue failed';
        this.logger.warn(`Email BullMQ queue failed (${queueError}).`);
      }
    } else {
      queueError = appointmentEvent
        ? 'Appointment email queue is unavailable'
        : 'Email BullMQ queue is unavailable';
    }

    if (appointmentEvent) {
      const failReason = `Appointment email was not queued: ${queueError}`;
      if (log) await this.logService.updateFailure(log.id, failReason, false);
      return {
        success: false,
        logId: log?.id,
        status: EmailNotificationStatus.FAILED,
        error: failReason,
      };
    }

    // Production must fail safely when Redis/BullMQ is unavailable — never use in-memory setTimeout fallback.
    if (process.env.NODE_ENV === 'production') {
      const failReason = `Durable email queue unavailable in production: ${queueError}`;
      this.logger.error(failReason);
      if (log) {
        await this.logService.updateFailure(log.id, failReason, false);
      }
      return {
        success: false,
        logId: log?.id,
        status: EmailNotificationStatus.FAILED,
        error: failReason,
      };
    }

    // Non-production (development/test) fallback when Redis is offline locally.
    const delay = delayMs || 0;
    setTimeout(() => {
      this.sendEmail(options).catch((err) =>
        this.logger.error(`Fallback async email dispatch error: ${err.message}`),
      );
    }, Math.min(delay, 2147483647));

    return {
      success: true,
      logId: log?.id,
      status: EmailNotificationStatus.QUEUED,
    };
  }

  /**
   * Process a job from BullMQ worker.
   */
  private async checkQueuedAppointmentReminder(
    options: SendEmailOptions,
    tx: Prisma.TransactionClient | PrismaService = this.prisma,
  ): Promise<string> {
    const { appointmentReminder, relatedEntityId, userId, recipient, event } =
      options;
    if (
      typeof appointmentReminder?.id !== 'string' ||
      !appointmentReminder.id ||
      !Number.isSafeInteger(appointmentReminder.scheduleVersion) ||
      appointmentReminder.scheduleVersion < 1 ||
      !relatedEntityId ||
      !userId
    ) {
      return 'UNVERSIONED_REMINDER';
    }

    const reminder = await tx.appointmentReminder.findUnique({
      where: {
        id: appointmentReminder.id,
        appointmentId: relatedEntityId,
        recipientUserId: userId,
      },
      include: {
        recipientUser: { select: { email: true, deletedAt: true } },
        appointment: {
          select: {
            status: true,
            startTime: true,
            deletedAt: true,
            scheduleVersion: true,
            customerId: true,
            staff: { select: { userId: true } },
          },
        },
      },
    });
    const expectedType =
      event === EmailEvent.APPOINTMENT_REMINDER_1H
        ? 'BEFORE_1_HOUR'
        : 'BEFORE_24_HOURS';
    const isProvider =
      event === EmailEvent.SERVICE_PROVIDER_APPOINTMENT_REMINDER;
    const now = Date.now();
    if (
      !reminder ||
      reminder.reminderType !== expectedType ||
      reminder.recipientType !== (isProvider ? 'ASSIGNED_STAFF' : 'CUSTOMER') ||
      (isProvider
        ? reminder.appointment.staff?.userId
        : reminder.appointment.customerId) !== userId ||
      reminder.recipientUser.deletedAt ||
      reminder.recipientUser.email !== recipient ||
      reminder.appointment.deletedAt ||
      reminder.appointment.status !== AppointmentStatus.CONFIRMED ||
      reminder.scheduleVersion !== appointmentReminder.scheduleVersion ||
      reminder.scheduleVersion !== reminder.appointment.scheduleVersion ||
      reminder.appointment.startTime.getTime() <= now ||
      reminder.scheduledFor.getTime() + 15 * 60000 < now ||
      (reminder.status !== 'SCHEDULED' && reminder.status !== 'SENT')
    ) {
      return 'REMINDER_NO_LONGER_CURRENT';
    }

    // PostgreSQL owns this reminder. Let its worker enqueue it and its unique
    // delivery record handle the send. Never replay the legacy email payload.
    return 'MANAGED_BY_APPOINTMENT_OUTBOX';
  }

  async executeQueuedEmail(jobData: EmailJobData): Promise<SendEmailResult> {
    const { options, logId } = jobData;
    const { event, recipient, variables } = options;

    if (APPOINTMENT_EMAIL_EVENTS.has(event)) {
      const skippedReason = 'MISROUTED_APPOINTMENT_EVENT';
      if (logId) await this.logService.updateSkipped(logId, skippedReason);
      return {
        success: false,
        status: EmailNotificationStatus.SKIPPED,
        skippedReason,
      };
    }

    try {
      const rendered = this.templateService.render(event, variables);
      const result = await this.mailerProvider.sendMail({
        to: recipient,
        subject: rendered.subject,
        text: rendered.text,
        html: rendered.html,
      });

      if (result.success) {
        if (logId) {
          await this.logService.updateSuccess(logId, {
            messageId: result.messageId,
          });
        }
        return { success: true, logId, status: EmailNotificationStatus.SENT };
      } else {
        const errorMsg = result.error || 'Nodemailer dispatch failure';
        if (logId) {
          await this.logService.updateFailure(logId, errorMsg, true);
        }
        throw new Error(errorMsg);
      }
    } catch (err: any) {
      if (logId) {
        await this.logService.updateFailure(logId, err.message, true);
      }
      throw err;
    }
  }

  async executeAppointmentQueuedEmail(
    jobData: EmailJobData,
    attemptNumber = 1,
    maxAttempts = 3,
  ): Promise<SendEmailResult> {
    const { options, logId } = jobData;
    if (!APPOINTMENT_EMAIL_EVENTS.has(options.event)) {
      if (logId) await this.logService.updateSkipped(logId, 'MISROUTED_GENERAL_EVENT');
      return { success: false, status: EmailNotificationStatus.SKIPPED, skippedReason: 'MISROUTED_GENERAL_EVENT' };
    }
    const isReminder =
      options.event === EmailEvent.APPOINTMENT_REMINDER ||
      options.event === EmailEvent.APPOINTMENT_REMINDER_24H ||
      options.event === EmailEvent.APPOINTMENT_REMINDER_1H ||
      options.event === EmailEvent.SERVICE_PROVIDER_APPOINTMENT_REMINDER;
    if (isReminder) {
      const reason = await this.checkQueuedAppointmentReminder(options);
      if (reason !== 'MANAGED_BY_APPOINTMENT_OUTBOX' || !options.notificationDeliveryId) {
        if (logId) await this.logService.updateSkipped(logId, reason);
        return { success: false, status: EmailNotificationStatus.SKIPPED, skippedReason: reason };
      }
    }

    const appointment = options.relatedEntityId
      ? await this.prisma.appointment.findUnique({
          where: { id: options.relatedEntityId },
          include: {
            customer: { select: { id: true, email: true } },
            staff: { include: { user: { select: { id: true, email: true } } } },
          },
        })
      : null;
    const providerEvent = options.event.startsWith('SERVICE_PROVIDER_');
    const allowedStatuses: AppointmentStatus[] =
      options.event === EmailEvent.APPOINTMENT_REQUEST_RECEIVED || options.event === EmailEvent.SERVICE_PROVIDER_NEW_APPOINTMENT
        ? [AppointmentStatus.PENDING_APPROVAL]
        : options.event === EmailEvent.APPOINTMENT_CONFIRMED ||
            options.event === EmailEvent.SERVICE_PROVIDER_APPOINTMENT_CONFIRMED ||
            options.event === EmailEvent.APPOINTMENT_REMINDER ||
            options.event === EmailEvent.APPOINTMENT_REMINDER_24H ||
            options.event === EmailEvent.APPOINTMENT_REMINDER_1H ||
            options.event === EmailEvent.SERVICE_PROVIDER_APPOINTMENT_REMINDER
          ? [AppointmentStatus.CONFIRMED]
          : options.event === EmailEvent.APPOINTMENT_REJECTED
            ? [AppointmentStatus.REJECTED]
            : options.event === EmailEvent.APPOINTMENT_CANCELLED || options.event === EmailEvent.SERVICE_PROVIDER_APPOINTMENT_CANCELLED
              ? [AppointmentStatus.CANCELLED]
              : options.event === EmailEvent.APPOINTMENT_RESCHEDULED
                ? [AppointmentStatus.PENDING_APPROVAL, AppointmentStatus.CONFIRMED]
                : [];
    let expectedUser = providerEvent ? appointment?.staff?.user : appointment?.customer;
    if (
      providerEvent && appointment && options.userId && expectedUser?.id !== options.userId &&
      (options.event === EmailEvent.SERVICE_PROVIDER_NEW_APPOINTMENT || options.event === EmailEvent.SERVICE_PROVIDER_APPOINTMENT_REMINDER)
    ) {
      const managerMembership = await this.prisma.orgStaff.findFirst({
        where: {
          organizationId: appointment.organizationId,
          userId: options.userId,
          deletedAt: null,
          role: { in: ['ADMIN', 'ORG_STAFF'] },
        },
        include: { user: { select: { id: true, email: true } } },
      });
      expectedUser = managerMembership?.user ?? undefined;
    }
    const expectedEmail = expectedUser?.email;
    if (
      !appointment ||
      appointment.deletedAt ||
      !allowedStatuses.includes(appointment.status) ||
      !expectedEmail || expectedEmail.toLowerCase() !== options.recipient.toLowerCase() ||
      !options.userId || expectedUser?.id !== options.userId
    ) {
      const reason = 'APPOINTMENT_EVENT_NO_LONGER_CURRENT';
      if (logId) await this.logService.updateSkipped(logId, reason);
      return { success: false, status: EmailNotificationStatus.SKIPPED, skippedReason: reason };
    }
    const deliveryId = options.notificationDeliveryId;
    const claimToken = randomUUID();
    if (!deliveryId && !logId) {
      return { success: false, status: EmailNotificationStatus.SKIPPED, skippedReason: 'APPOINTMENT_DELIVERY_CLAIM_MISSING' };
    }
    let claim = false;
    try {
      claim = await this.prisma.$transaction(async (tx) => {
        await lockAppointmentSchedule(tx, appointment.id);
        // Mutations and delivery claims share this lock. Revalidate status,
        // recipient and schedule version immediately before the fenced claim.
        if (!(await this.isAppointmentEventCurrent(options, tx))) return false;
        if (isReminder && (await this.checkQueuedAppointmentReminder(options, tx)) !== 'MANAGED_BY_APPOINTMENT_OUTBOX') return false;
        if (deliveryId) {
          const result = await tx.notificationDelivery.updateMany({
            where: {
              id: deliveryId,
              status: DeliveryStatus.QUEUED,
              queueName: APPOINTMENT_EMAIL_QUEUE_NAME,
              bullJobId: options.idempotencyKey,
            },
            data: { status: DeliveryStatus.IN_FLIGHT, claimToken, handedOffAt: new Date() },
          });
          if (result.count !== 1) throw new Error('APPOINTMENT_DELIVERY_CLAIM_REJECTED');
        }
        if (logId) {
          const logClaim = await tx.emailNotificationLog.updateMany({
            where: { id: logId, status: EmailNotificationStatus.QUEUED, claimToken: null },
            data: { status: EmailNotificationStatus.PENDING, claimToken, failureReason: null },
          });
          if (logClaim.count !== 1) throw new Error('APPOINTMENT_DELIVERY_CLAIM_REJECTED');
        }
        return true;
      });
    } catch (error) {
      if (!(error instanceof Error) || error.message !== 'APPOINTMENT_DELIVERY_CLAIM_REJECTED') throw error;
    }
    if (!claim) {
      if (logId) {
        await this.prisma.emailNotificationLog.updateMany({
          where: { id: logId, status: EmailNotificationStatus.QUEUED, claimToken: null },
          data: { status: EmailNotificationStatus.SKIPPED, failureReason: 'DELIVERY_ALREADY_CLAIMED_OR_STALE' },
        });
      }
      return { success: false, status: EmailNotificationStatus.SKIPPED, skippedReason: 'DELIVERY_ALREADY_CLAIMED_OR_STALE' };
    }

    const result = await this.deliverQueuedEmail(
      jobData,
      attemptNumber,
      maxAttempts,
      false,
    );
    const shouldRetry = Boolean(!result.success && result.retryable && attemptNumber < maxAttempts);
    const isRejected = Boolean(!result.success && result.rejected);
    const isFailed = isRejected || Boolean(!result.success && result.retryable && attemptNumber >= maxAttempts);
    if (deliveryId || logId) {
      const deliveryStatus = result.success
        ? DeliveryStatus.SENT
        : shouldRetry
          ? DeliveryStatus.QUEUED
          : isFailed
            ? DeliveryStatus.FAILED
            : DeliveryStatus.UNCERTAIN;
      const logStatus = result.success
        ? EmailNotificationStatus.SENT
        : shouldRetry
          ? EmailNotificationStatus.QUEUED
          : isFailed
            ? EmailNotificationStatus.FAILED
            : EmailNotificationStatus.UNCERTAIN;
      await this.prisma.$transaction(async (tx) => {
        if (deliveryId) {
          await tx.notificationDelivery.updateMany({
            where: { id: deliveryId, status: DeliveryStatus.IN_FLIGHT, claimToken },
            data: {
              status: deliveryStatus,
              providerMessageId: result.messageId,
              failureReason: result.success
                ? null
                : shouldRetry || isFailed
                  ? result.error
                  : 'PROVIDER_OUTCOME_UNKNOWN',
              sentAt: result.success ? new Date() : undefined,
              claimToken: null,
            },
          });
        }
        if (logId) {
          await tx.emailNotificationLog.updateMany({
            where: { id: logId, status: EmailNotificationStatus.PENDING, claimToken },
            data: {
              status: logStatus,
              failureReason: result.success
                ? null
                : shouldRetry || isFailed
                  ? result.error
                  : 'PROVIDER_OUTCOME_UNKNOWN',
              ...(result.success ? { claimToken: null } : { claimToken: null }),
            },
          });
        }
      });
    }
    if (shouldRetry) {
      throw new Error(result.error || 'Transient email provider failure');
    }
    return result;
  }

  private async deliverQueuedEmail(
    jobData: EmailJobData,
    attemptNumber = 1,
    maxAttempts = 3,
    updateLog = true,
  ): Promise<SendEmailResult & { rejected?: boolean }> {
    const { options, logId } = jobData;
    const rendered = this.templateService.render(options.event, options.variables);
    const result = await this.mailerProvider.sendMail({
      to: options.recipient,
      subject: rendered.subject,
      text: rendered.text,
      html: rendered.html,
    });
    if (result.success) {
      if (logId && updateLog) await this.logService.updateSuccess(logId, { messageId: result.messageId });
      return { success: true, logId, status: EmailNotificationStatus.SENT, messageId: result.messageId };
    }
    const canRetry = Boolean(result.retryable && attemptNumber < maxAttempts);
    if (logId && updateLog && (result.retryable || result.rejected)) {
      await this.logService.updateFailure(
        logId,
        result.error || 'Email provider failure',
        canRetry,
      );
    }
    return {
      success: false,
      logId,
      status: EmailNotificationStatus.FAILED,
      error: result.error,
      retryable: result.retryable,
      rejected: result.rejected,
    };
  }

  /**
   * Cancels a scheduled delayed job in the BullMQ queue by job ID.
   */
  async cancelScheduledJob(jobId: string): Promise<boolean> {
    if (!this.emailQueue) return false;
    try {
      const log = await this.logService.findByIdempotencyKey(jobId);
      if (log && log.status === EmailNotificationStatus.QUEUED) {
        await this.logService.updateSkipped(log.id, 'Job cancelled');
      }

      const job = await this.emailQueue.getJob(jobId);
      if (job) {
        await job.remove();
        this.logger.log(`Cancelled delayed email job ${jobId}`);
        return true;
      }
      return false;
    } catch (err: any) {
      this.logger.warn(`Failed to cancel email job ${jobId}: ${err.message}`);
      return false;
    }
  }
}

