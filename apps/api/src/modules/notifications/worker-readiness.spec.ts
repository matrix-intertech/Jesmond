import {
  createReadinessQueueClients,
  checkWorkerReadiness,
  NOTIFICATION_QUEUES_BY_MODE,
} from './worker-readiness';
import {
  DEFAULT_BULLMQ_PREFIX,
  notificationBullQueueOptions,
} from './notification-process-mode';
import {
  APPOINTMENT_EMAIL_QUEUE_NAME,
  EMAIL_QUEUE_NAME,
} from '../email/constants/email.constants';
import {
  APPOINTMENT_WHATSAPP_QUEUE_NAME,
  WHATSAPP_QUEUE_NAME,
} from '../whatsapp/constants/whatsapp.constants';

interface MockQueueClientRecord {
  name: string;
  options: unknown;
  getWorkers: jest.Mock;
  close: jest.Mock;
}

const mockQueueClientRecords: MockQueueClientRecord[] = [];

jest.mock('bullmq', () => ({
  Queue: jest.fn().mockImplementation((name: string, options: unknown) => {
    const client = {
      name,
      options,
      getWorkers: jest.fn().mockResolvedValue([{ name: 'worker-1' }]),
      close: jest.fn().mockResolvedValue(undefined),
    };
    mockQueueClientRecords.push(client);
    return client;
  }),
}));

describe('notification worker readiness', () => {
  it('checks only queues owned by the selected process mode', async () => {
    const checkDatabase = jest.fn().mockResolvedValue(1);
    const getWorkers = jest
      .fn<Promise<readonly unknown[]>, [string, string]>()
      .mockResolvedValue([{ name: 'worker-1' }]);
    const prefix = 'test-worker-prefix';

    await expect(
      checkWorkerReadiness(
        'general-worker',
        {
          checkDatabase,
          checkRedis: jest.fn().mockResolvedValue('PONG'),
          getWorkers,
        },
        prefix,
      ),
    ).resolves.toEqual({
      mode: 'general-worker',
      queues: [EMAIL_QUEUE_NAME, WHATSAPP_QUEUE_NAME],
      prefix,
    });
    expect(getWorkers).toHaveBeenNthCalledWith(1, EMAIL_QUEUE_NAME, prefix);
    expect(getWorkers).toHaveBeenNthCalledWith(2, WHATSAPP_QUEUE_NAME, prefix);
    expect(getWorkers).not.toHaveBeenCalledWith(
      APPOINTMENT_EMAIL_QUEUE_NAME,
      prefix,
    );
    expect(getWorkers).not.toHaveBeenCalledWith(
      APPOINTMENT_WHATSAPP_QUEUE_NAME,
      prefix,
    );
  });

  it('requires registered consumers for every appointment queue', async () => {
    const getWorkers = jest
      .fn<Promise<readonly unknown[]>, [string, string]>()
      .mockImplementation((name) =>
        Promise.resolve(
          name === APPOINTMENT_EMAIL_QUEUE_NAME
            ? [{ name: 'email-worker' }]
            : [],
        ),
      );

    await expect(
      checkWorkerReadiness(
        'appointment-worker',
        {
          checkDatabase: jest.fn().mockResolvedValue(1),
          checkRedis: jest.fn().mockResolvedValue('PONG'),
          getWorkers,
        },
        'rehearsal-only',
      ),
    ).rejects.toThrow(
      `No registered consumer for ${APPOINTMENT_WHATSAPP_QUEUE_NAME}`,
    );
  });

  it('fails readiness when PostgreSQL is unavailable', async () => {
    const getWorkers = jest.fn().mockResolvedValue([{ name: 'worker-1' }]);

    await expect(
      checkWorkerReadiness('appointment-worker', {
        checkDatabase: jest.fn().mockRejectedValue(new Error('private detail')),
        checkRedis: jest.fn(),
        getWorkers,
      }),
    ).rejects.toThrow('PostgreSQL readiness query failed');
    expect(getWorkers).not.toHaveBeenCalled();
  });

  it('maps combined mode to all four queues', () => {
    expect(NOTIFICATION_QUEUES_BY_MODE.combined).toEqual([
      EMAIL_QUEUE_NAME,
      WHATSAPP_QUEUE_NAME,
      APPOINTMENT_EMAIL_QUEUE_NAME,
      APPOINTMENT_WHATSAPP_QUEUE_NAME,
    ]);
  });

  it('checks API dependencies without requiring queue consumers', async () => {
    const checkDatabase = jest.fn().mockResolvedValue(1);
    const checkRedis = jest.fn().mockResolvedValue('PONG');
    const getWorkers = jest.fn();
    await expect(
      checkWorkerReadiness(
        'api',
        { checkDatabase, checkRedis, getWorkers },
        'api-only',
      ),
    ).resolves.toEqual({ mode: 'api', queues: [], prefix: 'api-only' });
    expect(checkDatabase).toHaveBeenCalledTimes(1);
    expect(checkRedis).toHaveBeenCalledTimes(1);
    expect(getWorkers).not.toHaveBeenCalled();
  });

  it('fails readiness when Redis is unavailable', async () => {
    const getWorkers = jest.fn();
    await expect(
      checkWorkerReadiness('general-worker', {
        checkDatabase: jest.fn().mockResolvedValue(1),
        checkRedis: jest.fn().mockRejectedValue(new Error('private detail')),
        getWorkers,
      }),
    ).rejects.toThrow('Redis readiness ping failed');
    expect(getWorkers).not.toHaveBeenCalled();
  });

  it('constructs all readiness clients under the configured isolated prefix', async () => {
    mockQueueClientRecords.length = 0;
    const prefix = 'jesmond-rehearsal-96m';
    const options = notificationBullQueueOptions(
      { host: 'redis.test', port: 6379 },
      { BULLMQ_PREFIX: prefix },
    );
    const names = [
      EMAIL_QUEUE_NAME,
      APPOINTMENT_EMAIL_QUEUE_NAME,
      WHATSAPP_QUEUE_NAME,
      APPOINTMENT_WHATSAPP_QUEUE_NAME,
    ];

    const clients = createReadinessQueueClients(names, options);
    expect(clients).toHaveLength(4);
    expect(mockQueueClientRecords.map(({ name }) => name)).toEqual(names);
    expect(
      mockQueueClientRecords.map(({ options: queueOptions }) => queueOptions),
    ).toEqual(names.map(() => options));

    const getWorkers = jest
      .fn<Promise<readonly unknown[]>, [string, string]>()
      .mockResolvedValue([{ name: 'rehearsal-worker' }]);
    await expect(
      checkWorkerReadiness(
        'appointment-worker',
        {
          checkDatabase: jest.fn().mockResolvedValue(1),
          checkRedis: jest.fn().mockResolvedValue('PONG'),
          getWorkers,
        },
        options.prefix,
      ),
    ).resolves.toEqual({
      mode: 'appointment-worker',
      queues: [APPOINTMENT_EMAIL_QUEUE_NAME, APPOINTMENT_WHATSAPP_QUEUE_NAME],
      prefix,
    });
    expect(getWorkers).toHaveBeenCalledTimes(2);
    expect(getWorkers).toHaveBeenNthCalledWith(
      1,
      APPOINTMENT_EMAIL_QUEUE_NAME,
      prefix,
    );
    expect(getWorkers).toHaveBeenNthCalledWith(
      2,
      APPOINTMENT_WHATSAPP_QUEUE_NAME,
      prefix,
    );
    expect(getWorkers).not.toHaveBeenCalledWith(
      APPOINTMENT_EMAIL_QUEUE_NAME,
      DEFAULT_BULLMQ_PREFIX,
    );
  });

  it('does not accept workers found only under the default production prefix', async () => {
    const rehearsalPrefix = 'jesmond-rehearsal-isolated';
    const productionWorkers = [{ name: 'default-prefix-worker' }];
    const getWorkers = jest
      .fn<Promise<readonly unknown[]>, [string, string]>()
      .mockImplementation((_queueName, prefix) =>
        Promise.resolve(
          prefix === DEFAULT_BULLMQ_PREFIX ? productionWorkers : [],
        ),
      );

    await expect(
      checkWorkerReadiness(
        'general-worker',
        {
          checkDatabase: jest.fn().mockResolvedValue(1),
          checkRedis: jest.fn().mockResolvedValue('PONG'),
          getWorkers,
        },
        rehearsalPrefix,
      ),
    ).rejects.toThrow(`No registered consumer for ${EMAIL_QUEUE_NAME}`);
    expect(getWorkers).toHaveBeenCalledWith(EMAIL_QUEUE_NAME, rehearsalPrefix);
    expect(getWorkers).not.toHaveBeenCalledWith(
      EMAIL_QUEUE_NAME,
      DEFAULT_BULLMQ_PREFIX,
    );
  });
});
