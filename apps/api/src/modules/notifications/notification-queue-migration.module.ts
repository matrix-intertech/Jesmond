import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { BullModule } from '@nestjs/bullmq';
import { EmailModule } from '../email/email.module';
import { PrismaModule } from '../prisma/prisma.module';
import { WhatsAppModule } from '../whatsapp/whatsapp.module';
import { NotificationBullModule } from './notification-bull.module';
import { NotificationQueueMigrationService } from './services/notification-queue-migration.service';
import {
  APPOINTMENT_EMAIL_QUEUE_NAME,
  EMAIL_QUEUE_NAME,
} from '../email/constants/email.constants';
import {
  APPOINTMENT_WHATSAPP_QUEUE_NAME,
  WHATSAPP_QUEUE_NAME,
} from '../whatsapp/constants/whatsapp.constants';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true, ignoreEnvFile: true }),
    NotificationBullModule,
    BullModule.registerQueue(
      { name: EMAIL_QUEUE_NAME },
      { name: WHATSAPP_QUEUE_NAME },
      { name: APPOINTMENT_EMAIL_QUEUE_NAME },
      { name: APPOINTMENT_WHATSAPP_QUEUE_NAME },
    ),
    PrismaModule,
    EmailModule,
    WhatsAppModule,
  ],
  providers: [NotificationQueueMigrationService],
  exports: [NotificationQueueMigrationService],
})
export class NotificationQueueMigrationModule {}
