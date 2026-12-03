import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { Job } from 'bullmq';
import {
  APPOINTMENT_EMAIL_QUEUE_NAME,
  EMAIL_JOB_NAME,
} from './constants/email.constants';
import { EmailJobData } from './interfaces/email.interface';
import { EmailService } from './email.service';

@Processor(APPOINTMENT_EMAIL_QUEUE_NAME)
export class AppointmentEmailProcessor extends WorkerHost {
  private readonly logger = new Logger(AppointmentEmailProcessor.name);

  constructor(private readonly emailService: EmailService) {
    super();
  }

  async process(job: Job<EmailJobData>): Promise<unknown> {
    if (job.name !== EMAIL_JOB_NAME) {
      this.logger.warn(
        `Unknown job name on appointment email queue: ${job.name}`,
      );
      return { status: 'SKIPPED', reason: 'UNKNOWN_JOB_NAME' };
    }
    const attemptNumber = job.attemptsMade + 1;
    const maxAttempts =
      typeof job.opts?.attempts === 'number' && job.opts.attempts > 0
        ? job.opts.attempts
        : 3;
    return this.emailService.executeAppointmentQueuedEmail(
      job.data,
      attemptNumber,
      maxAttempts,
    );
  }
}
