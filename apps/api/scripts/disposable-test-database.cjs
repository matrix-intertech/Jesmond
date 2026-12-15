'use strict';

const SAFE_TEST_TARGET = Object.freeze({
  host: '127.0.0.1',
  port: '55433',
  database: 'jesmond_e2e',
});

function isApprovedDisposablePort(port) {
  if (port === SAFE_TEST_TARGET.port) return true;
  const num = Number(port);
  return Number.isInteger(num) && String(num) === port && num >= 55435 && num <= 55499;
}

function isApprovedDisposableDatabase(database) {
  return database === 'jesmond_e2e' || database === 'jesmond_rfq_audit';
}

function configureDisposableTestDatabase(env = process.env, options = {}) {
  const rawUrl = env.JESMOND_E2E_DATABASE_URL;
  if (!rawUrl) {
    throw new Error(
      'Set JESMOND_E2E_DATABASE_URL to the approved disposable test database before running database-backed tests.',
    );
  }

  let url;
  try {
    url = new URL(rawUrl);
  } catch {
    throw new Error('JESMOND_E2E_DATABASE_URL is invalid.');
  }

  const database = decodeURIComponent(url.pathname.replace(/^\//, ''));
  const isProtectedTarget =
    (url.hostname === 'localhost' || url.hostname === '127.0.0.1') &&
    url.port === '5432' &&
    database === 'jesmond2';
  if (isProtectedTarget) {
    throw new Error('Protected database targets are not permitted for tests.');
  }

  if (
    url.protocol !== 'postgresql:' ||
    url.hostname !== SAFE_TEST_TARGET.host ||
    !isApprovedDisposablePort(url.port) ||
    !isApprovedDisposableDatabase(database) ||
    !url.username ||
    !url.password ||
    url.hash
  ) {
    throw new Error('Test database target is not the approved disposable database.');
  }

  const schema = url.searchParams.get('schema');
  if (
    [...url.searchParams.keys()].some((key) => key !== 'schema') ||
    (schema !== null && schema !== 'public')
  ) {
    throw new Error('Test database URL contains unsupported options.');
  }

  if (env.DATABASE_URL && env.DATABASE_URL !== rawUrl) {
    throw new Error(
      'An ambiguous DATABASE_URL is already set; remove it and provide only the explicit disposable test URL.',
    );
  }

  if (
    options.allowLegacyMutation &&
    env.JESMOND_ALLOW_MUTATING_LEGACY_API_TEST !== '1'
  ) {
    throw new Error(
      'Legacy mutating API tests require JESMOND_ALLOW_MUTATING_LEGACY_API_TEST=1.',
    );
  }

  env.DATABASE_URL = rawUrl;
  env.NODE_ENV = 'test';
  delete env.JESMOND_E2E_DATABASE_URL;
  delete env.JESMOND_ALLOW_MUTATING_LEGACY_API_TEST;

  return {
    host: SAFE_TEST_TARGET.host,
    port: url.port,
    database,
  };
}

module.exports = { configureDisposableTestDatabase };
