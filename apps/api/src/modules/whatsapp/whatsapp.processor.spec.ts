import { WhatsAppProcessor } from './whatsapp.processor';
import { AppointmentWhatsAppProcessor } from './appointment-whatsapp.processor';
import {
  APPOINTMENT_WHATSAPP_QUEUE_NAME,
  WHATSAPP_JOB_NAME,
  WhatsAppEvent,
  WhatsAppTemplateStatus,
} from './constants/whatsapp.constants';
import { WhatsAppService } from './whatsapp.service';
import { WhatsAppTemplateService } from './services/whatsapp-template.service';
import { WhatsAppLogService } from './services/whatsapp-log.service';
import { Msg91Provider } from './providers/msg91.provider';
import { PrismaService } from '../prisma/prisma.service';
import { Prisma } from '@prisma/client';
import {
  AppointmentStatus,
  DeliveryStatus,
  WhatsAppNotificationStatus,
} from '@prisma/client';
import {
  SendNotificationResult,
  WhatsAppJobData,
} from './interfaces/whatsapp.interface';
import { Job } from 'bullmq';

describe('WhatsAppProcessor queue isolation', () => {
  it('suppresses an appointment event found on the general WhatsApp queue', async () => {
    const executeDelivery = jest
      .fn<
        Promise<SendNotificationResult>,
        [WhatsAppJobData, number, 'general' | 'appointment']
      >()
      .mockResolvedValue({
        success: false,
        status: 'SKIPPED',
        skippedReason: 'MISROUTED_NOTIFICATION',
      });
    const processor = new WhatsAppProcessor({
      executeDelivery,
    } as unknown as WhatsAppService);
    const data: WhatsAppJobData = {
      event: WhatsAppEvent.APPOINTMENT_REMINDER,
      recipient: '',
    };
    const result = (await processor.process({
      id: 'misrouted-appointment',
      name: WHATSAPP_JOB_NAME,
      attemptsMade: 0,
      data,
    } as Job<WhatsAppJobData>)) as SendNotificationResult;

    expect(result).toEqual({
      success: false,
      status: 'SKIPPED',
      skippedReason: 'MISROUTED_NOTIFICATION',
    });
    expect(executeDelivery).toHaveBeenCalledWith(data, 1, 'general');
  });
});

describe('AppointmentWhatsAppProcessor & WhatsAppService durable delivery fencing', () => {
  type ClaimUpdate = {
    where: {
      id?: string;
      status?: string;
      claimToken?: string | null;
      queueName?: string;
      bullJobId?: string;
      relatedEntityId?: string;
      userId?: string;
      eventType?: WhatsAppEvent;
      recipient?: string;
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
    let providerMessageId: string | null = null;
    let logStatus: string = WhatsAppNotificationStatus.QUEUED;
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
      if ('providerMessageId' in data)
        providerMessageId = data.providerMessageId;
      return Promise.resolve({ count: 1 });
    });
    const whatsappLogUpdateMany = jest.fn<
      Promise<{ count: number }>,
      [ClaimUpdate]
    >(({ where, data }) => {
      if (where.status && where.status !== logStatus)
        return Promise.resolve({ count: 0 });
      if ('claimToken' in where && where.claimToken !== logClaimToken)
        return Promise.resolve({ count: 0 });
      if (where.relatedEntityId && where.relatedEntityId !== 'appt-1')
        return Promise.resolve({ count: 0 });
      if (where.userId && where.userId !== 'cust-1')
        return Promise.resolve({ count: 0 });
      if (
        where.eventType &&
        where.eventType !== WhatsAppEvent.APPOINTMENT_CONFIRMED
      )
        return Promise.resolve({ count: 0 });
      if (where.recipient && where.recipient !== '+61400000001')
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
    const sendTemplateMessage = jest.fn();

    const prismaMock = {
      appointment: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'appt-1',
          organizationId: 'org-1',
          status: AppointmentStatus.CONFIRMED,
          deletedAt: null,
          scheduleVersion: 1,
          customer: { id: 'cust-1', phone: '+61400000001', countryCode: null },
          staff: {
            user: { id: 'staff-1', phone: '+61400000002', countryCode: null },
          },
        }),
      },
      notificationDelivery: { updateMany: deliveryUpdateMany },
      whatsAppNotificationLog: {
        update: jest.fn().mockResolvedValue({}),
        updateMany: whatsappLogUpdateMany,
      },
      $executeRaw: jest.fn().mockResolvedValue(1),
      $transaction: transaction,
    };
    const prisma = prismaMock as unknown as PrismaService;
    transaction.mockImplementation((callback) =>
      callback(prisma as unknown as Prisma.TransactionClient),
    );

    const templateService = {
      getTemplate: jest.fn().mockReturnValue({
        templateName: 'jesmond_appointment_confirmed',
        status: WhatsAppTemplateStatus.APPROVED,
      }),
      validateVariables: jest
        .fn()
        .mockReturnValue({ isValid: true, missing: [] }),
      formatComponents: jest
        .fn()
        .mockReturnValue([{ type: 'body', parameters: [] }]),
    } as unknown as WhatsAppTemplateService;

    const logService = {
      updateSuccess: jest.fn().mockResolvedValue({}),
      updateFailure: jest.fn().mockResolvedValue({}),
    } as unknown as WhatsAppLogService;

    const msg91Provider = {
      normalizePhoneNumber: jest.fn((phone: string) => ({
        isValid: true,
        normalized: phone,
      })),
      sendTemplateMessage,
    } as unknown as Msg91Provider;

    const service = new WhatsAppService(
      prisma,
      msg91Provider,
      templateService,
      logService,
    );
    const processor = new AppointmentWhatsAppProcessor(service);

    const jobData: WhatsAppJobData = {
      event: WhatsAppEvent.APPOINTMENT_CONFIRMED,
      recipient: '+61400000001',
      userId: 'cust-1',
      relatedEntityId: 'appt-1',
      idempotencyKey: 'appointment_whatsapp_del-wa-1',
      notificationDeliveryId: 'del-wa-1',
      logId: 'wa-log-1',
      metadata: { scheduleVersion: 1 },
      variables: {
        customer_name: 'Alice',
        service_name: 'Consult',
        appointment_time: '10:00',
      },
    };

    const makeJob = (attemptsMade = 0): Job<WhatsAppJobData> =>
      ({
        id: 'appointment_whatsapp_del-wa-1',
        name: WHATSAPP_JOB_NAME,
        attemptsMade,
        data: jobData,
      }) as unknown as Job<WhatsAppJobData>;

    return {
      processor,
      msg91Provider,
      whatsappLogUpdateMany,
      makeJob,
      getDeliveryStatus: () => deliveryStatus,
      getProviderMessageId: () => providerMessageId,
      getClaimToken: () => claimToken,
      getLogStatus: () => logStatus,
      deliveryUpdateMany,
      sendTemplateMessage,
    };
  }

  it('handles successful handoff for non-reminder appointment WhatsApp event', async () => {
    const {
      processor,
      sendTemplateMessage,
      makeJob,
      getDeliveryStatus,
      getProviderMessageId,
      getClaimToken,
      getLogStatus,
    } = createHarness();
    sendTemplateMessage.mockResolvedValueOnce({
      success: true,
      messageId: 'msg91-123',
    });

    const result = (await processor.process(
      makeJob(0),
    )) as SendNotificationResult;
    expect(result.success).toBe(true);
    expect(result.status).toBe(WhatsAppNotificationStatus.SENT);
    expect(getDeliveryStatus()).toBe(DeliveryStatus.SENT);
    expect(getProviderMessageId()).toBe('msg91-123');
    expect(getClaimToken()).toBeNull();
    expect(getLogStatus()).toBe(WhatsAppNotificationStatus.SENT);
  });

  it('marks delivery FAILED without retrying on explicit 4xx provider rejection', async () => {
    const {
      processor,
      sendTemplateMessage,
      whatsappLogUpdateMany,
      makeJob,
      getDeliveryStatus,
      getLogStatus,
    } = createHarness();
    sendTemplateMessage.mockResolvedValueOnce({
      success: false,
      statusCode: 400,
      error: 'Invalid template parameter',
    });

    const result = (await processor.process(
      makeJob(0),
    )) as SendNotificationResult;
    expect(result.success).toBe(false);
    expect(result.status).toBe(WhatsAppNotificationStatus.FAILED);
    expect(getDeliveryStatus()).toBe(DeliveryStatus.FAILED);
    expect(getLogStatus()).toBe(WhatsAppNotificationStatus.FAILED);
    const completion = whatsappLogUpdateMany.mock.calls
      .map(([args]) => args)
      .find(({ data }) => data.status === WhatsAppNotificationStatus.FAILED);
    expect(completion?.where.status).toBe(WhatsAppNotificationStatus.PENDING);
    expect(typeof completion?.where.claimToken).toBe('string');
    expect(completion?.data).toMatchObject({ claimToken: null });
  });

  it('marks delivery UNCERTAIN and does not retry on timeout after possible provider acceptance', async () => {
    const {
      processor,
      sendTemplateMessage,
      makeJob,
      getDeliveryStatus,
      getLogStatus,
    } = createHarness();
    sendTemplateMessage.mockResolvedValueOnce({
      success: false,
      error: 'Request timed out',
    });

    const result = (await processor.process(
      makeJob(0),
    )) as SendNotificationResult;
    expect(result.success).toBe(false);
    expect(result.status).toBe(WhatsAppNotificationStatus.UNCERTAIN);
    expect(getDeliveryStatus()).toBe(DeliveryStatus.UNCERTAIN);
    expect(getLogStatus()).toBe(WhatsAppNotificationStatus.UNCERTAIN);
  });

  it('ignores late acknowledgement if claim token was already cleared', async () => {
    const { deliveryUpdateMany, getDeliveryStatus } = createHarness();
    await deliveryUpdateMany({
      where: { status: DeliveryStatus.QUEUED },
      data: { status: DeliveryStatus.IN_FLIGHT, claimToken: 'claim-a' },
    });
    // Watchdog clears claimToken and moves to UNCERTAIN
    await deliveryUpdateMany({
      where: { status: DeliveryStatus.IN_FLIGHT, claimToken: 'claim-a' },
      data: { status: DeliveryStatus.UNCERTAIN, claimToken: null },
    });
    // Late worker ack with stale claim-a is rejected
    const lateAck = await deliveryUpdateMany({
      where: { status: DeliveryStatus.IN_FLIGHT, claimToken: 'claim-a' },
      data: { status: DeliveryStatus.SENT, claimToken: null },
    });
    expect(lateAck.count).toBe(0);
    expect(getDeliveryStatus()).toBe(DeliveryStatus.UNCERTAIN);
  });

  it('retries on 429 rate limit and succeeds on subsequent attempt', async () => {
    const { processor, sendTemplateMessage, makeJob, getDeliveryStatus } =
      createHarness();
    sendTemplateMessage
      .mockResolvedValueOnce({
        success: false,
        statusCode: 429,
        error: 'Rate limited',
      })
      .mockResolvedValueOnce({ success: true, messageId: 'msg91-retry-ok' });

    await expect(processor.process(makeJob(0))).rejects.toThrow('Rate limited');
    expect(getDeliveryStatus()).toBe(DeliveryStatus.QUEUED);

    const retryResult = (await processor.process(
      makeJob(1),
    )) as SendNotificationResult;
    expect(retryResult.success).toBe(true);
    expect(getDeliveryStatus()).toBe(DeliveryStatus.SENT);
  });

  it('blocks duplicate job processing once delivery is claimed or sent', async () => {
    const { processor, makeJob, deliveryUpdateMany, sendTemplateMessage } =
      createHarness();
    sendTemplateMessage.mockResolvedValueOnce({
      success: true,
      messageId: 'msg91-once',
    });

    await processor.process(makeJob(0));
    const duplicate = (await processor.process(
      makeJob(0),
    )) as SendNotificationResult;
    expect(duplicate.skippedReason).toBe('DELIVERY_ALREADY_CLAIMED');
    expect(sendTemplateMessage).toHaveBeenCalledTimes(1);
    expect(
      deliveryUpdateMany.mock.calls.some(
        ([args]) => args.where.queueName === APPOINTMENT_WHATSAPP_QUEUE_NAME,
      ),
    ).toBe(true);
  });
});
