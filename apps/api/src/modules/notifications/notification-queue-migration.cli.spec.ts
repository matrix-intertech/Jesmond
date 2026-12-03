import { verifyNotificationMigrationTarget } from './notification-queue-migration.cli';

describe('verifyNotificationMigrationTarget', () => {
  const accepted = {
    NOTIFICATION_QUEUE_MIGRATION_LOCAL_ONLY: 'true',
    DATABASE_URL: 'postgresql://test:test@127.0.0.1:55433/jesmond_e2e',
    REDIS_HOST: '127.0.0.1',
    REDIS_PORT: '56380',
  };

  it('accepts only the explicitly configured disposable rehearsal targets', () => {
    expect(verifyNotificationMigrationTarget(accepted)).toEqual({
      databaseHost: '127.0.0.1',
      databasePort: 55433,
      databaseName: 'jesmond_e2e',
      redisHost: '127.0.0.1',
      redisPort: 56380,
    });
  });

  it('rejects a missing explicit rehearsal opt-in', () => {
    expect(() =>
      verifyNotificationMigrationTarget({
        ...accepted,
        NOTIFICATION_QUEUE_MIGRATION_LOCAL_ONLY: undefined,
      }),
    ).toThrow('NOTIFICATION_QUEUE_MIGRATION_LOCAL_ONLY=true');
  });

  it('rejects the protected local database explicitly', () => {
    expect(() =>
      verifyNotificationMigrationTarget({
        ...accepted,
        DATABASE_URL: 'postgresql://test:test@localhost:5432/jesmond2',
      }),
    ).toThrow('protected database target localhost:5432/jesmond2');
  });

  it.each([
    [
      'database host',
      { DATABASE_URL: 'postgresql://x:x@localhost:55433/jesmond_e2e' },
    ],
    [
      'database port',
      { DATABASE_URL: 'postgresql://x:x@127.0.0.1:5432/jesmond_e2e' },
    ],
    [
      'database name',
      { DATABASE_URL: 'postgresql://x:x@127.0.0.1:55433/other' },
    ],
    ['Redis host', { REDIS_HOST: 'localhost' }],
    ['Redis port', { REDIS_PORT: '6379' }],
  ])('rejects an unrecognized %s', (_name, override) => {
    expect(() =>
      verifyNotificationMigrationTarget({ ...accepted, ...override }),
    ).toThrow('Unrecognized queue migration target');
  });

  it('rejects malformed or implicit database URLs', () => {
    expect(() =>
      verifyNotificationMigrationTarget({
        ...accepted,
        DATABASE_URL: 'jesmond_e2e',
      }),
    ).toThrow('explicit PostgreSQL URL');
  });
});
