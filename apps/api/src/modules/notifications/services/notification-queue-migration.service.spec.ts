import { Queue } from 'bullmq';
import { PrismaService } from '../../prisma/prisma.service';
import {
  APPOINTMENT_EMAIL_QUEUE_NAME,
  EMAIL_QUEUE_NAME,
  EmailEvent,
} from '../../email/constants/email.constants';
import { WHATSAPP_QUEUE_NAME } from '../../whatsapp/constants/whatsapp.constants';
import {
  classifyLegacyDelivery,
  NotificationQueueMigrationService,
} from './notification-queue-migration.service';

type MockJob = {
  id: string;
  name: string;
  data: Record<string, unknown>;
  opts: Record<string, unknown>;
  timestamp: number;
  delay: number;
  getState: jest.Mock<Promise<string>, []>;
};

type MockQueue = {
  getWorkers: jest.Mock<Promise<unknown[]>, []>;
  getJobs: jest.Mock<Promise<MockJob[]>, [string[], number, number, boolean]>;
  getJob: jest.Mock<Promise<MockJob | undefined>, [string]>;
  add: jest.Mock<
    Promise<MockJob>,
    [string, Record<string, unknown>, Record<string, unknown>]
  >;
};

type MockPrisma = {
  notificationDelivery: {
    findUnique: jest.Mock<Promise<Record<string, string> | null>, [unknown]>;
    updateMany: jest.Mock<Promise<unknown>, [unknown]>;
  };
  notificationQueueMigration: {
    findUnique: jest.Mock<Promise<null>, [unknown]>;
    upsert: jest.Mock<Promise<{ id: string }>, [unknown]>;
    update: jest.Mock<Promise<unknown>, [unknown]>;
  };
  $transaction: jest.Mock<
    Promise<unknown>,
    [(tx: MockPrisma) => Promise<unknown>]
  >;
};

describe('NotificationQueueMigrationService', () => {
  const makeJob = (state: string, data: Record<string, unknown>): MockJob => ({
    id: 'legacy-job-1',
    name: 'send-email',
    data,
    opts: {},
    timestamp: 1000,
    delay: 5000,
    getState: jest.fn<Promise<string>, []>().mockResolvedValue(state),
  });
  let sourceJob: MockJob;
  let source: MockQueue;
  let whatsappSource: MockQueue;
  let destination: MockQueue;
  let prisma: MockPrisma;
  let service: NotificationQueueMigrationService;

  beforeEach(() => {
    sourceJob = makeJob('waiting', {
      options: {
        event: EmailEvent.APPOINTMENT_REMINDER_24H,
        metadata: { scheduleVersion: 3 },
        notificationDeliveryId: 'delivery-1',
        idempotencyKey: 'legacy-job-1',
      },
    });
    source = {
      getWorkers: jest.fn<Promise<unknown[]>, []>().mockResolvedValue([]),
      getJobs: jest
        .fn<Promise<MockJob[]>, [string[], number, number, boolean]>()
        .mockResolvedValue([sourceJob]),
      getJob: jest
        .fn<Promise<MockJob | undefined>, [string]>()
        .mockResolvedValue(sourceJob),
      add: jest
        .fn<
          Promise<MockJob>,
          [string, Record<string, unknown>, Record<string, unknown>]
        >()
        .mockImplementation((name, data, opts) =>
          Promise.resolve({
            ...makeJob('waiting', data),
            id: typeof opts.jobId === 'string' ? opts.jobId : 'legacy-job-1',
            name,
          }),
        ),
    };
    whatsappSource = {
      getWorkers: jest.fn<Promise<unknown[]>, []>().mockResolvedValue([]),
      getJobs: jest
        .fn<Promise<MockJob[]>, [string[], number, number, boolean]>()
        .mockResolvedValue([]),
      getJob: jest.fn<Promise<MockJob | undefined>, [string]>(),
      add: jest
        .fn<
          Promise<MockJob>,
          [string, Record<string, unknown>, Record<string, unknown>]
        >()
        .mockImplementation((name, data, opts) =>
          Promise.resolve({
            ...makeJob('waiting', data),
            id: typeof opts.jobId === 'string' ? opts.jobId : 'legacy-job-1',
            name,
          }),
        ),
    };
    destination = {
      getWorkers: jest
        .fn<Promise<unknown[]>, []>()
        .mockResolvedValue([
          { rawname: 'appointment-email-notifications:w:isolated' },
        ]),
      getJobs: jest.fn<
        Promise<MockJob[]>,
        [string[], number, number, boolean]
      >(),
      getJob: jest
        .fn<Promise<MockJob | undefined>, [string]>()
        .mockResolvedValue(undefined),
      add: jest
        .fn<
          Promise<MockJob>,
          [string, Record<string, unknown>, Record<string, unknown>]
        >()
        .mockImplementation((name, data, opts) =>
          Promise.resolve({
            ...makeJob('waiting', data),
            id: typeof opts.jobId === 'string' ? opts.jobId : 'legacy-job-1',
            name,
            opts,
          }),
        ),
    };
    const client: MockPrisma = {
      notificationDelivery: {
        findUnique: jest
          .fn<Promise<Record<string, string> | null>, [unknown]>()
          .mockResolvedValue({
            id: 'delivery-1',
            status: 'QUEUED',
            queueName: EMAIL_QUEUE_NAME,
            bullJobId: 'legacy-job-1',
          }),
        updateMany: jest
          .fn<Promise<{ count: number }>, [unknown]>()
          .mockResolvedValue({ count: 1 }),
      },
      notificationQueueMigration: {
        findUnique: jest.fn<Promise<null>, [unknown]>().mockResolvedValue(null),
        upsert: jest
          .fn<Promise<{ id: string }>, [unknown]>()
          .mockResolvedValue({ id: 'ledger-1' }),
        update: jest.fn<Promise<unknown>, [unknown]>(),
      },
      $transaction: jest
        .fn<Promise<unknown>, [(tx: MockPrisma) => Promise<unknown>]>()
        .mockImplementation((fn) => fn(client)),
    };
    prisma = client;
    service = new NotificationQueueMigrationService(
      prisma as unknown as PrismaService,
      source as unknown as Queue,
      whatsappSource as unknown as Queue,
      destination as unknown as Queue,
      {} as Queue,
    );
  });

  it('inventories without mutating queues and quarantines unlinked legacy appointment work', async () => {
    prisma.notificationDelivery.findUnique.mockResolvedValue(null);
    const rows = await service.dryRunInventory();
    expect(rows[0]).toMatchObject({
      sourceQueue: EMAIL_QUEUE_NAME,
      classification: 'MISSING_LINKAGE',
    });
    expect(destination.add).not.toHaveBeenCalled();
    expect(sourceJob.getState).toHaveBeenCalled();
  });

  it('requires a reviewed idle job and preserves the source while enqueuing a deterministic destination job', async () => {
    const result = await service.migrateReviewedJob({
      sourceQueue: EMAIL_QUEUE_NAME,
      sourceJobId: 'legacy-job-1',
      reviewedBy: 'operator',
      reason: 'matched DB delivery record',
    });
    expect(result).toMatchObject({
      migrated: true,
      destinationQueue: APPOINTMENT_EMAIL_QUEUE_NAME,
      destinationJobId: 'legacy-job-1',
    });
    expect(destination.add).toHaveBeenCalledWith(
      'send-email',
      sourceJob.data,
      expect.objectContaining({ jobId: 'legacy-job-1' }),
    );
    const upsertArgs = prisma.notificationQueueMigration.upsert.mock
      .calls[0]?.[0] as { update?: Record<string, unknown> } | undefined;
    expect(upsertArgs?.update?.migratedAt).toBeNull();
    expect(prisma.notificationDelivery.updateMany).toHaveBeenCalled();
  });

  it('quarantines active jobs and never copies them', async () => {
    sourceJob = makeJob('active', {
      options: { event: EmailEvent.APPOINTMENT_REMINDER_24H },
    });
    source.getJob.mockResolvedValue(sourceJob);
    const result = await service.migrateReviewedJob({
      sourceQueue: EMAIL_QUEUE_NAME,
      sourceJobId: 'legacy-job-1',
      reviewedBy: 'operator',
      reason: 'active job requires reconciliation',
    });
    expect(result).toMatchObject({
      migrated: false,
      classification: 'ACTIVE_IN_FLIGHT',
    });
    expect(destination.add).not.toHaveBeenCalled();
  });

  it('allows migration preflight when both legacy queues report no consumers', async () => {
    await expect(service.assertLegacyConsumersStopped()).resolves.toEqual({
      status: 'CLEAR',
      queues: [
        { queueName: EMAIL_QUEUE_NAME, activeConsumers: 0 },
        { queueName: WHATSAPP_QUEUE_NAME, activeConsumers: 0 },
      ],
    });
    expect(source.getWorkers).toHaveBeenCalledTimes(1);
    expect(whatsappSource.getWorkers).toHaveBeenCalledTimes(1);
    // Isolated consumers are not mistaken for legacy consumers.
    expect(destination.getWorkers).not.toHaveBeenCalled();
  });

  it('refuses migration preflight when a legacy consumer is active', async () => {
    source.getWorkers.mockResolvedValue([
      { rawname: `${EMAIL_QUEUE_NAME}:w:legacy-process-1` },
    ]);

    await expect(service.assertLegacyConsumersStopped()).rejects.toThrow(
      `Legacy consumers are active on ${EMAIL_QUEUE_NAME}`,
    );
    expect(whatsappSource.getWorkers).not.toHaveBeenCalled();
  });

  it('fails closed when a legacy consumer listing is unavailable or unknown', async () => {
    source.getWorkers.mockRejectedValue(new Error('CLIENT LIST unavailable'));

    await expect(service.assertLegacyConsumersStopped()).rejects.toThrow(
      `Unable to establish legacy consumer state for ${EMAIL_QUEUE_NAME}; refusing migration`,
    );

    source.getWorkers.mockResolvedValue([
      { name: 'GCP does not support client list' },
    ]);
    await expect(service.assertLegacyConsumersStopped()).rejects.toThrow(
      `Unable to establish legacy consumer state for ${EMAIL_QUEUE_NAME}; refusing migration`,
    );
  });
});

describe('classifyLegacyDelivery', () => {
  type Input = Parameters<typeof classifyLegacyDelivery>[0];
  type Classification = ReturnType<typeof classifyLegacyDelivery>;
  const queuedDelivery = {
    status: 'QUEUED',
    queueName: EMAIL_QUEUE_NAME,
    bullJobId: 'job-1',
  };
  const base = {
    knownEvent: true,
    appointmentEvent: true,
    sourceState: 'waiting',
    sourceQueue: EMAIL_QUEUE_NAME,
    sourceJobId: 'job-1',
    payloadJobId: 'job-1',
    scheduleVersion: 3,
    delivery: queuedDelivery,
  };

  const candidate = (overrides: Partial<Input> = {}): Input => ({
    ...base,
    ...overrides,
  });
  const cases: Array<[Classification, Input]> = [
    ['SAFELY_MIGRATABLE', candidate()],
    [
      'ALREADY_DELIVERED',
      candidate({ delivery: { ...queuedDelivery, status: 'SENT' } }),
    ],
    ['ACTIVE_IN_FLIGHT', candidate({ sourceState: 'active' })],
    [
      'ACTIVE_IN_FLIGHT',
      candidate({ delivery: { ...queuedDelivery, status: 'IN_FLIGHT' } }),
    ],
    [
      'UNCERTAIN',
      candidate({ delivery: { ...queuedDelivery, status: 'UNCERTAIN' } }),
    ],
    ['MISSING_LINKAGE', candidate({ delivery: null })],
    ['UNSUPPORTED', candidate({ knownEvent: false })],
    [
      'REQUIRES_MANUAL_RECONCILIATION',
      candidate({ payloadJobId: 'different' }),
    ],
    ['REQUIRES_MANUAL_RECONCILIATION', candidate({ scheduleVersion: null })],
    ['GENERAL_NOTIFICATION', candidate({ appointmentEvent: false })],
  ];

  it.each(cases)(
    'classifies as %s without inferring provider acceptance',
    (expected, input) => {
      expect(classifyLegacyDelivery(input)).toBe(expected);
    },
  );
});
