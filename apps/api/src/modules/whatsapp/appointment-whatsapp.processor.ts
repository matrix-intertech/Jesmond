import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { Job } from 'bullmq';
import {
  APPOINTMENT_WHATSAPP_QUEUE_NAME,
  WHATSAPP_JOB_NAME,
} from './constants/whatsapp.constants';
import { WhatsAppJobData } from './interfaces/whatsapp.interface';
import { WhatsAppService } from './whatsapp.service';

@Processor(APPOINTMENT_WHATSAPP_QUEUE_NAME)
export class AppointmentWhatsAppProcessor extends WorkerHost {
  private readonly logger = new Logger(AppointmentWhatsAppProcessor.name);

  constructor(private readonly whatsappService: WhatsAppService) {
    super();
  }

  async process(job: Job<WhatsAppJobData>): Promise<unknown> {
    if (job.name !== WHATSAPP_JOB_NAME) {
      this.logger.warn(
        `Unknown job name on appointment WhatsApp queue: ${job.name}`,
      );
      return { status: 'SKIPPED', reason: 'UNKNOWN_JOB_NAME' };
    }
    return this.whatsappService.executeDelivery(
      job.data,
      job.attemptsMade + 1,
      'appointment',
    );
  }
}
