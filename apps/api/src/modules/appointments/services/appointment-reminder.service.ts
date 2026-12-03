import { notificationProcessMode } from '../../notifications/notification-process-mode';
import { Injectable, Logger, OnModuleInit, OnModuleDestroy } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import {
  AppointmentStatus,
  ReminderStatus,
  ReminderType,
  Appointment,
  AppointmentReminder,
  Prisma,
  NotificationEventType,
  OutboxStatus,
} from '@prisma/client';

type DueReminder = AppointmentReminder & {
  appointment: (Appointment & { staff: { userId: string } | null }) | null;
};

export interface ProcessedReminderSummary {
  processed: number;
  sent: number;
  missed: number;
  cancelled: number;
}

@Injectable()
export class AppointmentReminderService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(AppointmentReminderService.name);
  private checkIntervalHandle: NodeJS.Timeout | null = null;
  private isProcessing = false;

  constructor(private readonly prisma: PrismaService) {}

  onModuleInit() {
    if (!['appointment-worker', 'combined'].includes(notificationProcessMode())) return;
    // Poll for due appointment reminders every 30 seconds
    this.checkIntervalHandle = setInterval(() => {
      this.processDueReminders(50).catch((err) =>
        this.logger.error(`Error in appointment reminder poll tick: ${err.message}`, err.stack),
      );
    }, 30000);
  }

  onModuleDestroy() {
    if (this.checkIntervalHandle) {
      clearInterval(this.checkIntervalHandle);
    }
  }

  /**
   * Processes all currently due appointment reminders in PostgreSQL.
   * Concurrency-safe: claims rows using PostgreSQL SELECT ... FOR UPDATE SKIP LOCKED.
   */
  async processDueReminders(batchSize: number = 50): Promise<ProcessedReminderSummary> {
    if (this.isProcessing) {
      return { processed: 0, sent: 0, missed: 0, cancelled: 0 };
    }
    this.isProcessing = true;

    try {
      const now = new Date();
      return await this.prisma.$transaction(async (tx) => {
        const summary: ProcessedReminderSummary = {
          processed: 0,
          sent: 0,
          missed: 0,
          cancelled: 0,
        };
        const rows = await tx.$queryRaw<Array<{ id: string }>>`
          SELECT id FROM "AppointmentReminder"
          WHERE status = 'SCHEDULED'::"ReminderStatus"
            AND "scheduledFor" <= ${now}
          ORDER BY "scheduledFor" ASC
          LIMIT ${batchSize}
          FOR UPDATE SKIP LOCKED
        `;
        if (!rows.length) return summary;

        const reminders = await tx.appointmentReminder.findMany({
          where: { id: { in: rows.map(({ id }) => id) } },
          include: {
            appointment: { include: { staff: { select: { userId: true } } } },
          },
        });
        summary.processed = reminders.length;
        for (const reminder of reminders) {
          await this.evaluateAndDispatchReminder(tx, reminder, summary, now);
        }
        return summary;
      });
    } catch (err) {
      this.logger.error('Error processing due appointment reminders', err);
      return { processed: 0, sent: 0, missed: 0, cancelled: 0 };
    } finally {
      this.isProcessing = false;
    }
  }

  /**
   * Evaluates an individual reminder against appointment confirmation status,
   * scheduleVersion matching, and the 15-minute grace window.
   */
  private async evaluateAndDispatchReminder(
    tx: Prisma.TransactionClient,
    reminder: DueReminder,
    summary: ProcessedReminderSummary,
    now: Date,
  ): Promise<void> {
    const { appointment } = reminder;

    // A. Check appointment existence
    if (!appointment) {
      await tx.appointmentReminder.update({
        where: { id: reminder.id },
        data: {
          status: ReminderStatus.CANCELLED,
          cancelledAt: new Date(),
          cancellationReason: 'Appointment no longer exists',
        },
      });
      summary.cancelled++;
      return;
    }

    // B. Check appointment status: must be CONFIRMED
    if (appointment.status !== AppointmentStatus.CONFIRMED) {
      await tx.appointmentReminder.update({
        where: { id: reminder.id },
        data: {
          status: ReminderStatus.CANCELLED,
          cancelledAt: new Date(),
          cancellationReason: `Appointment status is ${appointment.status} (expected CONFIRMED)`,
        },
      });
      summary.cancelled++;
      return;
    }

    // C. Check scheduleVersion: must match the appointment's current scheduleVersion
    if (reminder.scheduleVersion !== appointment.scheduleVersion) {
      await tx.appointmentReminder.update({
        where: { id: reminder.id },
        data: {
          status: ReminderStatus.CANCELLED,
          cancelledAt: new Date(),
          cancellationReason: `Outdated schedule version (${reminder.scheduleVersion} vs current ${appointment.scheduleVersion})`,
        },
      });
      summary.cancelled++;
      return;
    }

    // D. 15-Minute Grace Window & Start Time Validation
    const nowMs = now.getTime();
    const scheduledForMs = new Date(reminder.scheduledFor).getTime();
    const startTimeMs = new Date(appointment.startTime).getTime();

    // If appointment has already started, reminder is MISSED (do not alarm users)
    if (startTimeMs <= nowMs) {
      await tx.appointmentReminder.update({
        where: { id: reminder.id },
        data: {
          status: ReminderStatus.MISSED,
          cancellationReason: 'Appointment has already commenced',
        },
      });
      summary.missed++;
      return;
    }

    // If reminder is older than 15 minutes past scheduledFor (e.g., worker downtime), mark MISSED
    const graceWindowMs = 15 * 60 * 1000;
    if (nowMs - scheduledForMs > graceWindowMs) {
      await tx.appointmentReminder.update({
        where: { id: reminder.id },
        data: {
          status: ReminderStatus.MISSED,
          cancellationReason: 'Reminder delivery window expired (>15 minutes late)',
        },
      });
      summary.missed++;
      return;
    }

    // E. Valid reminder — create transactional outbox notification and mark reminder SENT
    const eventType =
      reminder.reminderType === ReminderType.BEFORE_24_HOURS
        ? NotificationEventType.APPOINTMENT_REMINDER_24H
        : NotificationEventType.APPOINTMENT_REMINDER_1H;

    // Insert into NotificationOutbox
    await tx.notificationOutbox.create({
      data: {
        eventType,
        aggregateType: 'Appointment',
        aggregateId: appointment.id,
        payload: {
          appointmentId: appointment.id,
          serviceName: appointment.serviceName,
          startTime: appointment.startTime.toISOString(),
          timezone: appointment.timezone || 'Australia/Sydney',
          customerId: appointment.customerId,
          staffUserId: appointment.staff?.userId || null,
          organizationId: appointment.organizationId,
          scheduleVersion: reminder.scheduleVersion,
          reminderId: reminder.id,
          reminderType: reminder.reminderType,
          recipientType: reminder.recipientType,
          recipientUserId: reminder.recipientUserId,
        },
        status: OutboxStatus.PENDING,
        // NotificationOutbox.scheduledFor defaults to PostgreSQL NOW(). Keep
        // eligibility timestamps on the same clock used by claimBatch().
      },
    });

    // 2. Mark reminder as SENT
    await tx.appointmentReminder.update({
      where: { id: reminder.id },
      data: {
        status: ReminderStatus.SENT,
        sentAt: new Date(),
      },
    });

    summary.sent++;
  }

  /**
   * Cancels all scheduled reminders for an appointment.
   */
  async cancelRemindersForAppointment(appointmentId: string, reason?: string): Promise<number> {
    const result = await this.prisma.appointmentReminder.updateMany({
      where: {
        appointmentId,
        status: ReminderStatus.SCHEDULED,
      },
      data: {
        status: ReminderStatus.CANCELLED,
        cancelledAt: new Date(),
        cancellationReason: reason || 'Cancelled by system/user',
      },
    });

    return result.count;
  }
}
