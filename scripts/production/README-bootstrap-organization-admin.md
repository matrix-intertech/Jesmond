# One-Time Organization ADMIN Bootstrap Runbook

This runbook documents the manual, one-time execution of `scripts/production/bootstrap-organization-admin.sh` to promote `shikharshaurya.01@gmail.com` (`c921ebfb-7a57-496c-ac7b-3a68c176ff98`) from `ORG_STAFF` to `ADMIN` in `Jesmond Demo Retail Store` (`14f9a57a-a209-4e8e-b4f6-4ed86d5f86fb`) via the authenticated `SUPER_ADMIN` API endpoint.

> **One-Time Operation:** `POST /api/v1/admin/organizations/:organizationId/bootstrap-admin` succeeds **only** when the organization has zero active `ADMIN` memberships. Any repeat call returns `409 Conflict`. This script never runs automatically during startup, deployment, Docker builds, migrations, or CI.

---

## 1. Prerequisites
- The API image containing `POST /api/v1/admin/organizations/:organizationId/bootstrap-admin` must be deployed and healthy.
- An authenticated **platform `SUPER_ADMIN`** (`UserRole.SUPER_ADMIN`) JWT access token.
- The operator account must **not** be the target user (`c883d2d9-5fc4-4482-abfe-23c8b57c46d4`); self-promotion is blocked (`403`).

## 2. Transfer Script to the VPS
```bash
scp scripts/production/bootstrap-organization-admin.sh <operator>@<vps-host>:/var/www/jesmond/scripts/production/
ssh <operator>@<vps-host> "chmod +x /var/www/jesmond/scripts/production/bootstrap-organization-admin.sh"
```

## 3. Configure API Base URL & Token Securely
Do **not** commit or store tokens on disk. Supply the token via environment variable for the single command invocation or enter it at the hidden interactive prompt:
```bash
export API_BASE_URL="https://api.jesmond.com.au" # or http://127.0.0.1:3301 directly on the VPS
read -rsp "SUPER_ADMIN_TOKEN: " SUPER_ADMIN_TOKEN
export SUPER_ADMIN_TOKEN
echo
```

## 4. Dry-Run Command (Default)
```bash
/var/www/jesmond/scripts/production/bootstrap-organization-admin.sh --dry-run
```
Performs read-only preflight checks (`OrgStaff` role = `ORG_STAFF`, active `ADMIN` count = `0`) and prints the target details and JSON payload without sending the `POST` request.

## 5. Actual Execution Command
```bash
/var/www/jesmond/scripts/production/bootstrap-organization-admin.sh --execute
```
Enter confirmation phrase `BOOTSTRAP-ADMIN-14F9A57A` when prompted.

## 6. Expected Responses
- **Success (`201 Created`):**
  Returns `{ "membership": { "id": "c921ebfb-7a57-496c-ac7b-3a68c176ff98", "role": "ADMIN", ... }, "auditLogId": "..." }`.
- **Failure cases:**
  - `403 Forbidden`: Caller is not `SUPER_ADMIN` or attempted self-promotion.
  - `404 Not Found`: Organization or active `OrgStaff` membership not found/mismatched.
  - `409 Conflict`: Organization already has an active `ADMIN` membership.

## 7. Manual Read-Only Verification (`OrgStaff` & `AuditLog`)
```bash
set -a && source /var/www/jesmond/.env.production && set +a
docker run --rm --network jesmond-network -e DATABASE_URL="$DATABASE_URL" postgres:15-alpine sh -c '
  psql "$DATABASE_URL" -c '\''
    SELECT id, "userId", "organizationId", role, permissions, "retailBranchId", "updatedAt"
    FROM "OrgStaff"
    WHERE id = '\'''\''c921ebfb-7a57-496c-ac7b-3a68c176ff98'\'''\'';
  '\'' -c '\''
    SELECT id, "actorId", action, "resourceType", "resourceId", changes, "createdAt"
    FROM "AuditLog"
    WHERE action = '\'''\''admin.organization.admin_bootstrapped'\'''\''
      AND "resourceId" = '\'''\''c921ebfb-7a57-496c-ac7b-3a68c176ff98'\'''\''
    ORDER BY "createdAt" DESC;
  '\''
'
```

## 8. Timeout Recovery Procedure
If `curl` times out or returns a transport error:
1. **Do not retry the `POST` automatically.**
2. Run the read-only `SELECT` queries in Section 7 to check whether `OrgStaff.role` is already `ADMIN` and whether `AuditLog` recorded `admin.organization.admin_bootstrapped`.
3. Only if `role` is still `ORG_STAFF` and no `AuditLog` row was written should you re-run `--execute`.
