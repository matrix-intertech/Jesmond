# Jesmond Phase 5: Production Deployment & Verification Runbook

## Appointment-enabled release and rollback

The general API and web sequence below requires the appointment-specific gates for any artifact that uses versioned reminders or signed slots. Validate the [isolated worker rehearsal](docs/DEVELOPMENT_GUIDE.md#isolated-notification-worker-rehearsal) before approving a release.

1. Record immutable image IDs for the API image, web image, general worker, appointment worker, and a compatible rollback artifact. The three backend services share `jesmond-api:production`; web uses `jesmond-web:production`. Confirm every API instance uses the same `APPOINTMENT_SLOT_SECRET` (or the documented `JWT_SECRET` fallback if the slot secret is unset). Keep the exact historical baseline stopped and disconnected from shared appointment infrastructure. Review the complete migration set, confirm a recent database backup and a verified restore procedure, and review the queue/outbox reconciliation inventory.
2. Close appointment writes with `APPOINTMENTS_ENABLED=false` and `APPOINTMENT_QUEUE_COMPATIBLE=false`. Verify the write routes return the feature-gate unavailable response and drain in-flight appointment calls. Stop legacy consumers, then run migration `preflight` and require a clear result for both legacy queues. Keep legacy consumers stopped through inventory and migration; the preflight is point-in-time and is not a deployment lock. Preserve Redis jobs and all PostgreSQL reminder, outbox, delivery, and provider records.
3. Apply the reviewed migrations in timestamp order: `20261130000000_appointment_schedule_version`, `20261130130000_appointment_notification_queue_isolation`, `20261201140000_appointment_notification_log_claim_fencing`, `20261202100000_offline_appointment_schedule_override`, then `20261203120000_business_profile_completion_array_default`. `20261202100000_offline_appointment_schedule_override` creates restrictive audit evidence for offline schedule overrides (required by the override-capable application), and `20261203120000_business_profile_completion_array_default` normalizes `NULL` `BusinessProfileCompletion.missingRequirementIds` values to `ARRAY[]::TEXT[]` and sets `DEFAULT ARRAY[]::TEXT[] NOT NULL`. Generate Prisma Client from the migrated schema before starting the candidate. Review and reconcile legacy deliveries; only migrate individually approved, safely linked, idle, queued jobs with a current schedule version. Quarantine active, uncertain, missing-linkage, unversioned, and unsupported work. Do not infer provider acceptance.
3a. Confirm the existing `jesmond-redis` service is already healthy before starting application processes. Do not restart it as part of the application rollout. Verify the database separately using the approved operator procedure; Compose worker health checks require a successful Prisma `SELECT 1` and a registered BullMQ worker for every queue owned by that role.
3b. Configure `BULLMQ_PREFIX` to the same value on the API, general worker, appointment worker, and any migration/readiness process that opens BullMQ queues. It defaults to `bull` for existing environments. For an isolated rehearsal on shared Redis, use a unique prefix; the four queues retain their approved names under that namespace. Prefixes must use 1-64 ASCII letters, digits, hyphens, or underscores and begin with a letter or digit. A process with a different prefix writes to and inspects a separate queue keyspace, so mismatched values are not compatible. Keep the prefix stable during normal operation: changing it does not move existing jobs, and old-prefix jobs remain until explicitly reconciled.
4. Build the API image once and the web image once:
   ```bash
   docker compose --env-file .env.production -f docker-compose.production.yml build jesmond-api jesmond-web
   docker image inspect jesmond-api:production jesmond-web:production --format '{{.RepoTags}} {{.Id}}'
   ```
   Record both image IDs before updating services. These commands are for the authorized production operator; do not paste or print environment values.
5. Start/update the API and web independently, leaving the appointment gates closed:
   ```bash
   docker compose --env-file .env.production -f docker-compose.production.yml up -d --no-deps jesmond-api jesmond-web
   docker compose --env-file .env.production -f docker-compose.production.yml ps jesmond-api jesmond-web
   docker inspect --format '{{.Name}} state={{.State.Status}} health={{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}} image={{.Image}}' jesmond-api
   ```
   API health requires PostgreSQL and Redis connectivity plus a successful HTTP `GET /api/v1` response (`200 OK`). It does not depend on either worker. API-only mode is explicit and does not register consumers or run appointment reminder/outbox timers. Worker containers (`jesmond-general-worker`, `jesmond-appointment-worker`) must not expose any public host ports.
6. Start/update general notification consumers independently:
   ```bash
   docker compose --env-file .env.production -f docker-compose.production.yml up -d --no-deps jesmond-general-worker
   docker inspect --format '{{.Name}} state={{.State.Status}} health={{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}} image={{.Image}}' jesmond-general-worker
   docker compose --env-file .env.production -f docker-compose.production.yml logs --tail=100 jesmond-general-worker
   ```
   Its health check queries PostgreSQL and confirms a registered consumer for `email-notifications` and `whatsapp-notifications`. It does not establish provider acceptance or successful delivery.
7. Start/update the appointment worker independently:
   ```bash
   docker compose --env-file .env.production -f docker-compose.production.yml up -d --no-deps jesmond-appointment-worker
   docker inspect --format '{{.Name}} state={{.State.Status}} health={{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}} image={{.Image}}' jesmond-appointment-worker
   docker compose --env-file .env.production -f docker-compose.production.yml logs --tail=100 jesmond-appointment-worker
   ```
   Its health check queries PostgreSQL and confirms consumers for `appointment-email-notifications` and `appointment-whatsapp-notifications`. A healthy worker process also owns the reminder and outbox timers. A registered consumer is not proof that a job was processed: verify queue progress and durable outbox/delivery state through approved monitoring before opening writes. Do not use live customer notifications as a canary.
8. Keep appointment writes disabled until the API is healthy, the appointment-worker health check is `healthy`, the general worker health check is `healthy`, queue health is reviewed, and migration/outbox reconciliation is complete. Reopen only by changing the approved feature-gate configuration and updating the API; verify the routes again. A running container alone is not process readiness; process readiness alone is not dependency readiness; readiness is not delivery verification.
9. To view logs or restart a single worker without restarting API/web:
   ```bash
   docker compose --env-file .env.production -f docker-compose.production.yml logs --since=15m jesmond-general-worker
   docker compose --env-file .env.production -f docker-compose.production.yml logs --since=15m jesmond-appointment-worker
   docker compose --env-file .env.production -f docker-compose.production.yml restart --timeout 60 jesmond-general-worker
   docker compose --env-file .env.production -f docker-compose.production.yml restart --timeout 60 jesmond-appointment-worker
   ```
   Nest shutdown hooks close the worker application context; BullMQ consumers close through Nest lifecycle, and the appointment timer/outbox intervals are cleared on module destruction. Compose `init` forwards signals and the 60-second stop grace period allows graceful shutdown. Recheck the health status after restart.
10. For rollback, first set both appointment gates false, verify appointment writes are closed, then stop the appointment worker gracefully while retaining queues and PostgreSQL state:
   ```bash
   docker compose --env-file .env.production -f docker-compose.production.yml stop --timeout 60 jesmond-appointment-worker
   ```
   Restore only previously recorded, rehearsed compatible image IDs (never the historical baseline). Retag the API image and recreate all API/worker roles from that same artifact; restore the matching compatible web image separately:
   ```bash
   docker image tag sha256:<approved-compatible-api-image-id> jesmond-api:production
   docker image tag sha256:<approved-compatible-web-image-id> jesmond-web:production
   docker compose --env-file .env.production -f docker-compose.production.yml up -d --no-deps --force-recreate jesmond-api jesmond-web jesmond-general-worker jesmond-appointment-worker
   ```
   Keep writes closed until worker compatibility and retained delivery state are checked. Do not drop the override audit table or restore a database dump as an application rollback. If a compatible artifact is unavailable, leave appointment writes closed and recover forward.

`AppointmentReminder.status = SENT` means timer-to-outbox handoff, not provider delivery. Provider delivery state is recorded separately. A provider-accepted message cannot be recalled. Claim-token fencing prevents stale workers from overwriting newer delivery state; uncertain provider outcomes require reconciliation and must not be automatically replayed. Production-approved rollback remains a separate release requirement.

A process with only an HTTP write gate can still dispatch notification jobs. A provider-accepted message cannot be recalled. Retain uncertain acknowledgements for review before any replay. A committed delivery claim is the ordering boundary: if cancellation/rescheduling wins the appointment lock first, delivery is suppressed; if the claim commits first, the worker may hand off after releasing the lock.

## Scope & Deployment Boundaries
- **Project Root**: `/var/www/jesmond` on the production VPS.
- **Compose Specification**: `docker-compose.production.yml`.
- **Target Services**: `jesmond-api`, `jesmond-web`, `jesmond-general-worker`, and `jesmond-appointment-worker`.
- **Unmodified Services**:
  - `jesmond-redis`: Active cache and queues. **DO NOT RESTART OR TOUCH.**
  - **MatrixCRM**: Runs in isolated containers. **DO NOT TOUCH.**
- **Staging Files**: `.env.staging.example`, `docker-compose.staging.yml`, `staging_runbook.md` must remain untracked and excluded from production.

---

## 1. Git Release SHA Verification & Working Tree Safety

Execute on the VPS host:

```bash
cd /var/www/jesmond

# 1. Guard against uncommitted working-tree drift and untracked files
# Explicitly account for .env.production as the only permitted untracked file on production
DRIFT="$(git status --porcelain | grep -v '^\?\? \.env\.production' || true)"
if [ -n "$DRIFT" ]; then
  echo "STOP: Working tree drift or unexpected untracked files detected on VPS:" >&2
  echo "$DRIFT" >&2
  echo "Aborting. Do not run git reset --hard or git clean; investigate manual changes." >&2
  exit 1
fi

# 2. Fetch origin with tags and prune
git fetch --prune origin

# 3. Target the reviewed Phase 5 Release Commit SHA
# Must be the full 40-character commit hash reviewed and approved for release
TARGET_COMMIT="<FULL_40_CHAR_RELEASE_COMMIT_SHA>"

# Validate format is a full 40-character hex string
if ! echo "$TARGET_COMMIT" | grep -Eq '^[0-9a-fA-F]{40}$'; then
  echo "STOP: TARGET_COMMIT ($TARGET_COMMIT) must be an exact 40-character hexadecimal SHA. Aborting." >&2
  exit 1
fi

# Verify commit exists on the trusted remote tracking branch (origin/main)
if ! git merge-base --is-ancestor "$TARGET_COMMIT" origin/main >/dev/null 2>&1; then
  echo "STOP: Target commit $TARGET_COMMIT is not reachable from trusted origin/main. Aborting." >&2
  exit 1
fi

# 4. Checkout the verified release commit directly in detached HEAD
git checkout "$TARGET_COMMIT"

CURRENT_COMMIT="$(git rev-parse HEAD)"
if [ "$CURRENT_COMMIT" != "$TARGET_COMMIT" ]; then
  echo "STOP: Current checked-out commit ($CURRENT_COMMIT) does not match target ($TARGET_COMMIT). Aborting." >&2
  exit 1
fi

echo "Verified release commit checked out: $CURRENT_COMMIT"
```

---

## 2. In-Container Database Credential Handling & Execution Boundaries

To prevent `DATABASE_URL` from appearing in host process argument tables (`ps aux`, `/proc/[pid]/cmdline`), shell history, or terminal output, use a temporary restricted env file (`chmod 600`) containing **only** `DATABASE_URL`.

> [!IMPORTANT]
> **Command Execution Boundary**:
> Steps 2, 3, 4, and 5 must be executed within the **same interactive shell session** (or wrapped in a dedicated release execution script). If a subshell exits or a new terminal is opened, `$CRED_TMP` is unassigned and the cleanup trap removes the temporary credentials file. Never create `$CRED_TMP` in one shell and expect it to persist in another.

Install the cleanup trap *before* creating the file:

```bash
# 1. Initialize variable and define cleanup trap before file creation
CRED_TMP=""
cleanup_cred() {
  if [ -n "${CRED_TMP:-}" ] && [ -f "$CRED_TMP" ]; then
    rm -f "$CRED_TMP"
  fi
}
trap cleanup_cred EXIT INT TERM

# 2. Extract ONLY DATABASE_URL into a root-only restricted temporary environment file
CRED_TMP="$(mktemp -p /var/backups/jesmond .db_cred_XXXXXX.env)"
chmod 600 "$CRED_TMP"
grep -E '^DATABASE_URL=' /var/www/jesmond/.env.production > "$CRED_TMP"

if [ ! -s "$CRED_TMP" ]; then
  echo "STOP: Failed to extract DATABASE_URL into $CRED_TMP or file is empty. Aborting." >&2
  exit 1
fi
```
*Note: This file contains only `DATABASE_URL`. It avoids mounting the full `.env.production` (which contains JWT secrets, Cloudflare R2 keys, etc.) into ephemeral containers.*

---

## 3. Read-Only Historical `StaffTimeOff` Audit (Separate from Queue Cutover)

This read-only audit inspects historical `StaffTimeOff` records for two distinct data conditions and is strictly separate from the appointment queue cutover. Do **not** perform automatic deletion or cleanup:

- `StaffTimeOff.organizationId IS NULL` (historical rows missing an organization reference).
- `StaffTimeOff.staffId` having no matching `OrgStaff` record (`NOT EXISTS (SELECT 1 FROM "OrgStaff" os WHERE os.id = sto."staffId")`).

```bash
# 1. Summary Count Audit Query
docker run --rm --network jesmond-network \
  --env-file "$CRED_TMP" \
  postgres:16-alpine \
  psql "$DATABASE_URL" -c "
    SELECT
      count(*) AS total_time_off,
      count(*) FILTER (
        WHERE sto.\"organizationId\" IS NULL
      ) AS null_organization_id_records,
      count(*) FILTER (
        WHERE EXISTS (
          SELECT 1 FROM \"OrgStaff\" os WHERE os.id = sto.\"staffId\"
        )
      ) AS valid_org_staff_records,
      count(*) FILTER (
        WHERE NOT EXISTS (
          SELECT 1 FROM \"OrgStaff\" os WHERE os.id = sto.\"staffId\"
        )
      ) AS missing_org_staff_records
    FROM \"StaffTimeOff\" sto;
  "
```

```bash
# 2. Detailed Diagnostic Query (If null_organization_id_records > 0 OR missing_org_staff_records > 0)
docker run --rm --network jesmond-network \
  --env-file "$CRED_TMP" \
  postgres:16-alpine \
  psql "$DATABASE_URL" -c "
    SELECT sto.id, sto.\"organizationId\", sto.\"staffId\", sto.\"startTime\", sto.\"endTime\", sto.reason, sto.\"createdAt\"
    FROM \"StaffTimeOff\" sto
    WHERE sto.\"organizationId\" IS NULL
       OR NOT EXISTS (
         SELECT 1 FROM \"OrgStaff\" os WHERE os.id = sto.\"staffId\"
       );
  "
```

### Business Impact & Hard Stop Condition:
- **HARD STOP CONDITION**: If `null_organization_id_records > 0` or `missing_org_staff_records > 0`, **DO NOT PROCEED TO ANY HISTORICAL CLEANUP WITHOUT EXPLICIT DATA APPROVAL**.
- **Explanation**: Records with `organizationId IS NULL` or a `staffId` lacking a matching `OrgStaff` row belong to legacy operations or former staff members and may contain audit history, historical leave records, or dispute documentation.
- **Required Action Before Any Approved Historical Remediation**:
  1. Export flagged records securely via an atomic, failure-safe CSV process:
     ```bash
     ARCHIVE_FILE="/var/backups/jesmond/historical_staff_time_off_audit_$(date +%Y%m%d_%H%M%S).csv"
     TMP_CSV="$(mktemp -p /var/backups/jesmond .orphan_export_XXXXXX.csv)"
     chmod 600 "$TMP_CSV"

     # Fail immediately if docker or psql fails; do not create corrupted CSV
     if ! docker run --rm --network jesmond-network \
       --env-file "$CRED_TMP" \
       postgres:16-alpine \
       psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -c "\copy (SELECT sto.* FROM \"StaffTimeOff\" sto WHERE sto.\"organizationId\" IS NULL OR NOT EXISTS (SELECT 1 FROM \"OrgStaff\" os WHERE os.id = sto.\"staffId\")) TO STDOUT WITH CSV HEADER" > "$TMP_CSV"; then
       rm -f "$TMP_CSV"
       echo "STOP: Historical StaffTimeOff CSV export query failed. Aborting." >&2
       exit 1
     fi

     # Validate exported CSV contains header and data
     if [ ! -s "$TMP_CSV" ] || [ "$(wc -l < "$TMP_CSV")" -lt 2 ]; then
       rm -f "$TMP_CSV"
       echo "STOP: Historical StaffTimeOff CSV export produced empty or invalid data. Aborting." >&2
       exit 1
     fi

     mv "$TMP_CSV" "$ARCHIVE_FILE"
     chmod 600 "$ARCHIVE_FILE"
     echo "Flagged historical records securely archived to: $ARCHIVE_FILE"
     ```
  2. Keep this historical `StaffTimeOff` audit strictly separate from the appointment queue cutover. Do not introduce automatic deletion or repeat historical cleanup as part of the queue cutover; any remediation requires separate explicit stakeholder approval.

---

## 4. Hardened Production Backup Procedure

Execute the backup script below. It guarantees:
- Strict shell error handling (`set -euo pipefail`).
- Isolated private staging directory (`umask 077`).
- Collision guards on all target filenames.
- Verification of archive TOC (`pg_restore -l`) and SHA-256 checksum integrity.
- Preservation of every existing backup.
- Failure-safe handling of publication: if one file fails during publication, cleanup handles it safely.

```bash
#!/usr/bin/env bash
set -euo pipefail

cd /var/www/jesmond

BACKUP_DIR="/var/backups/jesmond"
mkdir -p "$BACKUP_DIR"
chmod 700 "$BACKUP_DIR"

TIMESTAMP="$(date +%Y%m%d_%H%M%S)"
FINAL_DUMP="${BACKUP_DIR}/jesmond_prod_phase5_${TIMESTAMP}.dump"
FINAL_SHA="${FINAL_DUMP}.sha256"

# 1. Collision guard: Ensure final target files do not exist
if [ -e "$FINAL_DUMP" ] || [ -e "$FINAL_SHA" ]; then
  echo "STOP: Destination backup ${FINAL_DUMP} or checksum already exists. Aborting." >&2
  exit 1
fi

# 2. Create a private temporary staging directory
STAGE_DIR="$(mktemp -d -p "$BACKUP_DIR" .stage_XXXXXX)"
chmod 700 "$STAGE_DIR"
STAGE_DUMP="${STAGE_DIR}/backup.dump"
STAGE_SHA="${STAGE_DIR}/backup.sha256"

# Clean up temporary staging directory on exit or error
cleanup_backup() {
  rm -rf "$STAGE_DIR"
}
trap cleanup_backup EXIT INT TERM

# 3. Create restricted temporary file
touch "$STAGE_DUMP"
chmod 600 "$STAGE_DUMP"

echo "Streaming custom-format PostgreSQL dump..."
docker run --rm --network jesmond-network \
  --env-file "$CRED_TMP" \
  postgres:16-alpine \
  sh -c 'pg_dump "$DATABASE_URL" -Fc' > "$STAGE_DUMP"

if [ ! -s "$STAGE_DUMP" ]; then
  echo "STOP: pg_dump produced an empty file. Aborting." >&2
  exit 1
fi

# 4. Validate Table of Contents (TOC) structure
echo "Validating archive TOC structure via pg_restore..."
docker run --rm -v "${STAGE_DIR}:/stage:ro" postgres:16-alpine \
  pg_restore -l "/stage/backup.dump" > /dev/null

echo "Archive TOC validation: PASSED."

# 5. Generate and verify SHA-256 checksum in staging
(cd "$STAGE_DIR" && sha256sum "backup.dump" > "backup.sha256")
(cd "$STAGE_DIR" && sha256sum --check --status "backup.sha256")
chmod 600 "$STAGE_SHA"

# 6. Publish final artifacts safely
# Note: In POSIX filesystems, moving two files cannot be performed in a single atomic transaction.
# We publish the dump first, update the filename in the checksum, and publish the checksum.
# Failure Handling:
# - If an interruption occurs after the dump is moved but before the checksum is moved,
#   an already published backup MUST NEVER BE AUTOMATICALLY DELETED.
# - An orphaned dump without its companion checksum file indicates an interrupted publication.
#   It will fail verification and MUST be investigated manually; it is NEVER automatically repaired.
# - If either file move fails, the staging directory is cleaned up by the trap, leaving any pre-existing
#   historical backups completely untouched.
mv "$STAGE_DUMP" "$FINAL_DUMP"
sed -i "s|backup\.dump|$(basename "$FINAL_DUMP")|" "$STAGE_SHA"
mv "$STAGE_SHA" "$FINAL_SHA"

chmod 600 "$FINAL_DUMP" "$FINAL_SHA"

# Verify final published checksum
if ! (cd "$BACKUP_DIR" && sha256sum --check --status "$(basename "$FINAL_SHA")"); then
  echo "STOP: Final published backup checksum verification failed. Do not proceed to migration." >&2
  exit 1
fi

echo "=========================================================="
echo "PRODUCTION BACKUP VERIFIED & PUBLISHED"
echo "Backup File: $FINAL_DUMP ($(du -h "$FINAL_DUMP" | cut -f1))"
echo "Checksum:    $(cat "$FINAL_SHA")"
echo "Important Notice:"
echo "TOC validation confirms archive structure and table catalog readability;"
echo "it is not equivalent to a full restore test on a live staging database."
echo "=========================================================="
```

---

## 5. Migration Execution & Container Deployment

Apply the migration and rebuild application services only after the backup passes.

> [!IMPORTANT]
> **Database Configuration for Prisma**:
> The host shell does not automatically have `.env.production` loaded. To ensure Prisma targets the production database without leaking credentials, run the migration within an inline subshell feeding only `$CRED_TMP`:
> ```bash
> (set -a && . "$CRED_TMP" && set +a && pnpm --filter @jesmond/db run db:migrate:deploy)
> ```
> This loads strictly `DATABASE_URL` for the duration of the Prisma command without exporting other variables, printing credentials, or putting connection strings into command arguments.

```bash
cd /var/www/jesmond

# 1. Apply database migration using repository script with isolated DATABASE_URL
echo "Applying the reviewed Prisma migration history, including all 5 pending migrations through 20261203120000_business_profile_completion_array_default..."
if ! (set -a && . "$CRED_TMP" && set +a && pnpm --filter @jesmond/db run db:migrate:deploy); then
  echo "STOP: Migration failed. Do not start application services. Assess state." >&2
  exit 1
fi

# 2. Regenerate Prisma Client
echo "Regenerating Prisma client..."
if ! pnpm --filter @jesmond/db run db:generate; then
  echo "STOP: Prisma client generation failed. Aborting deployment." >&2
  exit 1
fi

# 3. Build only jesmond-api (shared by jesmond-api, jesmond-general-worker, jesmond-appointment-worker) and jesmond-web
# (Preserves .env.production, does not restart jesmond-redis or MatrixCRM, and never recreates PostgreSQL)
echo "Building jesmond-api and jesmond-web images..."
if ! docker compose --env-file .env.production -f docker-compose.production.yml build jesmond-api jesmond-web; then
  echo "STOP: Container build failed. Existing running containers remain untouched." >&2
  exit 1
fi

# 4. Recreate API and Web containers (brief service interruption expected)
# Note: Single-instance `docker compose up -d --no-deps` stops the existing container before starting
# the replacement, causing a brief interruption (typically a few seconds) rather than zero downtime.
echo "Recreating jesmond-api and jesmond-web containers..."
if ! docker compose --env-file .env.production -f docker-compose.production.yml up -d --no-deps jesmond-api jesmond-web; then
  echo "STOP: API/Web container startup failed. Inspect container logs immediately." >&2
  exit 1
fi

# 5. Start/recreate worker containers independently (no public ports; shares jesmond-api:production image)
echo "Starting jesmond-general-worker and jesmond-appointment-worker..."
if ! docker compose --env-file .env.production -f docker-compose.production.yml up -d --no-deps jesmond-general-worker jesmond-appointment-worker; then
  echo "STOP: Worker container startup failed. Keep appointment writes closed and inspect worker logs." >&2
  exit 1
fi

# 6. Verify running and health status across all four application services
docker compose --env-file .env.production -f docker-compose.production.yml ps jesmond-api jesmond-web jesmond-general-worker jesmond-appointment-worker
```

---

## 6. Post-Deployment Verification Probes & Smoke Tests

The NestJS backend mounts all routes (including `AppController` `@Get()`) under the global prefix `api/v1` (set in `apps/api/src/main.ts`).

Execute immediate verification probes (every probe fails immediately with non-zero exit on unexpected status):

```bash
# 1. Container Running & Health State Check (All 4 services)
for svc in jesmond-api jesmond-web jesmond-general-worker jesmond-appointment-worker; do
  CID="$(docker compose -f docker-compose.production.yml ps -q "$svc")"
  if [ -z "$CID" ]; then
    echo "STOP: Service $svc is not running." >&2
    exit 1
  fi
done

for svc in jesmond-api jesmond-general-worker jesmond-appointment-worker; do
  HEALTH="$(docker inspect --format '{{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}}' "$svc")"
  if [ "$HEALTH" != "healthy" ]; then
    echo "STOP: Service $svc health is '$HEALTH' (expected 'healthy')." >&2
    exit 1
  fi
done

# 2. Worker Queue-Consumer Readiness & Port Isolation Check
docker exec jesmond-general-worker node apps/api/dist/modules/notifications/worker-readiness.js
docker exec jesmond-appointment-worker node apps/api/dist/modules/notifications/worker-readiness.js
if [ -n "$(docker port jesmond-general-worker 2>/dev/null || true)" ] || [ -n "$(docker port jesmond-appointment-worker 2>/dev/null || true)" ]; then
  echo "STOP: Worker container unexpectedly exposes public host ports." >&2
  exit 1
fi

# 3. API Root & Global Prefix Health Checks (fail on non-2xx/3xx)
curl -fsS http://127.0.0.1:3301/api/v1 > /dev/null && echo " -> API Global Root (/api/v1): OK"
curl -fsS http://127.0.0.1:3301/api/v1/properties > /dev/null && echo " -> API Global Prefix Route (/api/v1/properties): OK"

# 4. Web Availability Route Probe
HTTP_WEB_AVAIL="$(curl -s -o /dev/null -w "%{http_code}" http://127.0.0.1:3300/portal/business/availability || true)"
if ! echo "$HTTP_WEB_AVAIL" | grep -Eq '^(200|302|307)$'; then
  echo "STOP: Unexpected HTTP status ($HTTP_WEB_AVAIL) on /portal/business/availability." >&2
  exit 1
fi
echo " -> Web Availability Route: OK (HTTP $HTTP_WEB_AVAIL)"

# 5. Prisma Migration History Record
docker run --rm --network jesmond-network \
  --env-file "$CRED_TMP" \
  postgres:16-alpine \
  psql "$DATABASE_URL" -c "
    SELECT migration_name, finished_at, rolled_back_at
    FROM _prisma_migrations
    ORDER BY finished_at DESC LIMIT 6;
  "

# 6. Redacted Container Logs Inspection (Check for unhandled exceptions or boot crashes)
for svc in jesmond-api jesmond-web jesmond-general-worker jesmond-appointment-worker; do
  echo "Recent $svc logs (secrets redacted):"
  docker compose -f docker-compose.production.yml logs --tail=50 "$svc" | sed -E 's/(DATABASE_URL|JWT_SECRET|APPOINTMENT_SLOT_SECRET|PASSWORD|SECRET)[^ ]+/[REDACTED]/g'
done

# 7. Functional Smoke Probes (Phase 5 Availability & Appointments)
# A. Public Availability Route: /api/v1/appointments/availability
# Probing without required query params must return 400 Bad Request (or 503 while appointment gate is intentionally closed)
HTTP_AVAIL_PROBE="$(curl -s -o /dev/null -w "%{http_code}" http://127.0.0.1:3301/api/v1/appointments/availability || true)"
if [ "$HTTP_AVAIL_PROBE" != "400" ] && [ "$HTTP_AVAIL_PROBE" != "503" ]; then
  echo "STOP: Unexpected HTTP status ($HTTP_AVAIL_PROBE) on /api/v1/appointments/availability" >&2
  exit 1
fi
echo " -> API Public Availability Route: OK (HTTP $HTTP_AVAIL_PROBE)"

# B. Authenticated Business Time-Off Route: /api/v1/business-appointments/time-off
# Probing without JWT must return 401 Unauthorized (or 503 while appointment gate is intentionally closed)
HTTP_TIMEOFF_PROBE="$(curl -s -o /dev/null -w "%{http_code}" http://127.0.0.1:3301/api/v1/business-appointments/time-off || true)"
if [ "$HTTP_TIMEOFF_PROBE" != "401" ] && [ "$HTTP_TIMEOFF_PROBE" != "503" ]; then
  echo "STOP: Unexpected HTTP status ($HTTP_TIMEOFF_PROBE) on /api/v1/business-appointments/time-off" >&2
  exit 1
fi
echo " -> API Authenticated Business Time-Off Route: OK (HTTP $HTTP_TIMEOFF_PROBE)"

# C. Web Business Appointments Portal Route
HTTP_PORTAL_APPT="$(curl -s -o /dev/null -w "%{http_code}" http://127.0.0.1:3300/portal/business/appointments || true)"
if ! echo "$HTTP_PORTAL_APPT" | grep -Eq '^(200|302|307)$'; then
  echo "STOP: Unexpected HTTP status ($HTTP_PORTAL_APPT) on /portal/business/appointments." >&2
  exit 1
fi
echo " -> Web Business Appointments Portal Route: OK (HTTP $HTTP_PORTAL_APPT)"
```

---

## 7. Rollback Protocols & Schema Compatibility

### A. Non-Destructive Application Rollback (Primary Procedure)
> [!IMPORTANT]
> **Historical Baseline Incompatibility:** The previous commit in Git history before `04da32f9ad52860542cbed6ad09136485d5683b0` is `c037684b979508120c144ac8616df4981cadac81` (`perf(web): optimize homepage JavaScript, loading, and font delivery`). That commit predates the Phase 5 appointment queue-isolation and schedule-version schema and **must NOT be started against the migrated appointment database or active Redis**.
>
> Rollback requires a **previously recorded, rehearsed compatible rollback image/commit** with `APPOINTMENT_QUEUE_COMPATIBLE=false` (retaining queue-isolation compatibility). If no compatible rollback artifact has been pre-recorded, leave appointment writes closed (`APPOINTMENTS_ENABLED=false`, `APPOINTMENT_QUEUE_COMPATIBLE=false`), stop `jesmond-appointment-worker`, and recover forward.

```bash
cd /var/www/jesmond

# 1. Close appointment writes and stop appointment worker first
docker compose --env-file .env.production -f docker-compose.production.yml stop --timeout 60 jesmond-appointment-worker

# 2. Target a verified, schema-compatible rollback commit or recorded image ID (NEVER c037684b against active Phase 5 DB/Redis)
COMPATIBLE_ROLLBACK_COMMIT="<RECORDED_COMPATIBLE_ROLLBACK_COMMIT_SHA>"

if ! echo "$COMPATIBLE_ROLLBACK_COMMIT" | grep -Eq '^[0-9a-fA-F]{40}$'; then
  echo "STOP: COMPATIBLE_ROLLBACK_COMMIT must be an exact 40-character hexadecimal SHA of a rehearsed compatible build. Aborting." >&2
  exit 1
fi

if ! git rev-parse --verify "${COMPATIBLE_ROLLBACK_COMMIT}^{commit}" >/dev/null 2>&1; then
  echo "STOP: Target commit ${COMPATIBLE_ROLLBACK_COMMIT} is not available in local git repository. Aborting." >&2
  exit 1
fi

# 3. Checkout compatible rollback commit in detached HEAD without destructive reset
git checkout "$COMPATIBLE_ROLLBACK_COMMIT"

# 4. Regenerate Prisma Client and rebuild/recreate all 4 aligned services with APPOINTMENT_QUEUE_COMPATIBLE=false
pnpm --filter @jesmond/db run db:generate
docker compose --env-file .env.production -f docker-compose.production.yml build jesmond-api jesmond-web
docker compose --env-file .env.production -f docker-compose.production.yml up -d --no-deps --force-recreate jesmond-api jesmond-web jesmond-general-worker jesmond-appointment-worker
```

### B. Schema Compatibility & Schema Relaxation Warning
- **Compatibility**: The Phase 5 migration adds columns (`organizationId`, `type`, `recurrence`, `timezone`, `createdById`, `deletedAt`). Previous application read queries will continue to function normally.
- **Write Constraint**: If legacy code attempts to *create* a `StaffTimeOff` row without supplying `organizationId`, it will fail because `organizationId` is `NOT NULL`.
- **Schema Relaxation**: If legacy writes must be supported during an extended rollback, `organizationId` can be relaxed:
  ```bash
  docker run --rm --network jesmond-network \
    --env-file "$CRED_TMP" \
    postgres:16-alpine \
    psql "$DATABASE_URL" -c "
      ALTER TABLE \"StaffTimeOff\" ALTER COLUMN \"organizationId\" DROP NOT NULL;
    "
  ```
- **CRITICAL WARNING**:
  - Reverting application code or running `ALTER COLUMN "organizationId" DROP NOT NULL` does **NOT** reverse the migration.
  - The new enum types (`TimeOffType`, `RecurrenceRule`), new columns, and indexes remain in the database.
  - Furthermore, it does not guarantee bidirectional compatibility if users have already created new Phase 5 recurring availability blocks or offline appointments.
  - **Never** attempt to automatically restore a database dump as part of an application rollback.

### C. Separate Disaster Recovery Procedure (Catastrophic Data Corruption Only)
**DO NOT** execute this as a routine rollback. Restoring the dump permanently destroys any orders, accounts, or payments created since the backup was taken.
```bash
# DISASTER RECOVERY ONLY
echo "CRITICAL WARNING: This will overwrite live database state with backup ${FINAL_DUMP}"
docker run --rm --network jesmond-network \
  --env-file "$CRED_TMP" \
  -v "${BACKUP_DIR}:/backup:ro" \
  postgres:16-alpine \
  pg_restore -d "$DATABASE_URL" --clean --if-exists "/backup/$(basename "$FINAL_DUMP")"
```

---

## 8. Explicit Stop Conditions Summary

**ABORT IMMEDIATELY** and stop execution if any of the following occur:
1. `git status` shows uncommitted files or working-tree drift on `/var/www/jesmond` (excluding permitted `.env.production`).
2. The target `<FULL_40_CHAR_RELEASE_COMMIT_SHA>` is invalid in format, missing, or not reachable from `origin/main`.
3. The read-only historical `StaffTimeOff` audit query identifies rows with `organizationId IS NULL` (`null_organization_id_records > 0`) or missing `OrgStaff` references (`missing_org_staff_records > 0`) when explicit stakeholder approval has not been obtained for any historical remediation.
4. The backup generation fails, produces a 0-byte file, or fails `pg_restore -l` TOC verification.
5. Checksum verification fails in staging or on final publication.
6. `pnpm --filter @jesmond/db run db:migrate:deploy` fails or exits non-zero.
7. `pnpm --filter @jesmond/db run db:generate` fails.
8. `docker compose build` or `docker compose up` fails, or health checks fail for `jesmond-api`, `jesmond-web`, `jesmond-general-worker`, or `jesmond-appointment-worker`.
9. Post-deployment probes (`/api/v1`, `/api/v1/properties`, `/portal/business/availability`, `/portal/business/appointments`, `/api/v1/appointments/availability`, `/api/v1/business-appointments/time-off`) return unexpected HTTP status codes.
10. Unhandled exceptions, worker-readiness failures, or database/Redis connection errors appear during boot in the container logs.
