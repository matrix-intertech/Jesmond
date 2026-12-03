# CODEX START HERE — JESMOND 2.0 QUICK ENTRY GUIDE

> **To OpenAI Codex:** Welcome to Jesmond 2.0. This file is your initial orientation guide.  
> Read this document first, then review `CODEX_CONTEXT.md` for complete technical specifications.

---

## 1. What is Jesmond?
Jesmond 2.0 is an Australian marketplace platform connecting university students and residents with:
- **Verified Accommodation:** Student apartments, studio units, and private room rentals.
- **Local Services (Appointments):** Beauty, automotive mechanics, health, and professional consultations.
- **Local Dining:** Food orders for **in-person cash collection / delivery only**.
- **Retail & POS:** Local merchant directories, in-store POS, inventory tracking, and barcode scanning.

---

## 2. Technology Stack At A Glance
- **Monorepo:** Turborepo 2.10 + pnpm 9.15 workspaces
- **Frontend:** Next.js 14/16 (App Router, Standalone mode, React 19, Tailwind CSS 3.4) in `apps/web`
- **Backend:** NestJS 11 (Express, Passport JWT, BullMQ, Pino logging) in `apps/api`
- **Database:** PostgreSQL 15/16 with Prisma ORM 5.22 in `packages/db`
- **Cache / Queues:** Redis 7 + BullMQ
- **Deployment:** Docker Compose (`docker-compose.production.yml`) on Ubuntu VPS behind Nginx

---

## 3. High-Priority Architectural Rules

Codex must **NEVER** violate these business and operational constraints:

1. **Food Ordering is CASH-ONLY:**
   - Customers pay cash on delivery or pickup.
   - **DO NOT** add Stripe, online checkout, payment webhooks, or card payment forms to food ordering.
2. **Appointments Require Manager Approval:**
   - Customer appointments start in `PENDING_APPROVAL` status.
   - They are **never automatically confirmed**. A business operator must approve and assign a staff member (`CONFIRMED`).
3. **Preserve Performance & Zero CLS:**
   - Homepage below-the-fold sections are lazy-loaded via `apps/web/components/marketing/DeferredBelowFold.tsx`.
   - Never import heavy client libraries (like Leaflet or Framer Motion) synchronously into the initial homepage viewport.
   - The Geist font is optimized as `apps/web/app/fonts/GeistVF.woff2` (39.4 KiB).
4. **Disabled Production Feature Flags:**
   - `PAYMENTS_BOOKING=false`
   - `SUBSCRIPTIONS_ENABLED=false`
   - `SUBSCRIPTION_ENFORCEMENT_ENABLED=false`
   - `SUBSCRIPTION_CHECKOUT_ENABLED=false`
   - Do not activate these flags without explicit user authorization.
5. **Appointment notification cutover:**
   - Appointment queues are isolated from general email and WhatsApp queues.
   - Apply `20261130000000_appointment_schedule_version`, `20261130130000_appointment_notification_queue_isolation`, `20261201140000_appointment_notification_log_claim_fencing`, and `20261202100000_offline_appointment_schedule_override` in timestamp order after backup and migration review.
   - Keep appointment writes closed until schema and worker compatibility are verified; the final migration creates required offline override audit evidence.
   - Stop and verify legacy consumers before queue migration; use the migration CLI's fail-closed preflight.
   - `AppointmentReminder.status = SENT` records timer-to-outbox handoff, not provider delivery.
   - The historical baseline is not a compatible rollback for the four-queue architecture. Keep appointment writes closed unless a compatible API-only rollback is available.

---

## 4. Current Git & Production Status
- **Repository Branch:** `main` (synced with `origin/main`)
- **Latest Production Commit:** `c037684b979508120c144ac8616df4981cadac81` ("perf(web): optimize homepage JavaScript, loading, and font delivery")
- **Preserved Uncommitted Files (DO NOT MODIFY OR STAGE):**
  - `apps/web/app/businesses/page.tsx`
  - `scripts/capture_student_screenshots.mjs`

---

## 5. Important Files to Inspect First

| Domain | Key Files |
| :--- | :--- |
| **Comprehensive Context** | `CODEX_CONTEXT.md` (Read immediately after this) |
| **System Architecture** | `docs/ARCHITECTURE.md` (Mermaid diagrams of flows and ERD) |
| **Development Runbook** | `docs/DEVELOPMENT_GUIDE.md` (Local commands and setup) |
| **Database Schema** | `packages/db/prisma/schema.prisma` (110 models, 70 enums) |
| **Backend Bootstrap** | `apps/api/src/main.ts` & `apps/api/src/app.module.ts` |
| **Frontend Homepage** | `apps/web/app/(marketing)/page.tsx` & `DeferredBelowFold.tsx` |
| **Cross-Subdomain SSO** | `apps/web/utils/sso.ts` (PKCE S256 authorization flow) |
| **Appointments Engine** | `apps/api/src/modules/appointments/services/appointments.service.ts` |
| **Production Compose** | `docker-compose.production.yml` |

---

## 6. How Codex Should Approach Tasks
1. Inspect the relevant source files before proposing or writing code.
2. Confirm which workspace is affected (`apps/web`, `apps/api`, or `packages/db`).
3. Make minimal, isolated edits without modifying unrelated files.
4. Verify changes locally via `pnpm --filter web check-types` or `pnpm check-types`.
5. Never expose secrets or credentials in code or commits.
6. Await user confirmation before attempting commits or deployments.

---
*Next Step: Read `CODEX_CONTEXT.md` for the complete technical reference.*
