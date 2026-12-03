import type { BullRootModuleOptions } from '@nestjs/bullmq';

export const DEFAULT_BULLMQ_PREFIX = 'bull';
const BULLMQ_PREFIX_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;

export type NotificationProcessMode =
  'api' | 'general-worker' | 'appointment-worker' | 'combined';

export type NotificationBullQueueOptions = Pick<
  BullRootModuleOptions,
  'connection'
> & { prefix: string };

export function notificationProcessMode(): NotificationProcessMode {
  const mode = process.env.NOTIFICATION_PROCESS_MODE;
  if (mode === undefined) {
    return process.env.NODE_ENV === 'production' ? 'api' : 'combined';
  }
  if (mode === 'worker') return 'combined';
  if (
    mode === 'api' ||
    mode === 'general-worker' ||
    mode === 'appointment-worker' ||
    mode === 'combined'
  )
    return mode;
  throw new Error(
    'NOTIFICATION_PROCESS_MODE must be api, general-worker, appointment-worker, or combined',
  );
}

/**
 * Resolve one BullMQ namespace for API producers, worker consumers, readiness,
 * and migration queue clients. The default preserves the existing `bull:` keys.
 */
export function notificationBullPrefix(
  env: NodeJS.ProcessEnv = process.env,
): string {
  const prefix = env.BULLMQ_PREFIX ?? DEFAULT_BULLMQ_PREFIX;
  if (!BULLMQ_PREFIX_PATTERN.test(prefix)) {
    throw new Error(
      'BULLMQ_PREFIX must be 1-64 characters, start with a letter or digit, and contain only letters, digits, hyphens, or underscores.',
    );
  }
  return prefix;
}

export function notificationBullQueueOptions(
  connection: BullRootModuleOptions['connection'],
  env: NodeJS.ProcessEnv = process.env,
): NotificationBullQueueOptions {
  return { connection, prefix: notificationBullPrefix(env) };
}

export function notificationBullOptions(): BullRootModuleOptions {
  return {
    extraOptions: { manualRegistration: notificationProcessMode() === 'api' },
    ...notificationBullQueueOptions({
      host: process.env.REDIS_HOST || 'localhost',
      port: parseInt(process.env.REDIS_PORT || '6379', 10),
      maxRetriesPerRequest: null,
      retryStrategy: (times) => {
        if (process.env.NODE_ENV === 'test' || times > 3) return null;
        return Math.min(times * 200, 1000);
      },
    }),
  };
}
