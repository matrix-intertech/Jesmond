# API test isolation

The default `pnpm --filter api test` command runs unit tests and excludes the
legacy database-backed `src/test-api.spec.ts` flow. Unit tests must use mocks
for persistence and must not load repository environment files.

Database-backed E2E tests run only through `pnpm --filter api test:e2e`. Supply
`JESMOND_E2E_DATABASE_URL` from an owner-controlled local secure environment.
The launcher accepts only the approved loopback target `127.0.0.1:55433/jesmond_e2e`,
rejects protected or ambiguous targets before Jest starts, and never logs the
URL. It launches with a minimal environment, the approved disposable Redis
endpoint, an API-only process mode, and a per-run BullMQ prefix; email and
WhatsApp provider credentials are not passed to Jest. Do not put credentials in
this document, source control, or chat. The E2E tests may mutate their
disposable database; do not point them at a shared, developer, staging, or
production database.

`pnpm --filter api test:legacy-api:e2e` explicitly runs the old login/withdrawal
integration test. It requires both the approved disposable URL and
`JESMOND_ALLOW_MUTATING_LEGACY_API_TEST=1`; this test can create or withdraw an
application. Review the disposable dataset before opting in. The launcher
removes SMTP and MSG91 credentials so this test cannot hand off to real email
or WhatsApp providers.

The standalone `test-6e.ts`, `test-6f.ts`, and `test-6g.ts` scripts are also
database-mutating legacy checks. They no longer load dotenv files and require
the same disposable URL plus explicit mutation opt-in before constructing a
Prisma client. They also call an already-running API on loopback; their guard
cannot verify that server's database configuration, so do not run them unless
the owner has separately verified that API process is isolated to the same
disposable environment.
