# Jesmond 2.0 — Developer Onboarding & Development Guide

> **Repository Root:** `F:\Jesmond2.0`  
> **Package Manager:** `pnpm 9.15.9`  
> **Node Engine:** `>=18` (Node.js v20+ recommended)  
> **Last Updated:** November 30, 2026

---

## 1. Prerequisites & Environment Setup

Before starting development on Jesmond 2.0, ensure your local development machine has:

1. **Node.js:** v18.0.0 or higher (`node -v`). Tested and verified on v20.18.0.
2. **pnpm:** Version 9.15.9 (`pnpm -v`). Install via Corepack:
   ```bash
   corepack enable
   corepack prepare pnpm@9.15.9 --activate
   ```
3. **PostgreSQL:** Version 15 or 16 running on `localhost:5432`.
4. **Redis:** Version 7 running on `localhost:6379`.
5. **Docker & Docker Compose:** Optional for local development; required for containerized builds.

---

## 2. Initial Installation & Prisma Generation

From the repository root:

```bash
# 1. Clone or navigate to the repository
cd F:\Jesmond2.0

# 2. Install monorepo dependencies (Strict workspace layout)
pnpm install

# 3. Copy environment template
cp .env.example .env

# 4. Generate the Prisma Client
pnpm --filter @jesmond/db db:generate
```

---

## 3. Environment Configuration (`.env`)

Configure the following essential variables in your root `.env` file for local development:

```env
# Backend & Database
DATABASE_URL="postgresql://postgres:postgres@localhost:5432/jesmond?schema=public"
REDIS_HOST="localhost"
REDIS_PORT=6379
JWT_SECRET="local-development-secret-key-at-least-32-chars-long"
CORS_ORIGIN="http://localhost:3000,http://business.localhost:3000"

# Frontend
NEXT_PUBLIC_API_URL="http://localhost:3001"
NEXT_PUBLIC_SITE_URL="http://localhost:3000"
NEXT_PUBLIC_APP_ENV="development"
```

---

## 4. Running the Development Environment

Jesmond 2.0 uses **Turborepo** to orchestrate build pipelines and local servers.

### 4.1 Running All Services Concurrently
```bash
# Starts both Next.js frontend (port 3000) and NestJS API (port 3001)
pnpm dev
```

### 4.2 Running Applications Individually
```bash
# Start ONLY the Next.js frontend (Port 3000)
pnpm --filter web dev

# Start ONLY the NestJS API (Port 3001)
pnpm --filter api dev

# Start ONLY Prisma Studio (Database GUI at http://localhost:5555)
pnpm --filter @jesmond/db db:studio
```

---

## 5. Database Migrations & Schema Management

All database schemas live in `packages/db/prisma/schema.prisma`.

```bash
# Generate Prisma Client after modifying schema.prisma
pnpm --filter @jesmond/db db:generate

# Push schema changes to development database (Prototyping)
pnpm --filter @jesmond/db db:push

# Apply production migration migrations
pnpm --filter @jesmond/db db:migrate:deploy
```

> [!CAUTION]
> Never run `prisma migrate reset` or destructive drop commands against shared staging or production databases.

---

## 6. Code Quality, Typechecking & Linting

Always execute these verification commands before staging or committing changes:

```bash
# 1. TypeScript Static Typecheck (Monorepo-wide)
pnpm check-types

# 2. Frontend-specific Typecheck
pnpm --filter web check-types

# 3. ESLint Verification
pnpm lint

# 4. Frontend-specific Linting
pnpm --filter web lint

# 5. Prettier Code Formatting
pnpm format
```

---

## 7. Automated Testing Suite

### 7.1 Backend Unit & Integration Tests (Jest)
```bash
# Run NestJS unit tests
pnpm --filter api test

# Run NestJS E2E integration tests
pnpm --filter api test:e2e
```

### 7.2 Frontend E2E Tests (Playwright)
Playwright tests are configured in `playwright.config.ts` running across Chromium and Mobile Chrome viewports.

```bash
# Run mobile navigation tests
pnpm exec playwright test apps/web/e2e/mobile-bottom-nav.spec.ts

# Run pricing & support verification tests
pnpm exec playwright test apps/web/e2e/pricing-conversion.spec.ts apps/web/e2e/support.spec.ts

# Run a specific test file in headed mode for visual debugging
pnpm exec playwright test apps/web/e2e/mobile-bottom-nav.spec.ts --headed
```

---

## 8. Building for Production

To test standalone production builds locally:

```bash
# 1. Build all packages and apps
pnpm build

# 2. Build ONLY frontend
pnpm --filter web build

# 3. Build ONLY backend
pnpm --filter api build

# 4. Test standalone Next.js server locally (after pnpm build)
node apps/web/.next/standalone/apps/web/server.js
```

---

## 9. Pre-Commit Verification Checklist

Before creating a Git commit:

- [ ] Ran `pnpm --filter web check-types` (0 errors).
- [ ] Ran `pnpm --filter web lint` (0 errors).
- [ ] Verified `git diff --check` (0 whitespace errors or conflict markers).
- [ ] Confirmed that `apps/web/app/businesses/page.tsx` and `scripts/capture_student_screenshots.mjs` remain untouched in their preserved state.
- [ ] Confirmed no secret credentials or `.env` files are staged.
- [ ] Confirmed that all marketing components retain zero layout shift (`CLS = 0`).

---

## 10. Appointment verification

Use a fresh loopback PostgreSQL database and set `DATABASE_URL` explicitly for each test process. The appointment integration suites create and clean up test data. Their notification transports are isolated, and the HTTP authorization suite exercises the real JWT strategy and guards.

From the repo root, generate Prisma Client and run the focused suites.

```sh
pnpm --filter @jesmond/db db:generate
pnpm --filter api test --runInBand --runTestsByPath src/modules/appointments/services/appointments.service.spec.ts src/modules/appointments/services/appointment-email.spec.ts src/modules/appointments/services/appointment-whatsapp.spec.ts src/modules/appointments/services/appointment-reminder.service.spec.ts src/modules/notifications/services/notification-outbox.service.spec.ts
pnpm --filter api test:e2e --testTimeout=25000 --runTestsByPath ./test/appointment-authorization.e2e-spec.ts ./test/appointments.e2e-spec.ts ./test/appointment-address-booking.e2e-spec.ts ./test/availability-time-off.e2e-spec.ts ./test/unified-availability-booking.e2e-spec.ts
```

For the booking browser test, start the local web app with `INTERNAL_API_URL=http://127.0.0.1:33101`. Set `PLAYWRIGHT_BOOKING_FIXTURE_PORT=33101` and set `PLAYWRIGHT_TEST_BASE_URL` to the address of that local web server. The test starts its own catalog fixture on the configured API port. Desktop and mobile contexts use a Los Angeles browser timezone while booking in Sydney.

```sh
pnpm exec playwright test apps/web/e2e/appointment-timezone.spec.ts apps/web/e2e/offline-appointment-availability.spec.ts apps/web/e2e/customer-appointment-history.spec.ts
```

The schedule-version migration is `packages/db/prisma/migrations/20261130000000_appointment_schedule_version/migration.sql`. Apply migrations only to an explicitly verified disposable database when the test/rehearsal is authorized. It adds `Appointment.scheduleVersion` with default `1` and backfills from the highest existing reminder version per appointment. The build and test Prisma Client must be generated from the new schema.

For the isolated notification queue architecture, migration order is strict: `20261130000000_appointment_schedule_version`, then `20261130130000_appointment_notification_queue_isolation`, then `20261201140000_appointment_notification_log_claim_fencing`, then `20261202100000_offline_appointment_schedule_override`. The second migration adds routing/claim metadata and the migration ledger; the third adds nullable claim tokens to email/WhatsApp logs; the fourth creates the offline schedule override audit table. Offline override application code requires that audit table and must not be enabled before schema verification. These migrations do not infer queue identity or provider acceptance for historical records. Inventory and explicitly classify those rows before any reviewed job migration. Legacy appointment jobs without a valid schedule version require manual reconciliation. For a disposable rehearsal, the migration CLI requires `NOTIFICATION_QUEUE_MIGRATION_LOCAL_ONLY=true`, an explicit `DATABASE_URL` targeting `127.0.0.1:55433/jesmond_e2e`, and `REDIS_HOST=127.0.0.1` / `REDIS_PORT=56380`; it does not load `.env` files. The CLI prints the target it verified and rejects any other identity.

Before migration, review the full migration set and confirm a recent backup and tested restore procedure. Set `APPOINTMENTS_ENABLED=false` and, where required for cutover, `APPOINTMENT_QUEUE_COMPATIBLE=false`; verify appointment write routes fail closed. Stop legacy consumers and verify their worker listing is empty. Then apply the approved migrations in timestamp order, verify schema and migration state, and migrate only individually reviewed eligible jobs. Verify destination jobs and ledger entries, start the general and appointment workers independently, and verify health before reopening writes. The preflight is a point-in-time check; keep legacy consumers stopped through migration. On rollback, keep both write gates false, stop appointment workers, and preserve queue and database state. `AppointmentReminder.status = SENT` means timer-to-outbox handoff only, not provider delivery. A compatible rollback must understand the four queues; the historical baseline is not compatible. API-only mode must not start consumers or appointment timers. Production rollback approval remains outstanding.

For a code rollback, retain the version column so schedule history stays available. Older writers do not maintain it. Review reminder scheduling and align existing versions before resuming the newer worker. Dropping the column loses the persisted current versions and prevents the new API and worker from running. Historical review uses the [appointment reconciliation assessment](APPOINTMENTS_RECONCILIATION.md).

### Booking slot and reminder verification

For local API tests set a disposable `JWT_SECRET`. Set `APPOINTMENT_SLOT_SECRET` if you want a separate slot signing key. API instances serving availability and accepting bookings must share the same key. Refresh availability after rotating the key or when the client receives `REFRESH_APPOINTMENT_SLOT`. Send the selected slot's `startsAt`, `endsAt`, and `slotToken` as `startTime`, `endTime`, and `slotToken` in the public request.

Run `prisma migrate deploy` only against an explicitly verified disposable database when a database-writing rehearsal is separately authorized. The offline schedule override audit table is an additional migration; it preserves which actor overrode which scheduling restrictions, for which branch and appointment, with a reason and timestamp. The availability/time-off suite exercises authenticated HTTP requests with real membership rows, along with service and database concurrency tests. The Playwright booking suite uses a fixture API to exercise canonical submission and rendering.

For a cutover, apply the schedule-version migration before starting the new workers. Review outstanding reminder work and replace legacy WhatsApp jobs only for current confirmed appointments with a future reminder deadline. Review legacy email delivery records before replay. A failed provider call with unknown acceptance stays quarantined. Do not automatically replay it.

### Isolated notification worker rehearsal

Use disposable PostgreSQL with the checked-in migration chain, a dedicated empty Redis instance on loopback, and local SMTP and WhatsApp test transports. Keep production environment files outside the rehearsal. Build the candidate and the intended rollback API image. A rollback image must include the notification role gate. The original ungated binary must remain disconnected from the shared Redis and outbox database.

1. Run the candidate entrypoint with `NOTIFICATION_PROCESS_MODE=api`. Exercise an HTTP route and enqueue identifiable appointment and unrelated email and WhatsApp fixtures. Include a stale legacy appointment job and a current versioned job, plus a due PostgreSQL reminder.
2. Wait past the outbox poll interval. Verify the API responds, no providers were called, and the queue job IDs and outbox rows are unchanged. The API may still produce jobs. It does not register BullMQ consumers or run the appointment and outbox timers.
3. Start a separate process from the same artifact with `NOTIFICATION_PROCESS_MODE=worker`. It must open no HTTP port. Verify the current reminders and an unrelated transactional job on each channel reach the local transports, the stale jobs are suppressed, and the outbox lease and delivery records agree. Check that job IDs and payloads survive starting and stopping the worker.
4. Pause appointment writes and stop or drain the worker. Seed another delayed batch and run the intended rollback API image in API-only mode on the same disposable stores. Verify its routes respond and the queued jobs stay waiting. Start the approved new worker separately and verify unrelated processing resumes and stale jobs are still suppressed. Keep appointment writes closed if the rollback API cannot maintain schedule versions or enforce signed slots.
5. Repeat with a provider held before acknowledgement. Verify cancellation and rescheduling can commit after a send claim. Preserve the uncertain delivery if the worker is stopped before acknowledgement, and check that restart does not send it again.

The API process defaults to API-only in production and combined mode in development. Use `NOTIFICATION_PROCESS_MODE=general-worker` for general email/WhatsApp consumers, `appointment-worker` for appointment consumers plus reminder/outbox timers, and `combined` only when both roles are explicitly wanted. `worker` remains a compatibility alias for `combined`. Worker contexts do not serve HTTP or run the application scheduler.

### Appointment queue isolation

General queues are `email-notifications` and `whatsapp-notifications`; appointment queues are `appointment-email-notifications` and `appointment-whatsapp-notifications`. Authentication email remains on the general queue. The API imports producer queues in manual-registration/API-only mode and registers no processors. General workers quarantine appointment events; appointment workers enforce their allowlist and validate current appointment status, recipient, and reminder version. Do not add automatic fallback between queues.

PostgreSQL `AppointmentReminder`, `NotificationOutbox`, and `NotificationDelivery` rows are authoritative. Queue job IDs are deterministic by delivery row. A `QUEUED` delivery can be safely enqueued again with the same job ID after a Redis handoff gap. A stale `IN_FLIGHT` delivery is reconciled to `SENT` only when a matching provider success log exists; otherwise it becomes `UNCERTAIN` and is not automatically replayed.

`AppointmentReminder.status = SENT` records that the due reminder was atomically handed to a `PENDING` `NotificationOutbox` row. It does not prove that a `NotificationDelivery` was created, that a BullMQ job was enqueued, or that a provider accepted the message. Those later stages are tracked by the outbox and delivery rows.

Legacy queue inventory is read-only through `NotificationQueueMigrationService.dryRunInventory()`. Before migration, run `node apps/api/dist/modules/notifications/notification-queue-migration.cli.js preflight` and require a `CLEAR` result. The preflight checks BullMQ worker client registrations for the two legacy queue names through Redis `CLIENT LIST`; isolated appointment workers are not included. It fails closed if the signal is unavailable or unrecognized, and the `migrate` command repeats the check immediately before migration. The explicit migration still requires a reviewer/reason, an idle source job, and a matching payload-linked `QUEUED` delivery. It retains the source job and records the digest and decision in `NotificationQueueMigration`. Run this CLI only with disposable loopback PostgreSQL and Redis and `NOTIFICATION_QUEUE_MIGRATION_LOCAL_ONLY=true`. Active, failed, unlinked, stale, and uncertain jobs require manual reconciliation.

The worker listing is a point-in-time Redis signal; it cannot prevent an operator or supervisor from starting a legacy worker after preflight. Keep legacy services stopped and automatic restarts disabled from preflight through migration. The CLI does not stop workers or establish a cross-process deployment lock.

The historical build at `c037684b979508120c144ac8616df4981cadac81` only knows general queue names and must not be restarted against the shared active appointment database/queues. Supported rollback is to a compatible API build with appointment writes closed by `APPOINTMENT_QUEUE_COMPATIBLE=false`, while keeping queue state intact and using only version-aware workers. If such an API build is unavailable, keep appointment writes stopped and recover forward.

---
*End of DEVELOPMENT_GUIDE.md*
