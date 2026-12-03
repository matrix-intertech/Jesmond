const { configureDisposableTestDatabase } = require('../../scripts/disposable-test-database.cjs') as {
  configureDisposableTestDatabase: (
    env: NodeJS.ProcessEnv,
    options?: { allowLegacyMutation?: boolean },
  ) => { host: string; port: string; database: string };
};

describe('disposable test database guard', () => {
  const safeTarget =
    'postgresql://test_user:test_password@127.0.0.1:55433/jesmond_e2e?schema=public';

  it('requires an explicit disposable database URL', () => {
    expect(() => configureDisposableTestDatabase({})).toThrow(
      'Set JESMOND_E2E_DATABASE_URL',
    );
  });

  it('rejects the protected local database before application imports', () => {
    expect(() =>
      configureDisposableTestDatabase({
        JESMOND_E2E_DATABASE_URL:
          'postgresql://test_user:test_password@localhost:5432/jesmond2',
      }),
    ).toThrow('Protected database targets');
  });

  it('rejects other or ambiguous targets', () => {
    expect(() =>
      configureDisposableTestDatabase({
        JESMOND_E2E_DATABASE_URL:
          'postgresql://test_user:test_password@127.0.0.1:5432/jesmond_e2e',
      }),
    ).toThrow('not the approved disposable database');

    expect(() =>
      configureDisposableTestDatabase({
        JESMOND_E2E_DATABASE_URL: safeTarget,
        DATABASE_URL: 'postgresql://different@localhost:5432/other',
      }),
    ).toThrow('ambiguous DATABASE_URL');
  });

  it('accepts only the explicit approved disposable target without logging it', () => {
    const env = { JESMOND_E2E_DATABASE_URL: safeTarget } as NodeJS.ProcessEnv;

    expect(configureDisposableTestDatabase(env)).toEqual({
      host: '127.0.0.1',
      port: '55433',
      database: 'jesmond_e2e',
    });
    expect(env.DATABASE_URL).toBe(safeTarget);
    expect(env.NODE_ENV).toBe('test');
    expect(env.JESMOND_E2E_DATABASE_URL).toBeUndefined();
  });

  it('requires an additional explicit opt-in for legacy mutating coverage', () => {
    expect(() =>
      configureDisposableTestDatabase(
        { JESMOND_E2E_DATABASE_URL: safeTarget },
        { allowLegacyMutation: true },
      ),
    ).toThrow('JESMOND_ALLOW_MUTATING_LEGACY_API_TEST=1');
  });
});
