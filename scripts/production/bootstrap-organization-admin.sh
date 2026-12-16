#!/usr/bin/env bash
set -euo pipefail

# One-time manual production script to bootstrap the initial ADMIN membership
# for Jesmond Demo Retail Store via the authenticated SUPER_ADMIN API endpoint.
# Defaults to --dry-run. Requires --execute and explicit confirmation phrase.

ORG_ID="14f9a57a-a209-4e8e-b4f6-4ed86d5f86fb"
USER_ID="c883d2d9-5fc4-4482-abfe-23c8b57c46d4"
MEMBERSHIP_ID="c921ebfb-7a57-496c-ac7b-3a68c176ff98"
TARGET_EMAIL="shikharshaurya.01@gmail.com"
EXPECTED_CURRENT_ROLE="ORG_STAFF"
TARGET_ROLE="ADMIN"
REASON="One-time bootstrap of initial organization ADMIN for Jesmond Demo Retail Store"
CONFIRM_PHRASE="BOOTSTRAP-ADMIN-14F9A57A"

MODE="dry-run"
API_BASE_URL="${API_BASE_URL:-https://api.jesmond.com.au}"
COMPOSE_FILE="${COMPOSE_FILE:-/var/www/jesmond/docker-compose.production.yml}"
ENV_FILE="${ENV_FILE:-/var/www/jesmond/.env.production}"

for arg in "$@"; do
  case "$arg" in
    --execute) MODE="execute" ;;
    --dry-run) MODE="dry-run" ;;
    *)
      echo "ERROR: Unknown argument: $arg" >&2
      echo "Usage: $0 [--dry-run | --execute]" >&2
      exit 2
      ;;
  esac
done

ENDPOINT="${API_BASE_URL%/}/api/v1/admin/organizations/${ORG_ID}/bootstrap-admin"

echo "============================================================"
echo "Jesmond 2.0 — One-Time Organization ADMIN Bootstrap"
echo "============================================================"
echo "Mode            : ${MODE}"
echo "Endpoint        : POST ${ENDPOINT}"
echo "Organization ID : ${ORG_ID}"
echo "User ID         : ${USER_ID} (${TARGET_EMAIL})"
echo "Membership ID   : ${MEMBERSHIP_ID}"
echo "Current Role    : ${EXPECTED_CURRENT_ROLE}"
echo "Target Role     : ${TARGET_ROLE}"
echo "============================================================"

# Helper: run a read-only SQL query against DATABASE_URL without exposing it in host process args
run_readonly_sql() {
  local sql="$1"
  if command -v psql >/dev/null 2>&1; then
    DATABASE_URL="${DATABASE_URL}" sh -c 'psql "$DATABASE_URL" -Atc "$1"' _ "${sql}"
  else
    docker run --rm --network jesmond-network -e DATABASE_URL="${DATABASE_URL}" \
      postgres:15-alpine sh -c 'psql "$DATABASE_URL" -Atc "$1"' _ "${sql}"
  fi
}

# Step 1: Read-only preflight checks (fail-closed in --execute mode)
DB_PREFLIGHT_READY=false
if [[ -f "${ENV_FILE}" ]]; then
  set -a
  # shellcheck disable=SC1090
  source "${ENV_FILE}"
  set +a
fi

if [[ -n "${DATABASE_URL:-}" ]] && (command -v psql >/dev/null 2>&1 || command -v docker >/dev/null 2>&1); then
  DB_PREFLIGHT_READY=true
  echo "[Preflight] Checking current OrgStaff state (READ-ONLY SELECT)..."

  PREFLIGHT_ROLE=$(run_readonly_sql \
    "SELECT role FROM \"OrgStaff\" WHERE id = '${MEMBERSHIP_ID}' AND \"organizationId\" = '${ORG_ID}' AND \"userId\" = '${USER_ID}' AND \"deletedAt\" IS NULL;")
  ACTIVE_ADMIN_COUNT=$(run_readonly_sql \
    "SELECT count(*) FROM \"OrgStaff\" WHERE \"organizationId\" = '${ORG_ID}' AND role = 'ADMIN' AND \"deletedAt\" IS NULL;")

  echo "[Preflight] Target membership role : ${PREFLIGHT_ROLE:-<NOT FOUND>}"
  echo "[Preflight] Active ADMIN count     : ${ACTIVE_ADMIN_COUNT}"

  if [[ "${PREFLIGHT_ROLE}" != "${EXPECTED_CURRENT_ROLE}" ]]; then
    echo "ERROR: Target membership role is '${PREFLIGHT_ROLE:-MISSING}', expected '${EXPECTED_CURRENT_ROLE}'." >&2
    exit 1
  fi
  if [[ "${ACTIVE_ADMIN_COUNT}" != "0" ]]; then
    echo "ERROR: Organization already has ${ACTIVE_ADMIN_COUNT} active ADMIN(s). Aborting." >&2
    exit 1
  fi
else
  if [[ "${MODE}" == "execute" ]]; then
    echo "ERROR: Cannot run mandatory read-only DB preflight in --execute mode (missing ${ENV_FILE}, DATABASE_URL, or psql/docker)." >&2
    exit 1
  fi
  echo "[Preflight] ENV_FILE/DATABASE_URL or psql/docker not available locally; skipping local DB preflight (dry-run only)."
  echo "[Preflight] Run the read-only SELECT checks from README-bootstrap-organization-admin.md before --execute."
fi

PAYLOAD=$(cat <<JSON
{"userId":"${USER_ID}","membershipId":"${MEMBERSHIP_ID}","reason":"${REASON}"}
JSON
)

if [[ "${MODE}" == "dry-run" ]]; then
  echo "[DRY-RUN] No POST request sent and no database records modified."
  echo "[DRY-RUN] Would send POST ${ENDPOINT}"
  echo "[DRY-RUN] Payload: ${PAYLOAD}"
  exit 0
fi

# Step 2: Obtain SUPER_ADMIN token securely (never hardcoded)
TOKEN="${SUPER_ADMIN_TOKEN:-}"
if [[ -z "${TOKEN}" ]]; then
  read -rsp "Enter SUPER_ADMIN bearer token: " TOKEN
  echo
fi
if [[ -z "${TOKEN}" ]]; then
  echo "ERROR: SUPER_ADMIN_TOKEN is required." >&2
  exit 1
fi

# Step 3: Explicit operator confirmation
read -rp "Type '${CONFIRM_PHRASE}' to execute one-time promotion: " INPUT_CONFIRM
if [[ "${INPUT_CONFIRM}" != "${CONFIRM_PHRASE}" ]]; then
  echo "Aborted: confirmation phrase did not match." >&2
  exit 1
fi

# Step 4: Execute POST (never auto-retry on timeout)
HTTP_BODY_FILE="$(mktemp)"
trap 'rm -f "${HTTP_BODY_FILE}"' EXIT

set +e
HTTP_CODE=$(curl -sS -o "${HTTP_BODY_FILE}" -w "%{http_code}" --max-time 30 \
  -X POST "${ENDPOINT}" \
  -H "Authorization: Bearer ${TOKEN}" \
  -H "Content-Type: application/json" \
  -d "${PAYLOAD}")
CURL_EXIT=$?
set -e

if [[ ${CURL_EXIT} -ne 0 ]]; then
  echo "ERROR: Transport error or timeout (curl exit ${CURL_EXIT})." >&2
  echo "DO NOT automatically retry this POST." >&2
  echo "Verify OrgStaff role and AuditLog in PostgreSQL (read-only) before taking further action." >&2
  exit 1
fi

echo "[Response] HTTP ${HTTP_CODE}"
cat "${HTTP_BODY_FILE}"
echo

if [[ "${HTTP_CODE}" != "200" && "${HTTP_CODE}" != "201" ]]; then
  echo "ERROR: Bootstrap request failed with HTTP ${HTTP_CODE}." >&2
  exit 1
fi

# Step 5: Read-only post-execution verification
if [[ "${DB_PREFLIGHT_READY}" == "true" ]]; then
  echo "[Post-Check] Verifying OrgStaff role and AuditLog (READ-ONLY SELECT)..."
  POST_ROLE=$(run_readonly_sql \
    "SELECT role FROM \"OrgStaff\" WHERE id = '${MEMBERSHIP_ID}' AND \"organizationId\" = '${ORG_ID}' AND \"userId\" = '${USER_ID}' AND \"deletedAt\" IS NULL;")
  AUDIT_COUNT=$(run_readonly_sql \
    "SELECT count(*) FROM \"AuditLog\" WHERE action = 'admin.organization.admin_bootstrapped' AND \"resourceId\" = '${MEMBERSHIP_ID}' AND changes->>'organizationId' = '${ORG_ID}' AND changes->>'targetUserId' = '${USER_ID}';")
  echo "[Post-Check] Membership role : ${POST_ROLE}"
  echo "[Post-Check] AuditLog count  : ${AUDIT_COUNT}"
  if [[ "${POST_ROLE}" != "${TARGET_ROLE}" || ! "${AUDIT_COUNT}" =~ ^[0-9]+$ || "${AUDIT_COUNT}" -lt 1 ]]; then
    echo "ERROR: Post-execution verification failed." >&2
    exit 1
  fi
fi

echo "SUCCESS: Organization ADMIN bootstrap completed and verified."
