import { EmailProcessor } from './email.processor';
import { AppointmentEmailProcessor } from './appointment-email.processor';
import {
  APPOINTMENT_EMAIL_QUEUE_NAME,
  EmailEvent,
  EMAIL_JOB_NAME,
} from './constants/email.constants';
import { EmailService } from './email.service';
import { EmailJobData, SendEmailResult } from './interfaces/email.interface';
import { NodemailerProvider } from './providers/nodemailer.provider';
import { EmailTemplateService } from './services/email-template.service';
import { EmailLogService } from './services/email-log.service';
import { PrismaService } from '../prisma/prisma.service';
import { Prisma } from '@prisma/client';
import {
  AppointmentStatus,
  DeliveryStatus,
  EmailNotificationStatus,
} from '@prisma/client';
import { Job } from 'bullmq';
import type * as nodemailer from 'nodemailer';

describe('EmailProcessor queue isolation', () => {
  it('suppresses an appointment event found on the general email queue', async () => {
    const executeQueuedEmail = jest
      .fn<Promise<SendEmailResult>, [EmailJobData]>()
      .mockResolvedValue({
        success: false,
        status: 'SKIPPED',
        skippedReason: 'MISROUTED_APPOINTMENT_EVENT',
      });
    const processor = new EmailProcessor({
      executeQueuedEmail,
    } as unknown as EmailService);
    const data: EmailJobData = {
      options: {
        event: EmailEvent.APPOINTMENT_REMINDER,
        recipient: '',
        variables: {},
      },
      logId: 'log-1',
      attempt: 1,
    };
    const result = (await processor.process({
      id: 'misrouted-appointment',
      name: EMAIL_JOB_NAME,
      attemptsMade: 0,
      data,
    } as Job<EmailJobData>)) as SendEmailResult;

    expect(result).toEqual({
      success: false,
      status: 'SKIPPED',
      skippedReason: 'MISROUTED_APPOINTMENT_EVENT',
    });
    expect(executeQueuedEmail).toHaveBeenCalledWith(data);
  });
});

describe('AppointmentEmailProcessor & EmailService SMTP retry behavior', () => {
  type ClaimUpdate = {
    where: {
      id?: string;
      status?: string;
      claimToken?: string | null;
      queueName?: string;
      bullJobId?: string;
    };
    data: {
      status?: string;
      claimToken?: string | null;
      failureReason?: string | null;
      providerMessageId?: string | null;
      handedOffAt?: Date;
      sentAt?: Date;
    };
  };

  function createHarness() {
    let deliveryStatus: string = DeliveryStatus.QUEUED;
    let claimToken: string | null = null;
    let logStatus: string = EmailNotificationStatus.QUEUED;
    let logClaimToken: string | null = null;
    const deliveryUpdateMany = jest.fn<
      Promise<{ count: number }>,
      [ClaimUpdate]
    >(({ where, data }) => {
      if (where.status && where.status !== deliveryStatus)
        return Promise.resolve({ count: 0 });
      if ('claimToken' in where && where.claimToken !== claimToken)
        return Promise.resolve({ count: 0 });
      if (data.status) deliveryStatus = data.status;
      if ('claimToken' in data) claimToken = data.claimToken;
      return Promise.resolve({ count: 1 });
    });
    const emailLogUpdateMany = jest.fn<
      Promise<{ count: number }>,
      [ClaimUpdate]
    >(({ where, data }) => {
      if (where.status && where.status !== logStatus)
        return Promise.resolve({ count: 0 });
      if ('claimToken' in where && where.claimToken !== logClaimToken)
        return Promise.resolve({ count: 0 });
      if (data.status) logStatus = data.status;
      if ('claimToken' in data) logClaimToken = data.claimToken ?? null;
      return Promise.resolve({ count: 1 });
    });

    const transaction = jest.fn<
      Promise<unknown>,
      [
        (
          callback: (tx: Prisma.TransactionClient) => Promise<unknown>,
        ) => Promise<unknown>,
      ]
    >();
    const prismaMock = {
      appointment: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'appt-1',
          organizationId: 'org-1',
          status: AppointmentStatus.CONFIRMED,
          deletedAt: null,
          scheduleVersion: 1,
          customer: { id: 'cust-1', email: 'cust@example.com' },
          staff: { user: { id: 'staff-1', email: 'staff@example.com' } },
        }),
      },
      notificationDelivery: { updateMany: deliveryUpdateMany },
      emailNotificationLog: { updateMany: emailLogUpdateMany },
      $executeRaw: jest.fn().mockResolvedValue(1),
      $transaction: transaction,
    };
    const prisma = prismaMock as unknown as PrismaService;
    transaction.mockImplementation((callback) =>
      callback(prisma as unknown as Prisma.TransactionClient),
    );

    const mailerProvider = new NodemailerProvider();
    const sendMail = jest.fn();
    mailerProvider.setTransporter({
      sendMail,
    } as unknown as nodemailer.Transporter);

    const logService = {
      updateSuccess: jest.fn().mockResolvedValue({}),
      updateFailure: jest.fn().mockResolvedValue({}),
      updateSkipped: jest.fn().mockResolvedValue({}),
    } as unknown as EmailLogService;

    const templateService = {
      render: jest.fn().mockReturnValue({
        subject: 'Confirmed',
        text: 'Confirmed',
        html: '<p>Confirmed</p>',
      }),
    } as unknown as EmailTemplateService;

    const emailService = new EmailService(
      prisma,
      templateService,
      logService,
      mailerProvider,
    );
    const processor = new AppointmentEmailProcessor(emailService);

    const jobData: EmailJobData = {
      options: {
        event: EmailEvent.APPOINTMENT_CONFIRMED,
        recipient: 'cust@example.com',
        userId: 'cust-1',
        relatedEntityId: 'appt-1',
        idempotencyKey: 'appointment_email_del-1',
        notificationDeliveryId: 'del-1',
        metadata: { scheduleVersion: 1 },
        variables: {},
      },
      logId: 'log-1',
      attempt: 1,
    };

    const makeJob = (attemptsMade: number): Job<EmailJobData> =>
      ({
        id: 'appointment_email_del-1',
        name: EMAIL_JOB_NAME,
        attemptsMade,
        opts: { attempts: 3 },
        data: jobData,
      }) as unknown as Job<EmailJobData>;

    return {
      processor,
      sendMail,
      prisma,
      makeJob,
      getDeliveryStatus: () => deliveryStatus,
      getLogStatus: () => logStatus,
      deliveryUpdateMany,
      emailLogUpdateMany,
    };
  }

  it('requeues delivery and throws for BullMQ retry on SMTP 421', async () => {
    const { processor, sendMail, makeJob, getDeliveryStatus } = createHarness();
    const err421 = Object.assign(new Error('421 Service not available'), {
      responseCode: 421,
    });
    sendMail.mockRejectedValueOnce(err421);

    await expect(processor.process(makeJob(0))).rejects.toThrow(
      '421 Service not available',
    );
    expect(getDeliveryStatus()).toBe(DeliveryStatus.QUEUED);
  });

  it('requeues delivery and succeeds on retry after SMTP 450', async () => {
    const { processor, sendMail, makeJob, getDeliveryStatus, getLogStatus } =
      createHarness();
    const err450 = Object.assign(new Error('450 Mailbox busy'), {
      responseCode: 450,
    });
    sendMail
      .mockRejectedValueOnce(err450)
      .mockResolvedValueOnce({ messageId: 'msg-ok-2' });

    await expect(processor.process(makeJob(0))).rejects.toThrow(
      '450 Mailbox busy',
    );
    expect(getDeliveryStatus()).toBe(DeliveryStatus.QUEUED);

    const retryResult = (await processor.process(
      makeJob(1),
    )) as SendEmailResult;
    expect(retryResult.success).toBe(true);
    expect(retryResult.status).toBe(EmailNotificationStatus.SENT);
    expect(getDeliveryStatus()).toBe(DeliveryStatus.SENT);
    expect(getLogStatus()).toBe(EmailNotificationStatus.SENT);
  });

  it('marks delivery FAILED without retrying on permanent SMTP 5xx rejection', async () => {
    const { processor, sendMail, makeJob, getDeliveryStatus, getLogStatus } =
      createHarness();
    const err550 = Object.assign(new Error('550 User unknown'), {
      responseCode: 550,
    });
    sendMail.mockRejectedValueOnce(err550);

    const result = (await processor.process(makeJob(0))) as SendEmailResult;
    expect(result.success).toBe(false);
    expect(getDeliveryStatus()).toBe(DeliveryStatus.FAILED);
    expect(getLogStatus()).toBe(EmailNotificationStatus.FAILED);
  });

  it('marks delivery FAILED when retryable SMTP attempts are exhausted', async () => {
    const { processor, sendMail, makeJob, getDeliveryStatus, getLogStatus } =
      createHarness();
    const err421 = Object.assign(new Error('421 Try again later'), {
      responseCode: 421,
    });
    sendMail.mockRejectedValueOnce(err421);

    const result = (await processor.process(makeJob(2))) as SendEmailResult;
    expect(result.success).toBe(false);
    expect(getDeliveryStatus()).toBe(DeliveryStatus.FAILED);
    expect(getLogStatus()).toBe(EmailNotificationStatus.FAILED);
  });

  it('marks delivery UNCERTAIN and does not retry on provider timeout', async () => {
    const {
      processor,
      sendMail,
      makeJob,
      getDeliveryStatus,
      emailLogUpdateMany,
    } = createHarness();
    sendMail.mockRejectedValueOnce(new Error('ETIMEDOUT'));

    const result = (await processor.process(makeJob(0))) as SendEmailResult;
    expect(result.success).toBe(false);
    expect(getDeliveryStatus()).toBe(DeliveryStatus.UNCERTAIN);
    const completion = emailLogUpdateMany.mock.calls
      .map(([args]) => args)
      .find(({ data }) => data.status === EmailNotificationStatus.UNCERTAIN);
    expect(completion?.where).toMatchObject({
      id: 'log-1',
      status: EmailNotificationStatus.PENDING,
    });
    expect(typeof completion?.where.claimToken).toBe('string');
    expect(completion?.data).toMatchObject({
      failureReason: 'PROVIDER_OUTCOME_UNKNOWN',
      claimToken: null,
    });
  });

  it('blocks duplicate delivery once queueName/status is already claimed', async () => {
    const { processor, sendMail, makeJob, deliveryUpdateMany } =
      createHarness();
    sendMail.mockResolvedValueOnce({ messageId: 'msg-1' });
    await processor.process(makeJob(0));

    const duplicate = (await processor.process(makeJob(0))) as SendEmailResult;
    expect(duplicate.skippedReason).toBe('DELIVERY_ALREADY_CLAIMED_OR_STALE');
    expect(sendMail).toHaveBeenCalledTimes(1);
    expect(
      deliveryUpdateMany.mock.calls.some(
        ([args]) => args.where.queueName === APPOINTMENT_EMAIL_QUEUE_NAME,
      ),
    ).toBe(true);
  });
});
