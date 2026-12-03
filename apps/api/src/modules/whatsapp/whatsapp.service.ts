import { Injectable, Logger, Optional } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { PrismaService } from '../prisma/prisma.service';
import { lockAppointmentSchedule } from '../appointments/services/appointment-reminder-lock';
import {
  APPOINTMENT_WHATSAPP_EVENTS,
  APPOINTMENT_WHATSAPP_QUEUE_NAME,
  WHATSAPP_JOB_NAME,
  WHATSAPP_QUEUE_NAME,
  WhatsAppEvent,
  WhatsAppTemplateStatus,
} from './constants/whatsapp.constants';
import {
  SendNotificationResult,
  SendWhatsAppOptions,
  WhatsAppJobData,
} from './interfaces/whatsapp.interface';
import { Msg91Provider } from './providers/msg91.provider';
import { WhatsAppLogService } from './services/whatsapp-log.service';
import { WhatsAppTemplateService } from './services/whatsapp-template.service';
import {
  AppointmentStatus,
  DeliveryStatus,
  Prisma,
  WhatsAppNotificationStatus,
} from '@prisma/client';
import { randomUUID } from 'node:crypto';

function providerReference(raw: unknown): string | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const value = raw as Record<string, unknown>;
  for (const key of ['request_id', 'message_id', 'requestId', 'messageId']) {
    const candidate = value[key];
    if (typeof candidate === 'string' && candidate.length <= 200)
      return candidate;
  }
  return undefined;
}

@Injectable()
export class WhatsAppService {
  private readonly logger = new Logger(WhatsAppService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly msg91Provider: Msg91Provider,
    private readonly templateService: WhatsAppTemplateService,
    private readonly logService: WhatsAppLogService,
    @Optional()
    @InjectQueue(WHATSAPP_QUEUE_NAME)
    private readonly whatsappQueue?: Queue<WhatsAppJobData>,
    @Optional()
    @InjectQueue(APPOINTMENT_WHATSAPP_QUEUE_NAME)
    private readonly appointmentWhatsappQueue?: Queue<WhatsAppJobData>,
  ) {}

  /**
   * Checks whether the user has consented to receiving WhatsApp notifications.
   */
  async canSendToUser(userId: string): Promise<boolean> {
    if (!userId) return true;

    try {
      const user = await this.prisma.user.findUnique({
        where: { id: userId },
        select: { whatsappNotifications: true },
      });

      if (!user) return true;
      return user.whatsappNotifications !== false;
    } catch (err: any) {
      this.logger.warn(
        `Failed to query user consent for ${userId}: ${err.message}. Defaulting to true.`,
      );
      return true;
    }
  }

  /**
   * Synchronous / direct dispatch of a WhatsApp notification.
   */
  async sendNotification(
    options: SendWhatsAppOptions,
  ): Promise<SendNotificationResult> {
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
      const hasConsent = await this.canSendToUser(userId);
      if (!hasConsent) {
        this.logger.log(
          `User ${userId} has opted out of WhatsApp notifications. Skipping ${event}.`,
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
      const existing =
        await this.logService.findByIdempotencyKey(idempotencyKey);
      if (
        existing &&
        (existing.status === WhatsAppNotificationStatus.SENT ||
          existing.status === WhatsAppNotificationStatus.DELIVERED)
      ) {
        this.logger.log(
          `Idempotent duplicate detected for key "${idempotencyKey}". Skipping delivery.`,
        );
        return {
          success: true,
          logId: existing.id,
          status: existing.status,
          providerMessageId: existing.providerMessageId || undefined,
        };
      }
    }

    // 3. Template validation
    const template = this.templateService.getTemplate(event);
    if (!template) {
      const errorMsg = `No template definition found for event "${event}".`;
      this.logger.error(errorMsg);
      const log = await this.logService.createLog({
        eventType: event,
        recipient,
        templateId: 'UNKNOWN',
        userId,
        relatedEntityId,
        idempotencyKey,
        metadata,
        status: WhatsAppNotificationStatus.FAILED,
      });
      await this.logService.updateFailure(log.id, errorMsg, false, true);
      return {
        success: false,
        logId: log.id,
        status: WhatsAppNotificationStatus.FAILED,
        error: errorMsg,
      };
    }

    if (template.status !== WhatsAppTemplateStatus.APPROVED) {
      const errorMsg = `Template "${template.templateName}" for event "${event}" is not approved (status: ${template.status}). Dispatches are strictly prohibited until approved.`;
      this.logger.warn(errorMsg);
      const log = await this.logService.createLog({
        eventType: event,
        recipient,
        templateId: template.templateName,
        userId,
        relatedEntityId,
        idempotencyKey,
        metadata,
        status: WhatsAppNotificationStatus.FAILED,
      });
      await this.logService.updateFailure(log.id, errorMsg, false, true);
      return {
        success: false,
        logId: log.id,
        status: WhatsAppNotificationStatus.FAILED,
        error: errorMsg,
      };
    }

    // 4. Variable validation
    const varCheck = this.templateService.validateVariables(event, variables);
    if (!varCheck.isValid) {
      const errorMsg = `Missing required variables for event "${event}": ${varCheck.missing.join(', ')}`;
      this.logger.error(errorMsg);
      const log = await this.logService.createLog({
        eventType: event,
        recipient,
        templateId: template.templateName,
        userId,
        relatedEntityId,
        idempotencyKey,
        metadata,
        status: WhatsAppNotificationStatus.FAILED,
      });
      await this.logService.updateFailure(log.id, errorMsg, false, true);
      return {
        success: false,
        logId: log.id,
        status: WhatsAppNotificationStatus.FAILED,
        error: errorMsg,
      };
    }

    // 5. Phone validation
    const normPhone = this.msg91Provider.normalizePhoneNumber(recipient);
    if (!normPhone.isValid) {
      const errorMsg = normPhone.reason || 'Invalid phone format';
      this.logger.error(errorMsg);
      const log = await this.logService.createLog({
        eventType: event,
        recipient,
        templateId: template.templateName,
        userId,
        relatedEntityId,
        idempotencyKey,
        metadata,
        status: WhatsAppNotificationStatus.FAILED,
      });
      await this.logService.updateFailure(log.id, errorMsg, false, true);
      return {
        success: false,
        logId: log.id,
        status: WhatsAppNotificationStatus.FAILED,
        error: errorMsg,
      };
    }

    // 6. Create initial log
    const log = await this.logService.createLog({
      eventType: event,
      recipient: normPhone.normalized,
      templateId: template.templateName,
      userId,
      relatedEntityId,
      idempotencyKey,
      metadata,
      status: WhatsAppNotificationStatus.PENDING,
    });

    // 7. Dispatch via MSG91
    const components = this.templateService.formatComponents(event, variables);
    const providerResult = await this.msg91Provider.sendTemplateMessage({
      recipient: normPhone.normalized,
      template,
      components,
    });

    if (providerResult.success) {
      await this.logService.updateSuccess(log.id, providerResult.messageId);
      return {
        success: true,
        logId: log.id,
        status: WhatsAppNotificationStatus.SENT,
        providerMessageId: providerResult.messageId,
      };
    } else {
      const failureReason =
        providerResult.error || 'Unknown MSG91 provider dispatch failure';
      await this.logService.updateFailure(log.id, failureReason, false, true);
      return {
        success: false,
        logId: log.id,
        status: WhatsAppNotificationStatus.FAILED,
        error: failureReason,
      };
    }
  }

  /**
   * Asynchronous non-blocking dispatch using Redis Queue (BullMQ) with graceful fallback.
   * Order, property, and appointment transactions will never be blocked.
   */
  async sendNotificationAsync(
    options: SendWhatsAppOptions,
  ): Promise<SendNotificationResult> {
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
      const hasConsent = await this.canSendToUser(userId);
      if (!hasConsent) {
        return {
          success: false,
          status: 'SKIPPED',
          skippedReason: 'USER_OPTED_OUT',
        };
      }
    }

    const appointmentReminder = options.appointmentReminder;
    const existing = idempotencyKey
      ? await this.logService.findByIdempotencyKey(idempotencyKey)
      : null;
    const appointmentEvent = APPOINTMENT_WHATSAPP_EVENTS.has(event);
    if (existing) {
      if (
        existing &&
        (existing.status === WhatsAppNotificationStatus.SENT ||
          existing.status === WhatsAppNotificationStatus.DELIVERED)
      ) {
        return {
          success: true,
          logId: existing.id,
          status: existing.status,
          providerMessageId: existing.providerMessageId || undefined,
        };
      }
      if (
        appointmentEvent &&
        existing.status === WhatsAppNotificationStatus.UNCERTAIN
      ) {
        return {
          success: false,
          logId: existing.id,
          status: existing.status,
          skippedReason: 'PROVIDER_OUTCOME_UNCERTAIN',
        };
      }
      if (
        appointmentEvent &&
        existing.status === WhatsAppNotificationStatus.PENDING
      ) {
        return {
          success: Boolean(existing.claimToken),
          logId: existing.id,
          status: existing.status,
          skippedReason: existing.claimToken
            ? undefined
            : 'DELIVERY_RECONCILIATION_REQUIRED',
        };
      }
    }

    const template = this.templateService.getTemplate(event);
    const templateId = template?.templateName || 'UNKNOWN';

    // Create queued log record
    const logData = {
      eventType: event,
      recipient,
      templateId,
      userId,
      relatedEntityId,
      idempotencyKey,
      metadata,
      status: WhatsAppNotificationStatus.QUEUED,
    };
    let log =
      appointmentReminder ||
      (appointmentEvent &&
        existing?.status === WhatsAppNotificationStatus.QUEUED)
        ? existing
        : null;
    if (!log) {
      try {
        log = await this.logService.createLog(logData);
      } catch (error) {
        if (
          !appointmentReminder ||
          !idempotencyKey ||
          !(error instanceof Prisma.PrismaClientKnownRequestError) ||
          error.code !== 'P2002'
        )
          throw error;
        log = await this.logService.findByIdempotencyKey(idempotencyKey);
        if (!log) throw error;
      }
    }

    const jobData: WhatsAppJobData = {
      ...options,
      logId: log.id,
    };

    // If queue is available, enqueue
    const queue = appointmentEvent
      ? this.appointmentWhatsappQueue
      : this.whatsappQueue;
    if (queue) {
      try {
        await queue.add(WHATSAPP_JOB_NAME, jobData, {
          jobId:
            idempotencyKey ||
            `wa_${Buffer.from(`${event}:${recipient}:${relatedEntityId || ''}`).toString('base64url')}`,
          delay: delayMs && delayMs > 0 ? delayMs : undefined,
          attempts: 3,
          backoff: {
            type: 'exponential',
            delay: 5000,
          },
        });

        return {
          success: true,
          logId: log.id,
          status: WhatsAppNotificationStatus.QUEUED,
        };
      } catch (queueErr: any) {
        this.logger.warn(
          `BullMQ enqueue failed: ${queueErr.message}. ${appointmentEvent ? 'Appointment notification remains unsent.' : 'Executing async direct fallback.'}`,
        );
      }
    }

    if (appointmentEvent) {
      await this.prisma.whatsAppNotificationLog.updateMany({
        where: { id: log.id, status: WhatsAppNotificationStatus.QUEUED },
        data: { failureReason: 'DELAYED_QUEUE_UNAVAILABLE' },
      });
      return {
        success: false,
        logId: log.id,
        status: 'FAILED',
        skippedReason: 'APPOINTMENT_QUEUE_UNAVAILABLE',
      };
    }

    // Graceful background fallback: do not await, never block caller
    setImmediate(async () => {
      try {
        await this.executeDelivery(jobData, 1);
      } catch (err: any) {
        this.logger.error(
          `Async fallback delivery failed for log ${log.id}: ${err.message}`,
        );
      }
    });

    return {
      success: true,
      logId: log.id,
      status: WhatsAppNotificationStatus.QUEUED,
    };
  }

  /**
   * Internal worker execution method used by BullMQ worker and fallback.
   */

  /**
   * Cancels a scheduled/delayed job by its BullMQ jobId.
   */
  async cancelScheduledJob(jobId: string): Promise<boolean> {
    if (!this.whatsappQueue || !jobId) return false;
    try {
      const job = await this.whatsappQueue.getJob(jobId);
      if (job) {
        await job.remove();
        this.logger.log(
          `Cancelled scheduled WhatsApp notification job "${jobId}"`,
        );
        return true;
      }
    } catch (err: any) {
      this.logger.warn(`Failed to cancel job "${jobId}": ${err.message}`);
    }
    return false;
  }

  async executeDelivery(
    data: WhatsAppJobData,
    attemptNumber: number,
    queueKind: 'general' | 'appointment' = 'general',
  ): Promise<SendNotificationResult> {
    const { event, recipient, variables, logId, appointmentReminder } = data;
    const reminderEvent =
      event === WhatsAppEvent.APPOINTMENT_REMINDER ||
      event === WhatsAppEvent.SERVICE_PROVIDER_APPOINTMENT_REMINDER;
    const appointmentEvent = APPOINTMENT_WHATSAPP_EVENTS.has(event);
    if (
      (queueKind === 'general' && appointmentEvent) ||
      (queueKind === 'appointment' && !appointmentEvent)
    ) {
      if (logId) {
        await this.prisma.whatsAppNotificationLog.updateMany({
          where: { id: logId, status: WhatsAppNotificationStatus.QUEUED },
          data: {
            status: WhatsAppNotificationStatus.SKIPPED,
            failureReason: 'MISROUTED_NOTIFICATION',
          },
        });
      }
      return {
        success: false,
        status: 'SKIPPED',
        skippedReason: 'MISROUTED_NOTIFICATION',
      };
    }
    if (queueKind === 'general' && logId) {
      const priorLog = await this.prisma.whatsAppNotificationLog.findUnique({
        where: { id: logId },
        select: { status: true },
      });
      const terminalStatuses: WhatsAppNotificationStatus[] = [
        WhatsAppNotificationStatus.UNCERTAIN,
        WhatsAppNotificationStatus.SENT,
        WhatsAppNotificationStatus.DELIVERED,
        WhatsAppNotificationStatus.SKIPPED,
      ];
      if (priorLog && terminalStatuses.includes(priorLog.status)) {
        return {
          success:
            priorLog.status === WhatsAppNotificationStatus.SENT ||
            priorLog.status === WhatsAppNotificationStatus.DELIVERED,
          status: priorLog.status,
          logId,
          skippedReason:
            priorLog.status === WhatsAppNotificationStatus.UNCERTAIN
              ? 'PROVIDER_OUTCOME_UNCERTAIN'
              : 'DELIVERY_ALREADY_TERMINAL',
        };
      }
    }
    if (
      reminderEvent &&
      (!logId ||
        typeof appointmentReminder?.appointmentId !== 'string' ||
        !appointmentReminder.appointmentId ||
        !Number.isSafeInteger(appointmentReminder.scheduleVersion) ||
        appointmentReminder.scheduleVersion < 1)
    ) {
      return {
        success: false,
        status: 'SKIPPED',
        skippedReason: 'UNVERSIONED_REMINDER',
      };
    }
    if (queueKind === 'appointment') {
      const appointment = data.relatedEntityId
        ? await this.prisma.appointment.findUnique({
            where: { id: data.relatedEntityId },
            include: {
              customer: {
                select: { id: true, phone: true, countryCode: true },
              },
              staff: {
                include: {
                  user: {
                    select: { id: true, phone: true, countryCode: true },
                  },
                },
              },
            },
          })
        : null;
      const providerEvent = event.startsWith('SERVICE_PROVIDER_');
      const target = providerEvent
        ? appointment?.staff?.user
        : appointment?.customer;
      const targetPhone = target?.phone
        ? `${target.countryCode || ''}${target.phone}`.replace(/\s/g, '')
        : '';
      const expected = targetPhone
        ? this.msg91Provider.normalizePhoneNumber(targetPhone)
        : null;
      const actual = this.msg91Provider.normalizePhoneNumber(recipient);
      const allowedStatuses: AppointmentStatus[] =
        event === WhatsAppEvent.APPOINTMENT_REQUEST_RECEIVED ||
        event === WhatsAppEvent.SERVICE_PROVIDER_NEW_APPOINTMENT
          ? [AppointmentStatus.PENDING_APPROVAL]
          : event === WhatsAppEvent.APPOINTMENT_CONFIRMED ||
              event === WhatsAppEvent.SERVICE_PROVIDER_APPOINTMENT_CONFIRMED ||
              reminderEvent
            ? [AppointmentStatus.CONFIRMED]
            : event === WhatsAppEvent.APPOINTMENT_CANCELLED ||
                event === WhatsAppEvent.SERVICE_PROVIDER_APPOINTMENT_CANCELLED
              ? [AppointmentStatus.CANCELLED]
              : event === WhatsAppEvent.APPOINTMENT_RESCHEDULED
                ? [
                    AppointmentStatus.PENDING_APPROVAL,
                    AppointmentStatus.CONFIRMED,
                  ]
                : [];
      if (
        !appointment ||
        appointment.deletedAt ||
        !allowedStatuses.includes(appointment.status) ||
        !data.userId ||
        target?.id !== data.userId ||
        !expected?.isValid ||
        !actual.isValid ||
        expected.normalized !== actual.normalized
      ) {
        const skippedReason = reminderEvent
          ? 'REMINDER_NO_LONGER_CURRENT'
          : 'APPOINTMENT_EVENT_NO_LONGER_CURRENT';
        if (logId)
          await this.prisma.whatsAppNotificationLog.updateMany({
            where: { id: logId, status: WhatsAppNotificationStatus.QUEUED },
            data: {
              status: WhatsAppNotificationStatus.SKIPPED,
              failureReason: skippedReason,
            },
          });
        return { success: false, status: 'SKIPPED', skippedReason };
      }
    }
    if (
      reminderEvent &&
      (!logId ||
        typeof appointmentReminder?.appointmentId !== 'string' ||
        !appointmentReminder.appointmentId ||
        !Number.isSafeInteger(appointmentReminder.scheduleVersion) ||
        appointmentReminder.scheduleVersion < 1)
    ) {
      return {
        success: false,
        status: 'SKIPPED',
        skippedReason: 'UNVERSIONED_REMINDER',
      };
    }

    const template = this.templateService.getTemplate(event);
    if (!template) {
      const err = `Template missing for event ${event}`;
      if (logId) await this.logService.updateFailure(logId, err, true, true);
      throw new Error(err);
    }

    if (template.status !== WhatsAppTemplateStatus.APPROVED) {
      const err = `Template "${template.templateName}" is pending approval.`;
      if (logId) await this.logService.updateFailure(logId, err, false, true);
      throw new Error(err); // Fatal, non-retryable
    }

    const varCheck = this.templateService.validateVariables(event, variables);
    if (!varCheck.isValid) {
      const err = `Missing required variables: ${varCheck.missing.join(', ')}`;
      if (logId) await this.logService.updateFailure(logId, err, false, true);
      throw new Error(err);
    }

    const normPhone = this.msg91Provider.normalizePhoneNumber(recipient);
    if (!normPhone.isValid) {
      const err = normPhone.reason || 'Invalid phone format';
      if (logId) await this.logService.updateFailure(logId, err, false, true);
      throw new Error(err);
    }

    const components = this.templateService.formatComponents(event, variables);
    const hasDurableDelivery =
      queueKind === 'appointment' && Boolean(data.notificationDeliveryId);
    const hasAppointmentClaim =
      queueKind === 'appointment' &&
      Boolean(data.notificationDeliveryId || logId);
    if (appointmentEvent && !hasAppointmentClaim) {
      return {
        success: false,
        status: 'SKIPPED',
        skippedReason: 'APPOINTMENT_DELIVERY_CLAIM_MISSING',
      };
    }
    let claimToken: string | undefined;
    if (hasAppointmentClaim) {
      if (
        reminderEvent &&
        (!data.userId ||
          !data.notificationDeliveryId ||
          !(await this.canSendToUser(data.userId)))
      ) {
        return {
          success: false,
          status: 'SKIPPED',
          skippedReason: 'REMINDER_OPTED_OUT',
        };
      }
      claimToken = randomUUID();
      const skippedReason = await this.prisma
        .$transaction(async (tx) => {
          const lockEntityId =
            appointmentReminder?.appointmentId ?? data.relatedEntityId;
          if (lockEntityId) {
            await lockAppointmentSchedule(tx, lockEntityId);
          }
          // The same advisory lock is held by appointment cancellation and
          // rescheduling. Re-read state and recipient after acquiring it, then
          // claim the durable delivery in this transaction. The committed claim
          // is the send-start boundary; provider I/O remains outside the lock.
          if (
            queueKind === 'appointment' &&
            (data.notificationDeliveryId || logId)
          ) {
            const current = lockEntityId
              ? await tx.appointment.findUnique({
                  where: { id: lockEntityId },
                  include: {
                    customer: {
                      select: { id: true, phone: true, countryCode: true },
                    },
                    staff: {
                      include: {
                        user: {
                          select: { id: true, phone: true, countryCode: true },
                        },
                      },
                    },
                  },
                })
              : null;
            const providerEvent = event.startsWith('SERVICE_PROVIDER_');
            const currentTarget = providerEvent
              ? current?.staff?.user
              : current?.customer;
            const currentPhone = currentTarget?.phone
              ? `${currentTarget.countryCode || ''}${currentTarget.phone}`.replace(
                  /\s/g,
                  '',
                )
              : '';
            const currentNormalized = currentPhone
              ? this.msg91Provider.normalizePhoneNumber(currentPhone)
              : null;
            const eventStatuses: AppointmentStatus[] =
              event === WhatsAppEvent.APPOINTMENT_REQUEST_RECEIVED ||
              event === WhatsAppEvent.SERVICE_PROVIDER_NEW_APPOINTMENT
                ? [AppointmentStatus.PENDING_APPROVAL]
                : event === WhatsAppEvent.APPOINTMENT_CONFIRMED ||
                    event ===
                      WhatsAppEvent.SERVICE_PROVIDER_APPOINTMENT_CONFIRMED ||
                    reminderEvent
                  ? [AppointmentStatus.CONFIRMED]
                  : event === WhatsAppEvent.APPOINTMENT_CANCELLED ||
                      event ===
                        WhatsAppEvent.SERVICE_PROVIDER_APPOINTMENT_CANCELLED
                    ? [AppointmentStatus.CANCELLED]
                    : event === WhatsAppEvent.APPOINTMENT_RESCHEDULED
                      ? [
                          AppointmentStatus.PENDING_APPROVAL,
                          AppointmentStatus.CONFIRMED,
                        ]
                      : [];
            const expectedVersion =
              appointmentReminder?.scheduleVersion ??
              data.metadata?.scheduleVersion;
            if (
              !current ||
              current.deletedAt ||
              !eventStatuses.includes(current.status) ||
              !data.userId ||
              currentTarget?.id !== data.userId ||
              !currentNormalized?.isValid ||
              currentNormalized.normalized !== normPhone.normalized ||
              typeof expectedVersion !== 'number' ||
              !Number.isSafeInteger(expectedVersion) ||
              expectedVersion < 1 ||
              expectedVersion !== current.scheduleVersion
            ) {
              return reminderEvent
                ? 'REMINDER_NO_LONGER_CURRENT'
                : 'APPOINTMENT_EVENT_NO_LONGER_CURRENT';
            }
          }
          if (reminderEvent && appointmentReminder && logId) {
            const appointment = await tx.appointment.findUnique({
              where: {
                id: appointmentReminder.appointmentId,
                status: AppointmentStatus.CONFIRMED,
                scheduleVersion: appointmentReminder.scheduleVersion,
                deletedAt: null,
                startTime: { gt: new Date() },
                ...(event === WhatsAppEvent.APPOINTMENT_REMINDER
                  ? { customerId: data.userId }
                  : { staff: { userId: data.userId } }),
              },
              select: { id: true },
            });
            if (!appointment) return 'REMINDER_NO_LONGER_CURRENT';
          }
          if (logId) {
            const logClaim = await tx.whatsAppNotificationLog.updateMany({
              where: {
                id: logId,
                status: WhatsAppNotificationStatus.QUEUED,
                claimToken: null,
                ...(lockEntityId ? { relatedEntityId: lockEntityId } : {}),
                ...(data.userId ? { userId: data.userId } : {}),
                eventType: event,
                recipient,
              },
              data: {
                status: WhatsAppNotificationStatus.PENDING,
                claimToken,
                failureReason: null,
              },
            });
            if (!logClaim.count)
              return reminderEvent
                ? 'REMINDER_ALREADY_CLAIMED'
                : 'DELIVERY_ALREADY_CLAIMED';
          }
          if (data.notificationDeliveryId) {
            const deliveryClaim = await tx.notificationDelivery.updateMany({
              where: {
                id: data.notificationDeliveryId,
                status: DeliveryStatus.QUEUED,
                queueName: APPOINTMENT_WHATSAPP_QUEUE_NAME,
                bullJobId: data.idempotencyKey,
              },
              data: {
                status: DeliveryStatus.IN_FLIGHT,
                claimToken,
                handedOffAt: new Date(),
              },
            });
            if (!deliveryClaim.count)
              throw new Error('APPOINTMENT_DELIVERY_CLAIM_REJECTED');
          }
          return null;
        })
        .catch((error: unknown) => {
          if (
            error instanceof Error &&
            error.message === 'APPOINTMENT_DELIVERY_CLAIM_REJECTED'
          ) {
            return reminderEvent
              ? 'REMINDER_ALREADY_CLAIMED'
              : 'DELIVERY_ALREADY_CLAIMED';
          }
          throw error;
        });
      if (skippedReason) {
        if (logId) {
          await this.prisma.whatsAppNotificationLog.updateMany({
            where: { id: logId, status: WhatsAppNotificationStatus.QUEUED },
            data: {
              status: WhatsAppNotificationStatus.SKIPPED,
              failureReason: skippedReason,
            },
          });
        }
        return { success: false, status: 'SKIPPED', skippedReason };
      }
      // The committed claim is the send-start boundary. No provider call runs under the lock.
    }

    const result = await this.msg91Provider.sendTemplateMessage({
      recipient: normPhone.normalized,
      template,
      components,
    });

    if (result.success) {
      if (logId && queueKind !== 'appointment') {
        await this.logService.updateSuccess(logId, result.messageId);
      }
      if (logId && queueKind === 'appointment' && claimToken) {
        await this.prisma.whatsAppNotificationLog.updateMany({
          where: {
            id: logId,
            status: WhatsAppNotificationStatus.PENDING,
            claimToken,
          },
          data: {
            status: WhatsAppNotificationStatus.SENT,
            providerMessageId: result.messageId || null,
            failureReason: null,
            claimToken: null,
          },
        });
      }
      if (hasDurableDelivery) {
        await this.prisma.notificationDelivery.updateMany({
          where: {
            id: data.notificationDeliveryId,
            status: DeliveryStatus.IN_FLIGHT,
            claimToken,
          },
          data: {
            status: DeliveryStatus.SENT,
            providerMessageId: result.messageId,
            sentAt: new Date(),
            claimToken: null,
            failureReason: null,
          },
        });
      }
      return {
        success: true,
        logId,
        status: WhatsAppNotificationStatus.SENT,
        providerMessageId: result.messageId,
      };
    } else {
      const failureReason = result.error || 'Unknown MSG91 provider failure';
      if (result.statusCode === 408 && !hasAppointmentClaim) {
        const providerOutcome = {
          httpStatus: 408,
          error: failureReason.slice(0, 500),
          attempt: attemptNumber,
          observedAt: new Date().toISOString(),
          ...(providerReference(result.raw)
            ? { providerReference: providerReference(result.raw) }
            : {}),
        };
        if (logId) {
          await this.prisma.whatsAppNotificationLog.updateMany({
            where: {
              id: logId,
              status: {
                in: [
                  WhatsAppNotificationStatus.QUEUED,
                  WhatsAppNotificationStatus.PENDING,
                ],
              },
            },
            data: {
              status: WhatsAppNotificationStatus.UNCERTAIN,
              failureReason: 'Provider outcome unknown',
              attemptCount: { increment: 1 },
              metadata: { ...(data.metadata ?? {}), providerOutcome },
            },
          });
        }
        if (data.notificationDeliveryId) {
          await this.prisma.notificationDelivery.updateMany({
            where: {
              id: data.notificationDeliveryId,
              status: { in: [DeliveryStatus.PENDING, DeliveryStatus.QUEUED] },
            },
            data: {
              status: DeliveryStatus.UNCERTAIN,
              failureReason: 'PROVIDER_OUTCOME_UNKNOWN',
              attemptCount: { increment: 1 },
            },
          });
        }
        return {
          success: false,
          status: WhatsAppNotificationStatus.UNCERTAIN,
          error: 'Provider outcome unknown',
        };
      }
      if (hasAppointmentClaim || (reminderEvent && logId)) {
        const retry = result.statusCode === 429 && attemptNumber < 3;
        const providerOutcome = {
          httpStatus: result.statusCode ?? null,
          error: failureReason.slice(0, 500),
          attempt: attemptNumber,
          observedAt: new Date().toISOString(),
          ...(providerReference(result.raw)
            ? { providerReference: providerReference(result.raw) }
            : {}),
        };
        const isClientRejected = Boolean(
          result.statusCode &&
          result.statusCode >= 400 &&
          result.statusCode < 500 &&
          result.statusCode !== 408,
        );
        if (logId) {
          await this.prisma.whatsAppNotificationLog.updateMany({
            where:
              queueKind === 'appointment'
                ? {
                    id: logId,
                    status: WhatsAppNotificationStatus.PENDING,
                    claimToken,
                  }
                : { id: logId },
            data: {
              status: retry
                ? WhatsAppNotificationStatus.QUEUED
                : isClientRejected
                  ? WhatsAppNotificationStatus.FAILED
                  : WhatsAppNotificationStatus.UNCERTAIN,
              failureReason: isClientRejected
                ? failureReason
                : 'Provider outcome unknown',
              attemptCount: { increment: 1 },
              ...(result.statusCode === 408 || !isClientRejected
                ? { metadata: { ...(data.metadata ?? {}), providerOutcome } }
                : {}),
              ...(queueKind === 'appointment' ? { claimToken: null } : {}),
            },
          });
        }
        if (data.notificationDeliveryId) {
          await this.prisma.notificationDelivery.updateMany({
            where: {
              id: data.notificationDeliveryId,
              status: DeliveryStatus.IN_FLIGHT,
              claimToken,
            },
            data: {
              status: retry
                ? DeliveryStatus.QUEUED
                : isClientRejected
                  ? DeliveryStatus.FAILED
                  : DeliveryStatus.UNCERTAIN,
              failureReason:
                retry || isClientRejected
                  ? failureReason
                  : 'PROVIDER_OUTCOME_UNKNOWN',
              attemptCount: { increment: 1 },
              claimToken: null,
            },
          });
        }
        if (retry) throw new Error(failureReason);
        return {
          success: false,
          status: isClientRejected
            ? WhatsAppNotificationStatus.FAILED
            : WhatsAppNotificationStatus.UNCERTAIN,
          error: failureReason,
        };
      }
      if (logId) {
        await this.logService.updateFailure(
          logId,
          failureReason,
          true,
          attemptNumber >= 3,
        );
      }
      throw new Error(failureReason);
    }
  }
}

