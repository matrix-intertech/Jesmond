import { NestFactory } from '@nestjs/core';
import { NotificationQueueMigrationModule } from './notification-queue-migration.module';
import { NotificationQueueMigrationService } from './services/notification-queue-migration.service';
import { EMAIL_QUEUE_NAME } from '../email/constants/email.constants';
import { WHATSAPP_QUEUE_NAME } from '../whatsapp/constants/whatsapp.constants';

function isLegacyQueue(
  value: string | undefined,
): value is typeof EMAIL_QUEUE_NAME | typeof WHATSAPP_QUEUE_NAME {
  return value === EMAIL_QUEUE_NAME || value === WHATSAPP_QUEUE_NAME;
}

export interface NotificationMigrationTarget {
  databaseHost: string;
  databasePort: number;
  databaseName: string;
  redisHost: string;
  redisPort: number;
}

export function verifyNotificationMigrationTarget(
  env: NodeJS.ProcessEnv,
): NotificationMigrationTarget {
  if (env.NOTIFICATION_QUEUE_MIGRATION_LOCAL_ONLY !== 'true') {
    throw new Error(
      'Set NOTIFICATION_QUEUE_MIGRATION_LOCAL_ONLY=true after configuring disposable local PostgreSQL and Redis.',
    );
  }
  const databaseUrl = env.DATABASE_URL;
  if (!databaseUrl) throw new Error('DATABASE_URL is required.');
  let parsed: URL;
  try {
    parsed = new URL(databaseUrl);
  } catch {
    throw new Error('DATABASE_URL must be an explicit PostgreSQL URL.');
  }
  if (parsed.protocol !== 'postgresql:' && parsed.protocol !== 'postgres:') {
    throw new Error('DATABASE_URL must use the PostgreSQL protocol.');
  }
  const databaseHost = parsed.hostname.toLowerCase();
  const databasePort = Number(parsed.port || '5432');
  const databaseName = decodeURIComponent(parsed.pathname.replace(/^\//, ''));
  const redisHost = (env.REDIS_HOST || '').toLowerCase();
  const redisPort = Number(env.REDIS_PORT || '');

  // Migration is intentionally restricted to the named disposable rehearsal
  // target. Loopback alone is not sufficient: developer databases can also be
  // listening locally.
  if (
    databaseHost === 'localhost' &&
    databasePort === 5432 &&
    databaseName === 'jesmond2'
  ) {
    throw new Error(
      'Refusing protected database target localhost:5432/jesmond2.',
    );
  }
  if (
    databaseHost !== '127.0.0.1' ||
    databasePort !== 55433 ||
    databaseName !== 'jesmond_e2e' ||
    redisHost !== '127.0.0.1' ||
    redisPort !== 56380
  ) {
    throw new Error(
      'Unrecognized queue migration target; expected disposable PostgreSQL 127.0.0.1:55433/jesmond_e2e and Redis 127.0.0.1:56380.',
    );
  }
  return { databaseHost, databasePort, databaseName, redisHost, redisPort };
}

async function main(): Promise<void> {
  const target = verifyNotificationMigrationTarget(process.env);
  process.stdout.write(
    `Verified disposable target: ${JSON.stringify(target)}\n`,
  );
  // This utility registers queue clients only; never instantiate consumers.
  process.env.NOTIFICATION_PROCESS_MODE = 'api';
  const app = await NestFactory.createApplicationContext(
    NotificationQueueMigrationModule,
    { logger: ['error', 'warn'] },
  );
  try {
    const service = app.get(NotificationQueueMigrationService);
    const [command, sourceQueue, sourceJobId, reviewedBy, ...reasonParts] =
      process.argv.slice(2);
    if (command === 'preflight') {
      process.stdout.write(
        `${JSON.stringify(await service.assertLegacyConsumersStopped(), null, 2)}\n`,
      );
      return;
    }
    if (command === 'dry-run') {
      process.stdout.write(
        `${JSON.stringify(await service.dryRunInventory(), null, 2)}\n`,
      );
      return;
    }
    if (
      command === 'migrate' &&
      isLegacyQueue(sourceQueue) &&
      sourceJobId &&
      reviewedBy &&
      reasonParts.length
    ) {
      await service.assertLegacyConsumersStopped();
      const result = await service.migrateReviewedJob({
        sourceQueue,
        sourceJobId,
        reviewedBy,
        reason: reasonParts.join(' '),
      });
      process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
      return;
    }
    throw new Error(
      'Usage: preflight | dry-run | migrate <email-notifications|whatsapp-notifications> <job-id> <reviewer> <reason...>',
    );
  } finally {
    await app.close();
  }
}

if (require.main === module) {
  main().catch((error) => {
    process.stderr.write(
      `${error instanceof Error ? error.message : String(error)}\n`,
    );
    process.exitCode = 1;
  });
}
