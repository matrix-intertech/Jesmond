# One-Time Organization ADMIN Bootstrap Runbook

This runbook documents the manual, one-time execution of `scripts/production/bootstrap-organization-admin.sh` to promote `shikharshaurya.01@gmail.com` (`c921ebfb-7a57-496c-ac7b-3a68c176ff98`) from `ORG_STAFF` to `ADMIN` in `Jesmond Demo Retail Store` (`14f9a57a-a209-4e8e-b4f6-4ed86d5f86fb`) via the server-side `AdminService` CLI inside `jesmond-api` (**no manual Bearer JWT required**).

> **One-Time Operation:** Both the server-side CLI (`bootstrap-org-admin.cli.js`) and `POST /api/v1/admin/organizations/:organizationId/bootstrap-admin` succeed **only** when the organization has zero active `ADMIN` memberships. Any repeat call fails with conflict (`409` / exit `1`). This script never runs automatically during startup, deployment, Docker builds, migrations, or CI.

---

## 1. Prerequisites
- SSH/Docker administration access on the production VPS (`/var/www/jesmond`).
- The `jesmond-api` container must be running an image built with `apps/api/dist/modules/admin/bootstrap-org-admin.cli.js`.
- No `SUPER_ADMIN_TOKEN` or Bearer JWT is required; authorization is enforced via VPS/container access plus explicit confirmation phrase `BOOTSTRAP-ADMIN-14F9A57A`.

## 2. Dry-Run Command (Default)
```bash
bash /var/www/jesmond/scripts/production/bootstrap-organization-admin.sh --dry-run
```
Performs read-only PostgreSQL preflight checks (`OrgStaff` role = `ORG_STAFF`, active `ADMIN` count = `0`) and runs the server-side CLI in `--dry-run` mode inside `jesmond-api` without modifying any database records.

## 3. Actual Execution Command
```bash
bash /var/www/jesmond/scripts/production/bootstrap-organization-admin.sh --execute
```
Enter confirmation phrase `BOOTSTRAP-ADMIN-14F9A57A` when prompted. The script runs read-only preflight checks, executes `AdminService.bootstrapOrganizationAdminFromCli` atomically inside `jesmond-api`, and verifies both `OrgStaff` and `AuditLog` (`admin.organization.admin_bootstrapped`, `actorType = SYSTEM`, `source = SERVER_CLI`).

## 4. Expected Outcomes
- **Success (exit `0`):**
  Prints `[CLI] Promoted membership c921ebfb-7a57-496c-ac7b-3a68c176ff98 to ADMIN`, `[CLI] AuditLog ID: ...`, and `SUCCESS: Organization ADMIN bootstrap completed and verified.`
- **Failure cases (non-zero exit):**
  - Missing `docker`, `.env.production`, or `docker-compose.production.yml` (fails closed).
  - Confirmation phrase mismatch (`Aborted: confirmation phrase did not match.`).
  - Organization already has an active `ADMIN` membership (`ConflictException`).
  - Organization or active `OrgStaff` membership not found/mismatched (`NotFoundException`).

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
