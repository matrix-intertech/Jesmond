import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { PrismaModule } from '../prisma/prisma.module';
import { EmailModule } from '../email/email.module';
import { EmailProcessor } from '../email/email.processor';
import { WhatsAppModule } from '../whatsapp/whatsapp.module';
import { WhatsAppProcessor } from '../whatsapp/whatsapp.processor';
import { NotificationBullModule } from './notification-bull.module';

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
  ],
  providers: [EmailProcessor, WhatsAppProcessor],
})
export class GeneralNotificationWorkerModule {}
