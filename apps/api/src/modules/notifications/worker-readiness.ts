import { Queue } from 'bullmq';
import { PrismaClient } from '@prisma/client';
import Redis from 'ioredis';
import {
  APPOINTMENT_EMAIL_QUEUE_NAME,
  EMAIL_QUEUE_NAME,
} from '../email/constants/email.constants';
import {
  APPOINTMENT_WHATSAPP_QUEUE_NAME,
  WHATSAPP_QUEUE_NAME,
} from '../whatsapp/constants/whatsapp.constants';
import {
  notificationProcessMode,
  notificationBullPrefix,
  notificationBullQueueOptions,
  type NotificationBullQueueOptions,
  type NotificationProcessMode,
} from './notification-process-mode';

export const NOTIFICATION_QUEUES_BY_MODE: Record<
  NotificationProcessMode,
  readonly string[]
> = {
  api: [],
  'general-worker': [EMAIL_QUEUE_NAME, WHATSAPP_QUEUE_NAME],
  'appointment-worker': [
    APPOINTMENT_EMAIL_QUEUE_NAME,
    APPOINTMENT_WHATSAPP_QUEUE_NAME,
  ],
  combined: [
    EMAIL_QUEUE_NAME,
    WHATSAPP_QUEUE_NAME,
    APPOINTMENT_EMAIL_QUEUE_NAME,
    APPOINTMENT_WHATSAPP_QUEUE_NAME,
  ],
};

export interface WorkerReadinessDependencies {
  checkDatabase(): Promise<unknown>;
  checkRedis(): Promise<unknown>;
  getWorkers(queueName: string, prefix: string): Promise<readonly unknown[]>;
}

/** Create direct BullMQ clients with the same namespace as Nest's root config. */
export function createReadinessQueueClients(
  queueNames: readonly string[],
  options: NotificationBullQueueOptions,
): Queue[] {
  return queueNames.map((name) => new Queue(name, { ...options }));
}

/**
 * Docker readiness requires database and Redis connectivity, plus an actual
 * BullMQ worker registration for every queue owned by a worker process. It
 * does not claim that a job has been delivered; operators verify consumption
 * through queue and delivery records separately.
 */
export async function checkWorkerReadiness(
  mode: NotificationProcessMode,
  dependencies: WorkerReadinessDependencies,
  prefix: string = notificationBullPrefix(),
): Promise<{
  mode: NotificationProcessMode;
  queues: string[];
  prefix: string;
}> {
  const queues = NOTIFICATION_QUEUES_BY_MODE[mode];

  try {
    await dependencies.checkDatabase();
  } catch {
    throw new Error('PostgreSQL readiness query failed');
  }
  try {
    await dependencies.checkRedis();
  } catch {
    throw new Error('Redis readiness ping failed');
  }

  for (const queueName of queues) {
    let workers: readonly unknown[];
    try {
      workers = await dependencies.getWorkers(queueName, prefix);
    } catch {
      throw new Error(`Redis worker lookup failed for ${queueName}`);
    }
    if (workers.length === 0) {
      throw new Error(`No registered consumer for ${queueName}`);
    }
  }

  return { mode, queues: [...queues], prefix };
}

async function runReadinessCheck(): Promise<void> {
  const mode = notificationProcessMode();
  const queues = NOTIFICATION_QUEUES_BY_MODE[mode];

  const connection = {
    host: process.env.REDIS_HOST || 'localhost',
    port: Number.parseInt(process.env.REDIS_PORT || '6379', 10),
    maxRetriesPerRequest: null,
  };
  const queueOptions = notificationBullQueueOptions(connection);
  const prefix = queueOptions.prefix;
  const queueClients = createReadinessQueueClients(queues, queueOptions);
  const prisma = new PrismaClient();
  const redis = new Redis({
    ...connection,
    maxRetriesPerRequest: 1,
    retryStrategy: () => null,
    connectTimeout: 5000,
  });

  try {
    const result = await checkWorkerReadiness(
      mode,
      {
        checkDatabase: () => prisma.$queryRaw`SELECT 1`,
        checkRedis: () => redis.ping(),
        getWorkers: async (queueName, requestedPrefix) => {
          if (requestedPrefix !== prefix) return [];
          const queue = queueClients.find(
            (client) => client.name === queueName,
          );
          return queue ? queue.getWorkers() : [];
        },
      },
      prefix,
    );
    console.log(
      `ready mode=${result.mode} prefix=${result.prefix} dependencies=postgres,redis registeredQueues=${result.queues.join(',') || 'none'}`,
    );
  } catch (error) {
    const reason =
      error instanceof Error ? error.message : 'Unknown readiness failure';
    console.error(`process readiness failed: ${reason}`);
    process.exitCode = 1;
  } finally {
    await Promise.allSettled([
      prisma.$disconnect(),
      redis.quit(),
      ...queueClients.map((queue) => queue.close()),
    ]);
  }
}

if (require.main === module) {
  void runReadinessCheck();
}
