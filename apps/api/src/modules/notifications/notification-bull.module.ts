import { Global, Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { notificationBullOptions } from './notification-process-mode';

@Global()
@Module({
  imports: [BullModule.forRoot(notificationBullOptions())],
  exports: [BullModule],
})
export class NotificationBullModule {}
