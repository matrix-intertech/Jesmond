import { Module } from '@nestjs/common';
import { GeneralNotificationWorkerModule } from './general-notification-worker.module';
import { AppointmentNotificationWorkerModule } from './appointment-notification-worker.module';

@Module({
  imports: [
    GeneralNotificationWorkerModule,
    AppointmentNotificationWorkerModule,
  ],
})
export class NotificationWorkerModule {}
