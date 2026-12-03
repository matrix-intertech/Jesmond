import { BullModule, BullRegistrar } from '@nestjs/bullmq';
import { MODULE_METADATA } from '@nestjs/common/constants';
import { Controller, Get } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppointmentReminderService } from '../appointments/services/appointment-reminder.service';
import { EmailService } from '../email/email.service';
import { PrismaService } from '../prisma/prisma.service';
import { WhatsAppService } from '../whatsapp/whatsapp.service';
import {
  DEFAULT_BULLMQ_PREFIX,
  notificationBullOptions,
  notificationBullPrefix,
  notificationBullQueueOptions,
  notificationProcessMode,
} from './notification-process-mode';
import { NotificationOutboxService } from './services/notification-outbox.service';
import { GeneralNotificationWorkerModule } from './general-notification-worker.module';
import { AppointmentNotificationWorkerModule } from './appointment-notification-worker.module';
import { NotificationBullModule } from './notification-bull.module';
import { NotificationQueueMigrationModule } from './notification-queue-migration.module';
import { EmailProcessor } from '../email/email.processor';
import { AppointmentEmailProcessor } from '../email/appointment-email.processor';
import { WhatsAppProcessor } from '../whatsapp/whatsapp.processor';
import { AppointmentWhatsAppProcessor } from '../whatsapp/appointment-whatsapp.processor';

@Controller()
class TestController {
  @Get('health')
  health() {
    return { status: 'ok' };
  }
}

describe('Notification process roles', () => {
  const originalMode = process.env.NOTIFICATION_PROCESS_MODE;
  const originalNodeEnv = process.env.NODE_ENV;
  const originalBullmqPrefix = process.env.BULLMQ_PREFIX;

  afterEach(() => {
    if (originalMode === undefined)
      delete process.env.NOTIFICATION_PROCESS_MODE;
    else process.env.NOTIFICATION_PROCESS_MODE = originalMode;
    if (originalNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = originalNodeEnv;
    if (originalBullmqPrefix === undefined) delete process.env.BULLMQ_PREFIX;
    else process.env.BULLMQ_PREFIX = originalBullmqPrefix;
    jest.restoreAllMocks();
  });

  it('preserves the existing BullMQ namespace unless explicitly configured', () => {
    delete process.env.BULLMQ_PREFIX;
    expect(notificationBullPrefix()).toBe(DEFAULT_BULLMQ_PREFIX);
    expect(notificationBullOptions().prefix).toBe(DEFAULT_BULLMQ_PREFIX);

    const prefix = 'jesmond-rehearsal-96m';
    process.env.BULLMQ_PREFIX = prefix;
    for (const mode of [
      'api',
      'general-worker',
      'appointment-worker',
      'combined',
    ] as const) {
      process.env.NOTIFICATION_PROCESS_MODE = mode;
      expect(notificationBullOptions().prefix).toBe(prefix);
    }
    expect(
      notificationBullQueueOptions({ host: 'redis.test', port: 6379 }).prefix,
    ).toBe(prefix);
  });

  it.each(['', ' bull', 'bull:', 'with spaces', `${'a'.repeat(65)}`])(
    'rejects unsafe BULLMQ_PREFIX values (%j)',
    (prefix) => {
      expect(() => notificationBullPrefix({ BULLMQ_PREFIX: prefix })).toThrow(
        'BULLMQ_PREFIX must be 1-64 characters',
      );
      expect(() =>
        notificationBullQueueOptions(
          { host: 'redis.test', port: 6379 },
          { BULLMQ_PREFIX: prefix },
        ),
      ).toThrow('BULLMQ_PREFIX must be 1-64 characters');
    },
  );

  it('registers only general processors in the general worker module', () => {
    const providers = Reflect.getMetadata(
      MODULE_METADATA.PROVIDERS,
      GeneralNotificationWorkerModule,
    ) as unknown[];
    expect(providers).toEqual([EmailProcessor, WhatsAppProcessor]);
    expect(providers).not.toContain(AppointmentEmailProcessor);
    expect(providers).not.toContain(AppointmentWhatsAppProcessor);
  });

  it('uses the shared BullMQ root configuration for migration queue clients', () => {
    const imports = Reflect.getMetadata(
      MODULE_METADATA.IMPORTS,
      NotificationQueueMigrationModule,
    ) as unknown[];
    expect(imports).toContain(NotificationBullModule);
  });

  it('registers only appointment processors and timers in the appointment worker module', () => {
    const providers = Reflect.getMetadata(
      MODULE_METADATA.PROVIDERS,
      AppointmentNotificationWorkerModule,
    ) as unknown[];
    expect(providers).toEqual(
      expect.arrayContaining([
        AppointmentEmailProcessor,
        AppointmentWhatsAppProcessor,
        AppointmentReminderService,
      ]),
    );
    expect(providers).not.toContain(EmailProcessor);
    expect(providers).not.toContain(WhatsAppProcessor);
  });

  it('defaults production to API-only and rejects an invalid role', () => {
    delete process.env.NOTIFICATION_PROCESS_MODE;
    process.env.NODE_ENV = 'production';
    expect(notificationProcessMode()).toBe('api');
    process.env.NOTIFICATION_PROCESS_MODE = 'workers';
    expect(notificationProcessMode).toThrow();
  });

  it.each(['api', 'general-worker', 'appointment-worker', 'combined'] as const)(
    'uses the %s mode for registration and reminder timers',
    async (mode) => {
      process.env.NOTIFICATION_PROCESS_MODE = mode;
      const fixture = await Test.createTestingModule({
        imports: [
          BullModule.forRoot(notificationBullOptions()),
          BullModule.registerQueue(),
        ],
        controllers: [TestController],
        providers: [
          AppointmentReminderService,
          NotificationOutboxService,
          { provide: EmailService, useValue: {} },
          { provide: WhatsAppService, useValue: {} },
          { provide: PrismaService, useValue: {} },
        ],
      }).compile();
      const app = fixture.createNestApplication();
      // Observe real registrar activation without opening Redis connections.
      const register = jest
        .spyOn(app.get(BullRegistrar), 'register')
        .mockImplementation(() => undefined);
      const timers = jest.spyOn(global, 'setInterval');
      const clearTimers = jest.spyOn(global, 'clearInterval');
      try {
        await app.init();
        if (mode === 'api') {
          expect(register).not.toHaveBeenCalled();
          expect(timers).not.toHaveBeenCalled();
          await request(app.getHttpServer() as import('node:http').Server)
            .get('/health')
            .expect(200, { status: 'ok' });
        } else {
          expect(register).toHaveBeenCalledTimes(1);
          expect(timers).toHaveBeenCalledTimes(
            mode === 'appointment-worker' || mode === 'combined' ? 3 : 0,
          );
        }
      } finally {
        await app.close();
      }
      expect(clearTimers).toHaveBeenCalledTimes(
        mode === 'appointment-worker' || mode === 'combined' ? 3 : 0,
      );
    },
  );
});
