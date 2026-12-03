import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { AppointmentReminderService } from '../appointments/services/appointment-reminder.service';
import { PrismaModule } from '../prisma/prisma.module';
import { AppointmentEmailProcessor } from '../email/appointment-email.processor';
import { EmailModule } from '../email/email.module';
import { NotificationsModule } from './notifications.module';
import { NotificationBullModule } from './notification-bull.module';
import { AppointmentWhatsAppProcessor } from '../whatsapp/appointment-whatsapp.processor';
import { WhatsAppModule } from '../whatsapp/whatsapp.module';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      ignoreEnvFile: process.env.NODE_ENV === 'test',
    }),
    NotificationBullModule,
    PrismaModule,
    EmailModule,
    WhatsAppModule,
    NotificationsModule,
  ],
  providers: [
    AppointmentEmailProcessor,
    AppointmentWhatsAppProcessor,
    AppointmentReminderService,
  ],
})
export class AppointmentNotificationWorkerModule {}
