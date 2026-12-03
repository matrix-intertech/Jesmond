'use strict';

const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { configureDisposableTestDatabase } = require('./disposable-test-database.cjs');

const mode = process.argv[2];
if (mode !== 'e2e' && mode !== 'legacy-api') {
  console.error('Specify the isolated E2E workflow to run.');
  process.exit(2);
}

const validatedEnv = { ...process.env };
try {
  configureDisposableTestDatabase(validatedEnv, {
    allowLegacyMutation: mode === 'legacy-api',
  });
} catch (error) {
  console.error(`Database-backed E2E tests blocked: ${error.message}`);
  process.exit(2);
}

const apiRoot = path.resolve(__dirname, '..');
const jestCli = path.join(apiRoot, 'node_modules', 'jest', 'bin', 'jest.js');
if (!fs.existsSync(jestCli)) {
  console.error('The installed Jest CLI was not found at the API package path.');
  process.exit(2);
}

const safeEnv = {};
for (const key of [
  'PATH',
  'Path',
  'SystemRoot',
  'WINDIR',
  'TEMP',
  'TMP',
  'USERPROFILE',
  'APPDATA',
  'LOCALAPPDATA',
]) {
  if (process.env[key]) safeEnv[key] = process.env[key];
}

safeEnv.NODE_ENV = 'test';
safeEnv.DATABASE_URL = process.env.JESMOND_E2E_DATABASE_URL;
safeEnv.JESMOND_E2E_DATABASE_URL = process.env.JESMOND_E2E_DATABASE_URL;
safeEnv.REDIS_HOST = '127.0.0.1';
safeEnv.REDIS_PORT = '56380';
safeEnv.BULLMQ_PREFIX = `jesmond-e2e-${process.pid}`;
safeEnv.NOTIFICATION_PROCESS_MODE = 'api';

if (mode === 'legacy-api') {
  safeEnv.JESMOND_ALLOW_MUTATING_LEGACY_API_TEST = '1';
}

const jestArgs =
  mode === 'e2e'
    ? ['--config', './test/jest-e2e.json', '--runInBand', ...process.argv.slice(3)]
    : [
        '--config',
        './test/jest-legacy-api.json',
        '--runInBand',
        ...process.argv.slice(3),
      ];

const result = spawnSync(process.execPath, [jestCli, ...jestArgs], {
  cwd: apiRoot,
  env: safeEnv,
  stdio: 'inherit',
});

if (result.error) {
  console.error('The isolated Jest process could not be started.');
  process.exit(1);
}
process.exit(result.status ?? 1);
