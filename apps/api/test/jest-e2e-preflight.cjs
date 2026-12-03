'use strict';

const { configureDisposableTestDatabase } = require('../scripts/disposable-test-database.cjs');

try {
  configureDisposableTestDatabase(process.env);
  process.env.REDIS_HOST = '127.0.0.1';
  process.env.REDIS_PORT = '56380';
  process.env.BULLMQ_PREFIX = `jesmond-e2e-${process.pid}`;
  process.env.NOTIFICATION_PROCESS_MODE = 'api';

  for (const key of Object.keys(process.env)) {
    if (/^(SMTP_|EMAIL_|MSG91_)/.test(key)) delete process.env[key];
  }
} catch (error) {
  console.error(`Database-backed E2E tests blocked: ${error.message}`);
  process.exit(1);
}
