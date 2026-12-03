import { createHash } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { PrismaService } from '../../prisma/prisma.service';
import {
  APPOINTMENT_EMAIL_EVENTS,
  APPOINTMENT_EMAIL_QUEUE_NAME,
  EMAIL_QUEUE_NAME,
  EmailEvent,
} from '../../email/constants/email.constants';
import {
  APPOINTMENT_WHATSAPP_EVENTS,
  APPOINTMENT_WHATSAPP_QUEUE_NAME,
  WHATSAPP_QUEUE_NAME,
  WhatsAppEvent,
} from '../../whatsapp/constants/whatsapp.constants';

type LegacyQueue = typeof EMAIL_QUEUE_NAME | typeof WHATSAPP_QUEUE_NAME;

export type LegacyDeliveryClassification =
  | 'SAFELY_MIGRATABLE'
  | 'ALREADY_DELIVERED'
  | 'ACTIVE_IN_FLIGHT'
  | 'UNCERTAIN'
  | 'MISSING_LINKAGE'
  | 'UNSUPPORTED'
  | 'REQUIRES_MANUAL_RECONCILIATION'
  | 'GENERAL_NOTIFICATION';

function asRecord(value: unknown): Record<string, unknown> | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return null;
  }
  return value as Record<string, unknown>;
}

function scheduleVersionFromPayload(
  sourceQueue: string,
  payload: Record<string, unknown>,
): number | null {
  const options = asRecord(payload.options);
  const optionsMetadata = asRecord(options?.metadata);
  const optionsReminder = asRecord(options?.appointmentReminder);
  const metadata = asRecord(payload.metadata);
  const reminder = asRecord(payload.appointmentReminder);
  const version =
    sourceQueue === EMAIL_QUEUE_NAME
      ? (optionsMetadata?.scheduleVersion ?? optionsReminder?.scheduleVersion)
      : (metadata?.scheduleVersion ?? reminder?.scheduleVersion);
  return typeof version === 'number' &&
    Number.isSafeInteger(version) &&
    version > 0
    ? version
    : null;
}

export function classifyLegacyDelivery(input: {
  knownEvent: boolean;
  appointmentEvent: boolean;
  sourceState: string;
  sourceQueue: string;
  sourceJobId: string;
  payloadJobId: string | null;
  scheduleVersion: number | null;
  delivery: {
    status: string;
    queueName: string | null;
    bullJobId: string | null;
  } | null;
}): LegacyDeliveryClassification {
  if (!input.knownEvent) return 'UNSUPPORTED';
  if (!input.appointmentEvent) return 'GENERAL_NOTIFICATION';
  if (input.delivery?.status === 'UNCERTAIN') return 'UNCERTAIN';
  if (input.delivery && ['SENT', 'DELIVERED'].includes(input.delivery.status)) {
    return 'ALREADY_DELIVERED';
  }
  if (input.sourceState === 'active') return 'ACTIVE_IN_FLIGHT';
  if (!input.delivery) return 'MISSING_LINKAGE';
  if (input.delivery.status === 'IN_FLIGHT') {
    return 'ACTIVE_IN_FLIGHT';
  }
  if (
    ['waiting', 'prioritized', 'delayed'].includes(input.sourceState) &&
    input.delivery.status === 'QUEUED' &&
    input.delivery.queueName === input.sourceQueue &&
    input.delivery.bullJobId === input.sourceJobId &&
    input.payloadJobId === input.sourceJobId &&
    Number.isSafeInteger(input.scheduleVersion) &&
    (input.scheduleVersion as number) > 0
  ) {
    return 'SAFELY_MIGRATABLE';
  }
  return 'REQUIRES_MANUAL_RECONCILIATION';
}

@Injectable()
export class NotificationQueueMigrationService {
  constructor(
    private readonly prisma: PrismaService,
    @InjectQueue(EMAIL_QUEUE_NAME) private readonly emailQueue: Queue,
    @InjectQueue(WHATSAPP_QUEUE_NAME) private readonly whatsappQueue: Queue,
    @InjectQueue(APPOINTMENT_EMAIL_QUEUE_NAME)
    private readonly appointmentEmailQueue: Queue,
    @InjectQueue(APPOINTMENT_WHATSAPP_QUEUE_NAME)
    private readonly appointmentWhatsAppQueue: Queue,
  ) {}

  /**
   * Verify that no BullMQ consumers are connected to the legacy queues.
   * `Queue.getWorkers()` uses Redis CLIENT LIST and BullMQ worker client names;
   * an unavailable or unrecognizable listing is not treated as an empty list.
   */
  async assertLegacyConsumersStopped(): Promise<{
    status: 'CLEAR';
    queues: Array<{ queueName: string; activeConsumers: 0 }>;
  }> {
    const legacyQueues = [
      { queueName: EMAIL_QUEUE_NAME, queue: this.emailQueue },
      { queueName: WHATSAPP_QUEUE_NAME, queue: this.whatsappQueue },
    ];
    const checked = [];

    for (const { queueName, queue } of legacyQueues) {
      let workers: unknown;
      try {
        workers = await queue.getWorkers();
      } catch (error) {
        const detail = error instanceof Error ? `: ${error.message}` : '';
        throw new Error(
          `Unable to establish legacy consumer state for ${queueName}; refusing migration${detail}`,
        );
      }

      if (
        !Array.isArray(workers) ||
        workers.some(
          (worker) =>
            worker === null ||
            typeof worker !== 'object' ||
            typeof (worker as { rawname?: unknown }).rawname !== 'string',
        )
      ) {
        throw new Error(
          `Unable to establish legacy consumer state for ${queueName}; refusing migration`,
        );
      }

      if (workers.length > 0) {
        const workerNames = workers
          .map((worker) => (worker as { rawname: string }).rawname)
          .join(', ');
        throw new Error(
          `Legacy consumers are active on ${queueName} (${workerNames}); stop and verify them before migration`,
        );
      }

      checked.push({ queueName, activeConsumers: 0 as const });
    }

    return { status: 'CLEAR', queues: checked };
  }

  /** Read-only inventory. No source or destination job state is changed. */
  async dryRunInventory() {
    const rows = [];
    for (const sourceQueue of [
      EMAIL_QUEUE_NAME,
      WHATSAPP_QUEUE_NAME,
    ] as const) {
      const queue =
        sourceQueue === EMAIL_QUEUE_NAME ? this.emailQueue : this.whatsappQueue;
      const jobs = await queue.getJobs(
        [
          'waiting',
          'prioritized',
          'delayed',
          'active',
          'failed',
          'completed',
          'waiting-children',
        ],
        0,
        -1,
        true,
      );
      for (const job of jobs) {
        const state = await job.getState();
        const payload = asRecord(job.data) ?? {};
        const event = this.eventFor(sourceQueue, payload);
        const appointmentEvent = this.isAppointmentEvent(sourceQueue, event);
        const deliveryId = this.deliveryIdFor(sourceQueue, payload);
        const payloadJobId = this.jobIdFor(sourceQueue, payload);
        const scheduleVersion = scheduleVersionFromPayload(
          sourceQueue,
          payload,
        );
        const linkedDelivery =
          typeof deliveryId === 'string'
            ? await this.prisma.notificationDelivery.findUnique({
                where: { id: deliveryId },
                select: {
                  id: true,
                  status: true,
                  queueName: true,
                  bullJobId: true,
                },
              })
            : null;
        const classification = classifyLegacyDelivery({
          knownEvent: this.isKnownEvent(sourceQueue, event),
          appointmentEvent,
          sourceState: state,
          sourceQueue,
          sourceJobId: String(job.id),
          payloadJobId: payloadJobId ?? null,
          scheduleVersion,
          delivery: linkedDelivery,
        });
        rows.push({
          sourceQueue,
          sourceJobId: String(job.id),
          sourceState: state,
          event,
          classification,
          payloadDigest: this.digest(payload),
          linkedDeliveryId: linkedDelivery?.id ?? null,
          destinationQueue: appointmentEvent
            ? this.destinationFor(sourceQueue)
            : null,
        });
      }
    }
    return rows;
  }

  /**
   * Explicitly migrates one reviewed job. Call only with legacy consumers
   * stopped; source jobs are retained. Active/failed/stalled jobs and records
   * without a matching durable QUEUED delivery are recorded as quarantined.
   */
  async migrateReviewedJob(input: {
    sourceQueue: LegacyQueue;
    sourceJobId: string;
    reviewedBy: string;
    reason: string;
  }) {
    if (!input.reviewedBy.trim() || !input.reason.trim())
      throw new Error('Reviewer and migration reason are required');
    this.testFailpoint('before-discovery');
    const source =
      input.sourceQueue === EMAIL_QUEUE_NAME
        ? this.emailQueue
        : this.whatsappQueue;
    const job = await source.getJob(input.sourceJobId);
    if (!job) throw new Error('Source job not found');
    const sourceState = await job.getState();
    const payload = asRecord(job.data) ?? {};
    const event = this.eventFor(input.sourceQueue, payload);
    const destinationName = this.isAppointmentEvent(input.sourceQueue, event)
      ? this.destinationFor(input.sourceQueue)
      : null;
    const destination =
      input.sourceQueue === EMAIL_QUEUE_NAME
        ? this.appointmentEmailQueue
        : this.appointmentWhatsAppQueue;
    if (this.isKnownEvent(input.sourceQueue, event) && !destinationName) {
      return { migrated: false, classification: 'GENERAL_NOTIFICATION' };
    }
    const digest = this.digest(payload);
    const deliveryId = this.deliveryIdFor(input.sourceQueue, payload);
    const payloadJobId = this.jobIdFor(input.sourceQueue, payload);
    const scheduleVersion = scheduleVersionFromPayload(
      input.sourceQueue,
      payload,
    );
    const delivery =
      typeof deliveryId === 'string'
        ? await this.prisma.notificationDelivery.findUnique({
            where: { id: deliveryId },
          })
        : null;
    this.testFailpoint('after-discovery');
    const prior = await this.prisma.notificationQueueMigration.findUnique({
      where: {
        sourceQueue_sourceJobId: {
          sourceQueue: input.sourceQueue,
          sourceJobId: input.sourceJobId,
        },
      },
    });
    const previouslyReviewed =
      prior?.decision === 'REVIEWED_MIGRATION' &&
      prior.payloadDigest === digest &&
      prior.destinationQueue === destinationName;
    const eligible = Boolean(
      destinationName &&
      ['waiting', 'prioritized', 'delayed'].includes(sourceState) &&
      payloadJobId === input.sourceJobId &&
      scheduleVersion !== null &&
      delivery &&
      delivery.status === 'QUEUED' &&
      ((delivery.queueName === input.sourceQueue &&
        delivery.bullJobId === input.sourceJobId) ||
        (previouslyReviewed &&
          delivery.queueName === destinationName &&
          delivery.bullJobId === input.sourceJobId)),
    );
    const classifiedDelivery = classifyLegacyDelivery({
      knownEvent: this.isKnownEvent(input.sourceQueue, event),
      appointmentEvent: Boolean(destinationName),
      sourceState,
      sourceQueue: input.sourceQueue,
      sourceJobId: input.sourceJobId,
      payloadJobId: payloadJobId ?? null,
      scheduleVersion,
      delivery,
    });
    const classification = eligible ? 'SAFELY_MIGRATABLE' : classifiedDelivery;
    const decision = eligible ? 'REVIEWED_MIGRATION' : 'QUARANTINED';
    const ledger = await this.prisma.notificationQueueMigration.upsert({
      where: {
        sourceQueue_sourceJobId: {
          sourceQueue: input.sourceQueue,
          sourceJobId: input.sourceJobId,
        },
      },
      create: {
        sourceQueue: input.sourceQueue,
        sourceJobId: input.sourceJobId,
        sourceState,
        destinationQueue: eligible ? destinationName : null,
        destinationJobId: eligible ? input.sourceJobId : null,
        payloadDigest: digest,
        classification,
        decision,
        reason: `${input.reviewedBy}: ${input.reason}`,
      },
      update: {
        sourceState,
        payloadDigest: digest,
        classification,
        decision,
        reason: `${input.reviewedBy}: ${input.reason}`,
        destinationQueue: eligible ? destinationName : null,
        destinationJobId: eligible ? input.sourceJobId : null,
        migratedAt: null,
      },
    });
    if (!eligible || !destinationName || !delivery) {
      if (decision === 'QUARANTINED') this.testFailpoint('during-quarantine');
      return { migrated: false, classification, ledgerId: ledger.id };
    }
    this.testFailpoint('after-ledger-before-destination');

    // A pre-existing deterministic ID is safe to resume only when its payload
    // is byte-for-byte equivalent at the JSON value level. Never bless a
    // conflicting destination job as the migrated delivery.
    let destinationJob = await destination.getJob(input.sourceJobId);
    this.testFailpoint('after-destination-presence-check');
    if (destinationJob && this.digest(destinationJob.data) !== digest) {
      const reason =
        'Destination job ID exists with a different payload digest';
      await this.prisma.notificationQueueMigration.update({
        where: { id: ledger.id },
        data: {
          classification: 'REQUIRES_MANUAL_RECONCILIATION',
          decision: 'QUARANTINED',
          destinationQueue: null,
          destinationJobId: null,
          reason: `${input.reviewedBy}: ${reason}`,
          migratedAt: null,
        },
      });
      return {
        migrated: false,
        classification: 'REQUIRES_MANUAL_RECONCILIATION',
        ledgerId: ledger.id,
      };
    }

    // Refuse to proceed if a legacy consumer changed the source state after
    // discovery. Deployment operations must still stop legacy workers first.
    const currentSourceState = await job.getState();
    if (
      currentSourceState !== sourceState ||
      !['waiting', 'prioritized', 'delayed'].includes(currentSourceState)
    ) {
      await this.prisma.notificationQueueMigration.update({
        where: { id: ledger.id },
        data: {
          sourceState: currentSourceState,
          classification: 'REQUIRES_MANUAL_RECONCILIATION',
          decision: 'QUARANTINED',
          destinationQueue: null,
          destinationJobId: null,
          reason: `${input.reviewedBy}: source state changed during migration`,
          migratedAt: null,
        },
      });
      return {
        migrated: false,
        classification: 'REQUIRES_MANUAL_RECONCILIATION',
        ledgerId: ledger.id,
      };
    }

    await this.prisma.$transaction(async (tx) => {
      const routed = await tx.notificationDelivery.updateMany({
        where: {
          id: delivery.id,
          status: 'QUEUED',
          queueName: input.sourceQueue,
          bullJobId: input.sourceJobId,
        },
        data: { queueName: destinationName, bullJobId: input.sourceJobId },
      });
      if (!routed.count && delivery.queueName !== destinationName)
        throw new Error(
          'Authoritative delivery routing changed during migration',
        );
    });
    // Persisted routing ownership precedes enqueue, so a destination worker
    // cannot claim the job before the DB freshness check recognizes its queue.
    // A rerun after a Redis failure sees the reviewed ledger and recreates the
    // deterministic job. Source jobs are never removed here.
    if (!destinationJob) {
      const dueAt =
        sourceState === 'delayed'
          ? Number(job.timestamp) + Number(job.delay || 0)
          : Date.now();
      this.testFailpoint('before-destination-add');
      destinationJob = await destination.add(job.name, payload, {
        ...job.opts,
        jobId: input.sourceJobId,
        delay: Math.max(0, dueAt - Date.now()),
      });
      this.testFailpoint('after-destination-add');
    }
    if (
      String(destinationJob.id) !== input.sourceJobId ||
      this.digest(destinationJob.data) !== digest
    )
      throw new Error('Destination job verification failed');
    this.testFailpoint('after-destination-verification');
    await this.prisma.notificationQueueMigration.update({
      where: { id: ledger.id },
      data: {
        migratedAt: new Date(),
        destinationQueue: destinationName,
        destinationJobId: input.sourceJobId,
      },
    });
    this.testFailpoint('after-ledger-advance');
    return {
      migrated: true,
      classification,
      ledgerId: ledger.id,
      destinationQueue: destinationName,
      destinationJobId: input.sourceJobId,
    };
  }

  private eventFor(
    queue: LegacyQueue,
    data: Record<string, unknown>,
  ): string | undefined {
    const options = this.record(data.options);
    const event = queue === EMAIL_QUEUE_NAME ? options.event : data.event;
    return typeof event === 'string' ? event : undefined;
  }

  private deliveryIdFor(
    queue: LegacyQueue,
    data: Record<string, unknown>,
  ): string | undefined {
    const options = this.record(data.options);
    const id =
      queue === EMAIL_QUEUE_NAME
        ? options.notificationDeliveryId
        : data.notificationDeliveryId;
    return typeof id === 'string' ? id : undefined;
  }

  private jobIdFor(
    queue: LegacyQueue,
    data: Record<string, unknown>,
  ): string | undefined {
    const options = this.record(data.options);
    const id =
      queue === EMAIL_QUEUE_NAME ? options.idempotencyKey : data.idempotencyKey;
    return typeof id === 'string' ? id : undefined;
  }

  private record(value: unknown): Record<string, unknown> {
    return value !== null && typeof value === 'object' && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : {};
  }

  private isAppointmentEvent(queue: LegacyQueue, event?: string): boolean {
    if (!event) return false;
    return queue === EMAIL_QUEUE_NAME
      ? APPOINTMENT_EMAIL_EVENTS.has(
          event as import('../../email/constants/email.constants').EmailEvent,
        )
      : APPOINTMENT_WHATSAPP_EVENTS.has(
          event as import('../../whatsapp/constants/whatsapp.constants').WhatsAppEvent,
        );
  }

  private isKnownEvent(queue: LegacyQueue, event?: string): boolean {
    if (!event) return false;
    return queue === EMAIL_QUEUE_NAME
      ? Object.values(EmailEvent).includes(event as EmailEvent)
      : Object.values(WhatsAppEvent).includes(event as WhatsAppEvent);
  }

  /** Failpoints are only available to test processes, never production. */
  private testFailpoint(point: string): void {
    if (
      process.env.NODE_ENV === 'test' &&
      process.env.NOTIFICATION_QUEUE_MIGRATION_TEST_FAILPOINT === point
    ) {
      throw new Error(`Injected queue migration interruption at ${point}`);
    }
  }

  private destinationFor(queue: LegacyQueue) {
    return queue === EMAIL_QUEUE_NAME
      ? APPOINTMENT_EMAIL_QUEUE_NAME
      : APPOINTMENT_WHATSAPP_QUEUE_NAME;
  }

  private digest(payload: unknown): string {
    return createHash('sha256')
      .update(JSON.stringify(payload) ?? 'undefined')
      .digest('hex');
  }
}
