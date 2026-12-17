import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { ScheduleModule } from '@nestjs/schedule';
import { LoggerModule } from 'nestjs-pino';
import { TerminusModule } from '@nestjs/terminus';
// BullMQ requires configuration, we'll import it but set it up minimally
import { BullModule } from '@nestjs/bullmq';
import { PropertiesModule } from './modules/properties/properties.module';
import { PrismaModule } from './modules/prisma/prisma.module';
import { AuthModule } from './modules/auth/auth.module';
import { LocationsModule } from './modules/locations/locations.module';
import { AdminModule } from './modules/admin/admin.module';
import { StudentActionsModule } from './modules/student-actions/student-actions.module';
import { ApplicationsModule } from './modules/applications/applications.module';
import { LocationModule } from './modules/location/location.module';
import { PaymentsModule } from './modules/payments/payments.module';
import { SettingsModule } from './modules/settings/settings.module';
import { RetailModule } from './modules/retail/retail.module';
import { ChatModule } from './modules/chat/chat.module';
import { LeadsModule } from './modules/leads/leads.module';
import { OrganizationsModule } from './modules/organizations/organizations.module';
import { AppController } from './app.controller';
import { AppService } from './app.service';

import { RedisModule } from './modules/redis/redis.module';
import { FoodModule } from './modules/food/food.module';
import { AppointmentsModule } from './modules/appointments/appointments.module';
import { WhatsAppModule } from './modules/whatsapp/whatsapp.module';
import { EmailModule } from './modules/email/email.module';
import { CredentialsModule } from './modules/credentials/credentials.module';
import { BusinessNameRequestsModule } from './modules/business-name-requests/business-name-requests.module';
import { CustomerAddressesModule } from './modules/customer-addresses/customer-addresses.module';
import { NotificationsModule } from './modules/notifications/notifications.module';
import { notificationBullOptions } from './modules/notifications/notification-process-mode';
import { OnboardingModule } from './modules/onboarding/onboarding.module';
import { VendorModule } from './modules/vendor/vendor.module';
import { BuyerModule } from './modules/buyer/buyer.module';
import { BugReportsModule } from './modules/bug-reports/bug-reports.module';
import { SubscriptionsModule } from './modules/subscriptions/subscriptions.module';

export const PINO_HTTP_REDACT_PATHS = [
  'req.headers.authorization',
  'req.headers.cookie',
  'req.headers["set-cookie"]',
  'req.headers["proxy-authorization"]',
  'req.headers["x-api-key"]',
  'res.headers["set-cookie"]',
];

export function createPinoHttpConfig(nodeEnv = process.env.NODE_ENV) {
  return {
    redact: {
      paths: PINO_HTTP_REDACT_PATHS,
      censor: '[REDACTED]',
    },
    transport:
      nodeEnv !== 'production'
        ? {
            target: 'pino-pretty',
            options: {
              singleLine: true,
            },
          }
        : undefined,
  };
}

@Module({
  imports: [
    PrismaModule,
    RedisModule,
    LocationModule,
    // 1. Configuration Module (Global)
    ConfigModule.forRoot({
      isGlobal: true,
      ignoreEnvFile: process.env.NODE_ENV === 'test',
      // We will plug Zod validation here later
    }),

    // 2. Logging Module (Pino)
    LoggerModule.forRoot({
      pinoHttp: createPinoHttpConfig(),
    }),

    ScheduleModule.forRoot(),

    // 3. Health Checks
    TerminusModule,

    // 4. Background Jobs (Redis required)
    BullModule.forRoot(notificationBullOptions()),

    // 5. Feature Modules
    LocationsModule,
    PropertiesModule,
    AdminModule,
    AuthModule,
    StudentActionsModule,
    ApplicationsModule,
    PaymentsModule,
    SettingsModule,
    RetailModule,
    FoodModule,
    ChatModule,
    LeadsModule,
    OrganizationsModule,
    AppointmentsModule,
    WhatsAppModule,
    EmailModule,
    CredentialsModule,
    BusinessNameRequestsModule,
    SubscriptionsModule,
    CustomerAddressesModule,
    NotificationsModule,
    OnboardingModule,
    VendorModule,
    BuyerModule,
    BugReportsModule,
  ],
  controllers: [AppController],
  providers: [AppService],
})
export class AppModule {}
