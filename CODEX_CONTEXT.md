# CODEX CONTEXT — JESMOND 2.0 REPOSITORY HANDOFF

> **Target Audience:** OpenAI Codex, Antigravity, and Core Engineering Team  
> **Repository Root:** `F:\Jesmond2.0`  
> **Production Baseline Commit:** `c037684b979508120c144ac8616df4981cadac81`  
> **Last Updated:** November 30, 2026  
> **Document Purpose:** Complete architectural, functional, operational, and development context for OpenAI Codex. Codex must read and absorb this document prior to proposing, editing, or refactoring any code in this repository.

---

## 1. Project Identification & Technology Stack

### 1.1 Business Purpose & Target Users
Jesmond 2.0 is a comprehensive Australian student and living marketplace platform. It connects university students, international arrivals, and local residents with verified accommodation, local services (appointments, auto mechanics, beauty, health), retail merchants, and local dining.

#### Target User Personas
1. **Public Customers / Students (`ROLE: STUDENT` / Customer):**
   - Search, filter, and inspect verified rental listings, student accommodation, and campus proximity hubs across Australian states, cities, and universities.
   - Book appointments with local service businesses (e.g., haircut, automotive service, professional consultations).
   - Order food from local food businesses for **in-person cash pickup/delivery** (Cash on Delivery/Collection only).
   - Chat with accommodation providers and retail merchants via a real-time messaging interface.
   - Manage saved listings, customer profiles, address books, and appointment histories.
2. **Business Owners & Operators (`ROLE: PROVIDER` / Agency / Business Staff):**
   - Access the dedicated Business Portal at `https://business.jesmond.com.au` (or `/portal/*`).
   - Multiple business verticals supported under a multi-tenant organization structure:
     - **Accommodation Providers / Real Estate Agencies:** Manage property listings, room types, floor plans, lease applications, enquiries, and leads.
     - **Service Businesses (Appointments):** Manage staff profiles, service catalogs, custom weekly working hours, time-off/blackouts, appointment approvals, professional assignments, and customer booking history.
     - **Food & Dining Merchants:** Manage food menus, category pricing, item availability toggles, order fulfillment queues, and kitchen statuses.
     - **Retail Merchants:** Manage physical store branches, POS terminals, inventory movements, stock quantities, barcode scanning (`@zxing`), and offline sync.
3. **Super Administrators & Platform Operators (`ROLE: SUPER_ADMIN`, `ROLE: ADMIN`):**
   - Access the platform control suite at `/admin/*`.
   - Review and verify business credentials, Australian Business Number (ABN) verification exemptions, and business legal name change requests.
   - Moderate accommodation listings, oversee platform audit logs, and toggle global database feature flags (`FeatureFlag`).
   - Manage enterprise subscriptions, pricing tiers, and entitlement limits.

---

### 1.2 Technology Stack & Package Versions

Every library and dependency listed below is verified against `package.json`, `apps/web/package.json`, `apps/api/package.json`, and `packages/db/package.json`.

| Domain | Technology / Library | Version | Location / Config |
| :--- | :--- | :--- | :--- |
| **Monorepo Manager** | Turborepo | `^2.10.8` | `turbo.json`, root `package.json` |
| **Package Manager** | pnpm (strict workspace) | `9.15.9` | `pnpm-workspace.yaml`, `.npmrc` |
| **Runtime Environment** | Node.js | `>=18` (v20.18.0 tested) | `package.json` engines |
| **Frontend Framework** | Next.js (App Router, Standalone) | `16.3.0` | `apps/web/package.json`, `next.config.js` |
| **UI Library** | React & React DOM | `^19.2.0` | `apps/web/package.json` |
| **Styling** | Tailwind CSS & PostCSS | `^3.4.0` | `apps/web/tailwind.config.js`, `globals.css` |
| **Icons & Design** | Lucide React | `^1.31.0` | `apps/web/package.json` |
| **Mapping Engine** | Leaflet & React-Leaflet | `^1.9.4` / `^5.0.0` | Dynamically imported in marketing/discovery |
| **Barcode Scanning** | ZXing Browser & Library | `^0.2.1` / `^0.23.0`| `apps/web/components/barcode/UniversalBarcodeScanner.tsx` |
| **Backend Framework** | NestJS | `^11.0.1` | `apps/api/package.json` |
| **Database ORM** | Prisma Client & CLI | `^5.22.0` | `packages/db/prisma/schema.prisma` |
| **Primary Database** | PostgreSQL | `15+` / `16` | Standalone VPS Docker container |
| **Cache & Message Broker** | Redis & BullMQ | Redis 7 / BullMQ `^6.0.9` | `apps/api/src/modules/redis/`, `bullmq` |
| **WebSocket Engine** | Socket.IO | `^4.8.3` | `apps/api/src/modules/chat/` |
| **Logging** | Pino & nestjs-pino | `^4.6.1` / `pino-http ^11.0.0`| `apps/api/src/main.ts` |
| **Security** | Helmet & express-rate-limit | `^8.3.0` / `^8.6.2` | `apps/api/src/main.ts` |
| **Authentication** | Passport JWT & bcrypt | `^11.0.5` / `^6.0.0` | `apps/api/src/modules/auth/` |
| **Validation** | class-validator & class-transformer| `^0.15.1` / `^0.5.1` | Global `ValidationPipe` |
| **Testing** | Playwright & Jest | `^1.62.1` / `^30.0.0` | `playwright.config.ts`, `apps/api/test/` |

---

## 2. Complete Repository Structure

```text
F:\Jesmond2.0\
├── apps/
│   ├── api/                           # NestJS backend application (Port 3001)
│   │   ├── Dockerfile                 # Multi-stage production container build
│   │   ├── src/
│   │   │   ├── main.ts                # Application bootstrap, Helmet, CORS, Rate-limiting, Pino
│   │   │   ├── app.module.ts          # Root module aggregating all 25 feature modules
│   │   │   ├── modules/               # 25 domain feature modules (see Section 4)
│   │   │   └── utils/                 # General backend helper utilities
│   │   └── test/                      # E2E integration test suites
│   │
│   └── web/                           # Next.js 14/16 App Router application (Port 3000)
│       ├── Dockerfile                 # Multi-stage standalone output container build
│       ├── next.config.js             # Standalone output, AVIF/WebP image formats, security headers
│       ├── tailwind.config.ts         # Theme tokens, custom colors, typography fonts
│       ├── app/                       # App router pages, layouts, and route groups
│       │   ├── (auth)/                # Customer registration and login routes
│       │   ├── (marketing)/           # Highly optimized public landing page
│       │   ├── (search)/              # Search hub, filters, and dynamic map listings
│       │   ├── (student)/             # Customer messaging and profile routes
│       │   ├── admin/                 # Platform administration suite (Super Admin / Admin)
│       │   ├── business/              # Business authentication, registration, and onboarding
│       │   ├── businesses/            # Public business discovery directory & booking routes
│       │   ├── food/                  # Food ordering checkout & order status tracking
│       │   ├── portal/                # Business Portal management dashboard (Multi-vertical)
│       │   ├── property/              # Property detail pages ([id])
│       │   └── settings/              # Customer profile, security, and notification settings
│       ├── components/                # React Server and Client Components
│       │   ├── marketing/             # Homepage components (Hero, Nav, DeferredBelowFold, etc.)
│       │   ├── business/              # Business portal appointment, staff, and service components
│       │   ├── chat/                  # Real-time chat panel and message threads
│       │   ├── retail/                # POS, inventory, catalog, and barcode scanner
│       │   └── ui/                    # Shared design system components (buttons, modals, inputs)
│       ├── hooks/                     # Custom React hooks (useAuth, useUnreadChatCount, etc.)
│       └── utils/                     # Frontend API clients, PKCE SSO helper (`sso.ts`), auth tokens
│
├── packages/
│   ├── db/                            # Database package (@jesmond/db)
│   │   ├── index.ts                   # Prisma client re-export
│   │   ├── package.json
│   │   └── prisma/
│   │       ├── schema.prisma          # 110 models, 70 enums, relational architecture
│   │       └── migrations/            # Ordered SQL migration history
│   ├── eslint-config/                 # Shared ESLint configuration (@repo/eslint-config)
│   ├── typescript-config/             # Shared tsconfig bases (@repo/typescript-config)
│   └── ui/                            # Shared cross-application UI package (@repo/ui)
│
├── docs/                              # Technical design documents and architecture specifications
│   ├── ARCHITECTURE.md                # System topology, sequence flows, and Mermaid ERDs
│   ├── DEVELOPMENT_GUIDE.md           # Local setup, environment configuration, and runbook
│   ├── chat-e2ee-design.md            # Messaging encryption architecture
│   └── pos-provider-contract.md       # Retail POS API specifications
│
├── scripts/                           # Maintenance, database seeds, and operational tooling
│   └── capture_student_screenshots.mjs# Screenshot generation utility (preserved uncommitted)
│
├── CODEX_CONTEXT.md                   # THIS DOCUMENT — Complete technical handoff
├── CODEX_START_HERE.md                # Quick-start entry point for Codex sessions
├── docker-compose.yml                 # Local development orchestration
├── docker-compose.production.yml      # Production VPS orchestration (jesmond-api, jesmond-web)
├── deployment_vps_runbook.md          # Production deployment protocol and verification steps
├── package.json                       # Turborepo root workspace manifest
├── pnpm-workspace.yaml                # pnpm workspace definition
└── turbo.json                         # Turborepo task pipeline configuration
```

---

## 3. Frontend Architecture (`apps/web`)

### 3.1 Next.js App Router Structure
The frontend is constructed using Next.js App Router with standalone Docker output. It runs both the customer-facing public marketplace and the multi-vertical Business Portal under a single codebase, dynamically routing based on hostname and route paths.

#### Key Routing Segments
- **Marketing & Public Marketplace:**
  - Route: `/` (`apps/web/app/(marketing)/page.tsx`) — Highly optimized, hybrid Server/Client rendered landing page.
  - Route: `/businesses` (`apps/web/app/businesses/page.tsx`) — Public discovery directory for retail and appointment service providers.
  - Route: `/businesses/store/[branchId]/book` — Customer booking wizard for service appointments.
  - Route: `/search` (`apps/web/app/(search)/search/page.tsx`) — Accommodation search with interactive Leaflet map and filters.
  - Route: `/property/[id]` — Detailed accommodation view with room types, amenities, and enquiry modal.
  - Route: `/food/checkout` & `/food/orders/[id]/confirmation` — Cash-only food checkout and live order status tracker.
  - Route: `/pricing` — Platform pricing and business subscription tier descriptions.
- **Business Portal (`apps/web/app/portal/*`):**
  - Route: `/portal/business/appointments` — Service business appointment calendar, approval queue, and staff assignment.
  - Route: `/portal/business/availability` — Staff weekly working hours and time-off configuration.
  - Route: `/portal/business/services` — Service catalog management (pricing in AUD cents, duration, location type).
  - Route: `/portal/business/menu` — Food business menu categories and items.
  - Route: `/portal/business/orders` — Food business live kitchen order board.
  - Route: `/portal/retail/pos` — In-browser POS checkout with barcode scanning.
  - Route: `/portal/agency/*` — Real estate property listings, room inventory, lease applications, and enquiries.
- **Platform Super Admin (`apps/web/app/admin/*`):**
  - Route: `/admin/credentials` & `/admin/credentials/abn-exemptions` — Business document verification and ABN compliance.
  - Route: `/admin/business-name-requests` — Business trading name change approvals.
  - Route: `/admin/settings/features` — Global database feature flag management.

---

### 3.2 Homepage Performance Architecture (Phase 3 & 4 Optimizations)
The marketing homepage was re-engineered in Phases 3 and 4 to achieve optimal mobile and desktop Web Vitals:
1. **Critical-Path Server Rendering:**
   - `HeroSection.tsx` is an async Server Component that fetches verified property counts and featured listing data at build/request time without blocking client hydration.
2. **Zero Framer Motion on Initial Viewport:**
   - Pre-optimization traces showed 7 components importing Framer Motion, incurring ~1,257 ms of script evaluation.
   - `HeroAnimations.tsx`, `QuickDiscoveryStrip.tsx`, `TrustExperience.tsx`, `FinalConversion.tsx`, and `GlobalNav.tsx` were converted to hardware-accelerated pure CSS keyframes (`badge-pulse`, `shimmer-slide`, `hero-slide-down`) defined in `apps/web/app/globals.css`.
3. **Below-the-Fold Code Splitting (`DeferredBelowFold.tsx`):**
   - The interactive Leaflet map (`MapPreviewSection`), property grid (`PropertyDiscovery`), and destinations grid (`StudyDestinations`) are isolated in `apps/web/components/marketing/DeferredBelowFold.tsx`.
   - Utilizes Next.js `dynamic(..., { ssr: false })` combined with an `IntersectionObserver` viewport gate (`rootMargin: "100px 0px"`).
   - Dimension-stable skeleton placeholders (`min-h-[760px]`, `min-h-[1565px] lg:min-h-[988px]`) prevent layout shifts, ensuring **CLS remains 0.000**.
   - Leaflet JavaScript, CSS, and OpenStreetMap map tiles are completely omitted from the critical network loading path until the user scrolls.
4. **Font Delivery Optimization (Phase 4C):**
   - Converted the primary Geist variable font from legacy WOFF (66.3 KiB) to subsetted WOFF2 (`apps/web/app/fonts/GeistVF.woff2`, **39.4 KiB**, **-40.5%**).
   - Preserves continuous variable weight axis `wght` (100–900) and all required Latin, European diacritic, currency (`$`, `£`, `€`, `¢`), and typographic punctuation glyphs.
   - Declared via `next/font/local` in `apps/web/app/layout.tsx` with `display: "swap"`.
5. **Modern Image Delivery:**
   - Configured `image/avif` and `image/webp` in `next.config.js`.
   - Hero background image served at quality `q=70` with `fetchpriority="high"`, reducing LCP image byte weight to **23 KiB** on mobile and **40 KiB** on desktop.

---

### 3.3 State Management, Authentication & PKCE SSO
- **Authentication State:**
  - Token storage: Access token stored in local storage / memory; user profile stored in auth state.
  - Authenticated session checking: Non-blocking background verification in `apps/web/utils/auth.ts`.
- **Cross-Domain SSO with RFC 7636 PKCE:**
  - Implemented in `apps/web/utils/sso.ts`.
  - Enables seamless single sign-on between the public website (`https://jesmond.com.au`) and the Business Portal (`https://business.jesmond.com.au`).
  - Generates cryptographically secure 32-byte code verifiers with SHA-256 code challenges (`S256`).
  - Exchanges one-time authorization codes via backend `/api/v1/auth/sso/exchange` to set isolated session cookies across subdomains without token leakage.

---

## 4. Backend Architecture (`apps/api`)

### 4.1 NestJS Application Bootstrap (`main.ts`)
- **Global Prefix:** All endpoints are namespaced under `/api/v1` (`app.setGlobalPrefix('api/v1')`).
- **Security Middleware:**
  - `helmet()`: HTTP security headers.
  - `express-rate-limit`: 1,000 requests per 15-minute window per IP (customizable via `RATE_LIMIT_MAX`).
  - CORS: Whitelists `https://jesmond.com.au`, `https://business.jesmond.com.au`, custom tenant subdomains, and local development ports.
- **Global Pipes:**
  - `ValidationPipe`: Configured with `whitelist: true`, `forbidNonWhitelisted: true`, and `transform: true` using `class-validator` DTOs.
- **Logging:**
  - `nestjs-pino` with structured JSON logs in production; `pino-pretty` in development.
  - `X-Request-Id` attached to every request and response header.
- **Swagger Documentation:** Available in non-production environments at `/docs`.

---

### 4.2 Module Breakdown & Core Endpoints

The backend contains 25 distinct modules registered in `apps/api/src/app.module.ts`:

#### 1. Authentication & SSO (`modules/auth/`)
- **Controllers:** `AuthController` (`/api/v1/auth`), `SsoController` (`/api/v1/auth/sso`).
- **Guards:** `JwtAuthGuard`, `RolesGuard`, `BusinessPortalGuard`, `BusinessCapabilityGuard`, `OrgTypesGuard`.
- **Capabilities:** User login, registration, password reset, WhatsApp OTP verification, refresh token rotation, PKCE SSO authorize/exchange, and multi-organization tenant switching.

#### 2. Appointments & Availability (`modules/appointments/`)
- **Controllers:**
  - `AppointmentsController` (`/api/v1/appointments`): Customer-facing routes to list services, query available time slots, book appointments, and cancel bookings.
  - `BusinessAppointmentsController` (`/api/v1/business-appointments`): Business-facing routes to inspect appointment queues, approve bookings (`CONFIRMED`), reject bookings, assign staff professionals, and manage working hours/blackouts.
- **Services:** `AppointmentsService`, `AvailabilityService`, `AppointmentWhatsAppService`, `AppointmentEmailService`, `AppointmentReminderService`.

#### 3. Food Ordering & Menus (`modules/food/`)
- **Controllers:**
  - `MenuController` (`/api/v1/food/menu`): Public and business management of food categories and menu items.
  - `OrdersController` (`/api/v1/food/orders`): Customer food order placement and status polling.
  - `BusinessOrdersController` (`/api/v1/business/food/orders`): Merchant kitchen management (status updates: `PENDING` -> `ACCEPTED` -> `PREPARING` -> `READY_FOR_PICKUP` -> `COMPLETED`).
- **Strict Rule:** Food ordering is strictly **CASH ON PICKUP / DELIVERY**. No online payment gateways or Stripe checkout flows are permitted.

#### 4. Retail & Point of Sale (`modules/retail/`)
- **Controllers:** 12 controllers covering `/api/v1/retail/*`:
  - `branches`, `businesses`, `catalog`, `customers`, `employees`, `inventory`, `marketplace`, `orders`, `pos`, `terminals`, `payments`.
- **Capabilities:** Multi-branch inventory tracking, stock movements (`RESTOCK`, `SALE`, `ADJUSTMENT`, `RETURN`), barcode scanning, POS receipt generation, and offline sync.

#### 5. Accommodation & Properties (`modules/properties/`)
- **Controllers:** `PropertiesController` (`/api/v1/properties`).
- **Capabilities:** Property listings, room types, floor plans, geographic search by radius/bounding box, campus proximity distances, and media attachment management.

#### 6. Organizations & Staff (`modules/organizations/`)
- **Controllers:** `OrganizationsController`, `OrgStaffController`, `OfficesController`, `AgencyController`, `ProviderVerificationController`.
- **Capabilities:** Organization lifecycle, staff role assignments (`OWNER`, `MANAGER`, `AGENT`, `STAFF`), branch affiliations, and public business profile settings.

#### 7. Admin & Platform Moderation (`modules/admin/`)
- **Controllers:** `AdminController`, `AdminApplicationsController`, `AdminFeaturesController`, `AdminSettingsController`.
- **Capabilities:** Database feature flags (`/api/v1/admin/features`), platform settings, ABN moderation, and audit log inspection.

#### 8. Business Credentials & Compliance (`modules/credentials/`)
- **Controllers:** `BusinessCredentialsController`, `AdminCredentialsController`.
- **Capabilities:** Document uploads for ABN, public liability insurance, trade licenses, police checks; admin verification workflows.

#### 9. Real-Time Chat & Messaging (`modules/chat/`)
- **Controllers:** `ChatController` (`/api/v1/chat`).
- **WebSocket Gateway:** Real-time bi-directional messaging between customers and accommodation/retail providers.

#### 10. Notifications & Outbox (`modules/notifications/`)
- **Controllers:** `NotificationsController`, `NotificationPreferencesController`.
- **Capabilities:** In-app notification records, delivery preferences, push subscriptions (VAPID web push), and transactional notification outbox queue.

#### 11. External Comms (`modules/whatsapp/`, `modules/email/`)
- **WhatsApp:** MSG91 Australian bulk messaging integration for transactional OTPs and booking reminders.
- **Email:** Office 365 / Microsoft SMTP transactional mailer (`nodemailer`).

#### 12. Subscriptions & Entitlements (`modules/subscriptions/`)
- **Controllers:** `PublicPricingController`, `OrgSubscriptionsController`, `AdminSubscriptionsController`, `SubscriptionCheckoutController`, `SubscriptionWebhooksController`.
- **Status:** **Feature-flagged off on production (`SUBSCRIPTIONS_ENABLED=false`)**. Complete schema and logic exist for Stripe subscription billing, entitlement limits, and usage counters, but remain dormant until authorized.

---

## 5. Database Architecture (`packages/db`)

### 5.1 Architecture Overview
The database is managed via Prisma ORM (`@prisma/client ^5.22.0`). The schema (`packages/db/prisma/schema.prisma`) comprises **110 models** and **70 enums** organized across distinct domain boundaries:

```mermaid
erDiagram
    ORGANIZATION ||--o{ ORG_STAFF : employs
    ORGANIZATION ||--o{ RETAIL_BRANCH : operates
    ORGANIZATION ||--o{ PROPERTY : owns
    ORGANIZATION ||--o{ BUSINESS_SERVICE : offers
    ORGANIZATION ||--o{ FOOD_MENU : provides
    USER ||--o{ ORG_STAFF : belongs_to
    USER ||--o{ APPOINTMENT : books
    USER ||--o{ FOOD_ORDER : places
    USER ||--o{ APPLICATION : submits
    
    RETAIL_BRANCH ||--o{ APPOINTMENT : hosts
    RETAIL_BRANCH ||--o{ FOOD_ORDER : fulfills
    RETAIL_BRANCH ||--o{ INVENTORY : stocks
    
    BUSINESS_SERVICE ||--o{ APPOINTMENT : booked_under
    ORG_STAFF ||--o{ APPOINTMENT : assigned_to
    ORG_STAFF ||--o{ STAFF_WORKING_HOURS : scheduled_for
    ORG_STAFF ||--o{ STAFF_TIME_OFF : requests
    
    FOOD_MENU ||--o{ FOOD_MENU_CATEGORY : categorizes
    FOOD_MENU_CATEGORY ||--o{ FOOD_MENU_ITEM : contains
    FOOD_ORDER ||--o{ FOOD_ORDER_ITEM : includes
    
    PROPERTY ||--o{ ROOM_TYPE : contains
    ROOM_TYPE ||--o{ ROOM : defines
    PROPERTY ||--o{ APPLICATION : receives
```

### 5.2 Major Domains & Key Entities

#### Domain 1: Identity, Users & Multi-Tenancy
- `User`: Global user entity. Roles: `SUPER_ADMIN`, `ADMIN`, `PROVIDER`, `STUDENT`.
- `Organization`: Multi-tenant business entity. Types: `AGENCY`, `RETAIL`, `SERVICE`, `HYBRID`. Holds business category (`ACCOMMODATION`, `SERVICES`, `RETAIL`, `FOOD`), verification status, and public visibility flags.
- `OrgStaff`: Connects a `User` to an `Organization` with specific roles (`OWNER`, `MANAGER`, `AGENT`, `STAFF`, `LIMITED_STAFF`) and granular permission arrays.
- `Session`, `LoginHistory`, `PasswordHistory`, `ApiKey`, `AuditLog`.

#### Domain 2: Appointments & Service Scheduling
- `BusinessService`: Services offered by a branch (e.g., haircuts, consultations). Prices stored as integers in AUD cents (`priceCents`).
- `StaffServiceAssignment`: Many-to-many relationship mapping staff members to the services they are qualified to perform.
- `StaffWorkingHours`: Defines weekly shift blocks per day of week (`0` = Sunday to `6` = Saturday) with start/end times (`09:00` - `17:00`).
- `StaffTimeOff`: Staff leave, sick days, or ad-hoc blackout blocks.
- `Appointment`: Customer booking record. Links `userId`, `organizationId`, `branchId`, `serviceId`, and assigned `staffId`.
  - Statuses: `PENDING_APPROVAL`, `CONFIRMED`, `IN_PROGRESS`, `COMPLETED`, `CANCELLED`, `REJECTED`, `NO_SHOW`. The appointment stores UTC instants, its scheduling timezone, and a current `scheduleVersion`.
  - Customer addresses for mobile services stored via `CustomerAddress`.

#### Domain 3: Food Ordering & Menus
- `FoodMenu`: Menu container linked to an `Organization`.
- `FoodMenuCategory`: Groupings (e.g., "Starters", "Mains", "Drinks").
- `FoodMenuItem`: Items with name, description, price in AUD cents (`priceCents`), and availability boolean (`isAvailable`).
- `FoodOrder`: Customer food order. Tracks `orderNumber`, `fulfillmentType` (`PICKUP`, `DELIVERY`), `totalCents`, and `status`.
  - Statuses: `PENDING`, `ACCEPTED`, `PREPARING`, `READY_FOR_PICKUP`, `OUT_FOR_DELIVERY`, `COMPLETED`, `CANCELLED`, `REJECTED`.
  - Payment Method: Hardcoded to `CASH` (`PaymentMethod @default(CASH)`).

#### Domain 4: Accommodation & Real Estate
- `Property`: Physical listing with address, coordinates, listing type, verification status, and media.
- `RoomType`: Configuration of units within a property (e.g., "Studio", "2 Bedroom Ensuite").
- `Room`: Individual unit instances.
- `Application`: Student/customer rental applications linked to properties and rooms.
- `Lease`, `Invoice`, `MaintenanceRequest`, `Document`.

#### Domain 5: Retail & Inventory
- `RetailBranch`: Physical shop locations.
- `ProductCategory`, `Product`, `Inventory`: Stock tracking across branches with SKUs, barcodes, and minimum stock alerts.
- `InventoryMovement`: Historical audit log of every stock delta (`RESTOCK`, `SALE`, `ADJUSTMENT`, `RETURN`).
- `PosTerminal`, `SalesOrder`, `SalesOrderItem`, `RetailPayment`.

#### Domain 6: Compliance & Moderation
- `CredentialType` & `CredentialRequirement`: System requirements per business type (ABN, insurance, licenses).
- `BusinessCredential`: Submitted business documents with verification statuses (`PENDING`, `VERIFIED`, `REJECTED`, `EXPIRED`).
- `BusinessNameChangeRequest`: Formal trading name amendment audit records.
- `FeatureFlag`: Global toggle table (`key`, `enabled`, `updatedBy`).

---

## 6. Business Logic & Product Rules (Non-Negotiable)

Codex must strictly respect the following verified business rules:

### 6.1 Appointments Engine
1. **Approval.** A customer request starts in `PENDING_APPROVAL` without a professional. Only dedicated business approval can confirm it. Approval checks tenant and branch authority, active staff, qualification, working hours, leave, and conflicts. Offline walk-in creation remains a separate business workflow.
2. **Authorization.** Appointment record operations use the active organization resolved by JWT authentication. Branch-bound staff are scoped to their primary and secondary memberships. Organization admins and explicitly wildcard-authorized users retain organization-wide scope. An unassigned non-admin membership has no branch access unless a future policy explicitly grants it. Customer writes require appointment ownership.
3. **Rescheduling.** The existing date fields require ISO timestamps with an explicit offset. The service preserves duration, uses the organization timezone, and checks branch hours, staff schedule, leave, and overlapping capacity in its transaction. Pending requests stay pending. Confirmed appointments retain their professional only when eligible at the new time.
4. **Timezone.** The organization's IANA timezone defines the scheduling calendar and defaults to `Australia/Sydney`. Availability adds UTC `startsAt` and `endsAt` while retaining the existing wall-time labels. The public picker excludes ambiguous and nonexistent wall times. The portal loads the current organization timezone from `GET /api/v1/business-appointments/timezone`.
5. **Reminders.** Approval writes versioned reminders for the current `Appointment.scheduleVersion`. Rescheduling increments that version and replaces obsolete reminders. Cancellation and rejection release capacity and invalidate scheduled work. The worker and outbox check the current status and version before delivering. Reminder offsets stay at one and 24 elapsed hours. The schedule-version migration backfills from retained reminder rows.

6. **Notification queues and delivery claims.** General email/WhatsApp use `email-notifications` and `whatsapp-notifications`; appointment email/WhatsApp use `appointment-email-notifications` and `appointment-whatsapp-notifications`. API mode creates producers without notification consumers or appointment reminder timers. `general-worker` and `appointment-worker` own their respective queues; `combined` activates both explicitly. Appointment dispatch rechecks current appointment status, recipient, and schedule version under the appointment schedule lock, commits a claim token, releases the lock, then calls the provider. A committed claim wins ordering against later cancellation/rescheduling; provider handoff cannot be recalled. Unknown provider outcomes remain `UNCERTAIN` and are not automatically replayed. `AppointmentReminder.status = SENT` means timer-to-outbox handoff only, not provider delivery.
7. **Queue cutover and migrations.** After backup and migration review, apply `20261130000000_appointment_schedule_version`, `20261130130000_appointment_notification_queue_isolation`, `20261201140000_appointment_notification_log_claim_fencing`, and `20261202100000_offline_appointment_schedule_override` in timestamp order. The final additive migration creates durable audit evidence for offline schedule overrides; override-capable application code requires this table. Close writes with `APPOINTMENTS_ENABLED=false` and, where cutover requires it, `APPOINTMENT_QUEUE_COMPATIBLE=false`; verify the write gate, stop and verify legacy consumers, run the fail-closed migration preflight, migrate only individually reviewed idle jobs with durable linkage and a valid schedule version, verify destination and ledger state, then start and verify each worker role before reopening writes. Rollback keeps both gates false and retains queue/database state. The historical baseline does not understand the isolated queues; rollback requires a compatible API-only artifact or forward recovery. Never infer historical provider acceptance from queue state.


- Staff hours and leave apply to every branch a professional works at. Branch-restricted actors must cover all of those branches to edit a shared professional's hours, leave, or full qualification list. Service-level qualification edits are scoped to the service's branch. Adding or reactivating a professional requires organization-wide access. Customer contact fields require a non-deleted appointment in an authorized branch. Unrelated and unknown customers receive the same history response.
- Dedicated approval holds the appointment, branch, and selected professional scheduling locks. It revalidates the service's buffer, branch hours, working hours, leave, and overlap. An existing pending request keeps its reservation for approval. Offline business bookings retain their separate rules. Changes to recurring leave are rejected when a scheduled occurrence conflicts with a confirmed or in-progress appointment.
- The organization timezone defines current scheduling. An appointment's stored booking timezone defines its displayed and communicated time, including after rescheduling. Leave edits preserve the stored leave timezone. History date filters use half-open day boundaries in the current organization timezone. The picker and direct validated writes exclude ambiguous endpoints and autumn rollback crossings.

### 6.2 Food Ordering (Cash-Only Policy)
1. **NO Online Payments:** Food ordering is strictly **CASH ON PICKUP / CASH ON DELIVERY**.
2. **Forbidden Implementations:** Codex must **NOT** add Stripe checkout, credit card processing, payment webhooks, or online payment UI elements to any food ordering flows.

### 6.3 Feature Flags & Dormant Modules
The following production feature flags are intentionally disabled in production:
- `PAYMENTS_BOOKING=false`
- `SUBSCRIPTIONS_ENABLED=false`
- `SUBSCRIPTION_ENFORCEMENT_ENABLED=false`
- `SUBSCRIPTION_CHECKOUT_ENABLED=false`

> [!WARNING]
> Do NOT assume subscription enforcement or online booking payments should be activated simply because the database tables and controllers exist. They must remain disabled until explicitly requested.

---

## 7. Integrations & External Services

| Service / Integration | Purpose | Codebase Location | Environment Variables (Names Only) | Status |
| :--- | :--- | :--- | :--- | :--- |
| **Cloudflare R2** | Image and document storage (S3-compatible) | `apps/api/src/modules/properties/`, credentials | `S3_BUCKET`, `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `R2_ACCOUNT_ID`, `R2_PUBLIC_URL` | Active |
| **Microsoft 365 SMTP** | Transactional emails (OTPs, notifications) | `apps/api/src/modules/email/` | `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD`, `EMAIL_FROM` | Active |
| **MSG91 WhatsApp** | Australian transactional WhatsApp messages | `apps/api/src/modules/whatsapp/` | `MSG91_AUTH_KEY`, `MSG91_WHATSAPP_SENDER`, `MSG91_WHATSAPP_BASE_URL`, `MSG91_WHATSAPP_ENABLED` | Active |
| **Google Maps API** | Geocoding and location calculations | `apps/api/src/modules/location/` | `GOOGLE_MAPS_API_KEY` | Active |
| **Cloudflare Turnstile**| Invisible anti-bot CAPTCHA | `apps/web/app/(auth)/`, `business/` | `NEXT_PUBLIC_TURNSTILE_SITE_KEY`, `TURNSTILE_SECRET_KEY` | Active on Web |
| **Web Push (VAPID)** | Browser push notifications | `apps/api/src/modules/notifications/` | `NEXT_PUBLIC_VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` | Active |
| **Stripe** | Subscription billing & retail payments | `apps/api/src/modules/subscriptions/` | `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET` | Configured / Dormant |

---

## 8. Deployment & Infrastructure Architecture

### 8.1 Production Environment Topology
- **Host VPS:** Ubuntu Linux at `/var/www/jesmond`.
- **Orchestration:** Docker Compose via `docker-compose.production.yml`.
- **Reverse Proxy:** Host-level Nginx with Let's Encrypt SSL certificates terminating HTTPS:
  - `https://jesmond.com.au` -> Reverse proxies to `127.0.0.1:3300` (`jesmond-web` container).
  - `https://business.jesmond.com.au` -> Reverse proxies to `127.0.0.1:3300` (`jesmond-web` container).
  - API endpoints -> Reverse proxies to `127.0.0.1:3301` (`jesmond-api` container).
- **Service Networking:**
  - `jesmond-web` (port 3000 internal, mapped to `127.0.0.1:3300` on host).
  - `jesmond-api` (port 3001 internal, mapped to `127.0.0.1:3301` on host).
  - `jesmond-redis` (port 6379 on internal Docker bridge network `jesmond-network`).
  - PostgreSQL runs as an isolated managed database container or standalone service.

### 8.2 Production Safety Rules
1. **Frontend-Only Deployment Boundary:**
   - When deploying frontend optimizations or UI fixes, rebuild and recreate **only** `jesmond-web`:
     ```bash
     docker compose -f docker-compose.production.yml build jesmond-web
     docker compose -f docker-compose.production.yml up -d --no-deps jesmond-web
     ```
2. **Never Disturb Persistent Services:**
   - **DO NOT** restart `jesmond-redis` (active cache and BullMQ job queues).
   - **DO NOT** restart PostgreSQL or touch database files directly.
   - **NEVER** run `docker compose down` on production.
   - **NEVER** execute `docker system prune -a` or destructive volume pruning.
3. **No Direct Remote Commands:**
   - Codex must not assume direct SSH access to the production VPS. All work is conducted via verified Git commits pushed to `origin/main`.

---

## 9. Git Status, Milestones & Technical Debt

### 9.1 Current Git State
- **Branch:** `main` (synced with `origin/main`).
- **Latest Production Commit:** `c037684b979508120c144ac8616df4981cadac81` ("perf(web): optimize homepage JavaScript, loading, and font delivery").
- **Preserved Uncommitted Files:**
  - `apps/web/app/businesses/page.tsx` (Modified — pending separate directory review).
  - `scripts/capture_student_screenshots.mjs` (Untracked — standalone screenshot tool).

### 9.2 Recent Completed Milestones
- **Phase 3A (`02b7f615`):** Docker asset permission fix for public SVGs in standalone Next.js build.
- **Phase 3B (`bebb79e1`):** Student-to-Customer UI terminology migration across public pages.
- **Phase 3C (`d780f9da`):** Homepage LCP optimization (AVIF/WebP, quality 70, HeroSection server component).
- **Phase 4A/4B/4C (`c037684b`):** Critical-path JavaScript elimination (pure CSS keyframes), below-the-fold code splitting (`DeferredBelowFold.tsx`), and Geist variable font conversion to WOFF2 (39.4 KiB, -40.5%).

### 9.3 Known Incomplete Areas & Technical Debt
1. **Legacy E2E Test Selectors:**
   - `apps/web/e2e/qa-homepage-redesign.spec.ts` contains outdated assertions looking for pre-Phase 3B text ("Find your perfect student home") and pre-Phase 4A DOM selectors (`motion.div`). Needs updating to match current production DOM.
2. **Cloudflare Turnstile Local Timeouts:**
   - Running E2E tests against local standalone builds without valid Turnstile test keys causes timeout warnings during CAPTCHA challenge iframe loading.
3. **Dormant Subscription Billing:**
   - Complete Stripe billing models and endpoints exist in `modules/subscriptions/`, but are intentionally disabled via feature flags.

---

## 10. Performance & Quality Benchmarks

### Verified Lighthouse Measurements

| Platform / Metric | Phase 3 Production Baseline | Phase 4D Local Standalone | Net Change |
| :--- | :---: | :---: | :---: |
| **Mobile Lighthouse Score** | 81 | **91 Median** (89 – 92) | **+10 points** |
| **Mobile Simulated LCP** | 4,724 ms | **3,369 ms Median** | **-1,355 ms (-28.7%)** |
| **Mobile Total Page Transfer** | 493 KiB | **318 KiB** | **-175 KiB (-35.5%)** |
| **Mobile Total Blocking Time (TBT)** | 165 ms Median | **110 ms Median** | **-55 ms (-33.3%)** |
| **Desktop Lighthouse Score** | 96 | **100 Median** (100 / 100 / 100) | **+4 points (Perfect 100)** |
| **Desktop LCP** | 1,336 ms | **762 ms Median** | **-574 ms (-43.0%)** |
| **Desktop TBT** | 0 ms | **0 ms** | Maintained 0 ms |
| **CLS (Mobile & Desktop)** | 0.000 | **0.000** | Zero Shift |
| **Geist Variable Font Payload** | 66.3 KiB (`.woff`) | **39.4 KiB** (`.woff2`) | **-26.9 KiB (-40.5%)** |

---

## 11. Testing & Development Workflow

### 11.1 Local Setup Commands
```bash
# 1. Install dependencies
pnpm install

# 2. Generate Prisma Client
pnpm --filter @jesmond/db db:generate

# 3. Start all services in development mode
pnpm dev

# 4. Start only frontend (Port 3000)
pnpm --filter web dev

# 5. Start only backend API (Port 3001)
pnpm --filter api dev
```

### 11.2 Verification & Build Commands
```bash
# Typecheck all workspaces
pnpm check-types

# Typecheck only frontend
pnpm --filter web check-types

# Lint frontend
pnpm --filter web lint

# Full monorepo production build
pnpm build

# Run Playwright E2E tests
pnpm exec playwright test apps/web/e2e/mobile-bottom-nav.spec.ts
pnpm exec playwright test apps/web/e2e/pricing-conversion.spec.ts apps/web/e2e/support.spec.ts
```

---

## 12. Known Architectural Decisions & Status Index

| Topic / Decision | Status | Note |
| :--- | :---: | :--- |
| **Turborepo + pnpm monorepo structure** | `IMPLEMENTED` | Root workspaces: `apps/*`, `packages/*`. |
| **Next.js App Router Standalone mode** | `IMPLEMENTED` | Output standalone configured for Docker containerization. |
| **Below-the-fold viewport code splitting** | `IMPLEMENTED` | `DeferredBelowFold.tsx` gates Map and Discovery sections. |
| **Geist Variable Font in WOFF2** | `IMPLEMENTED` | Subsetted WOFF2 font (39.4 KiB) with full `wght` 100-900 axis. |
| **Hardware-accelerated CSS over Framer Motion**| `IMPLEMENTED` | Critical marketing sections use Tailwind CSS keyframes. |
| **Manager Approval for Appointments** | `IMPLEMENTED` | Appointments require manual manager review; no auto-confirm. |
| **Cash-Only Food Ordering** | `IMPLEMENTED` | Food orders are strictly cash on delivery/pickup. No Stripe. |
| **RFC 7636 PKCE Cross-Domain SSO** | `IMPLEMENTED` | Secure token exchange between `jesmond.com.au` and business portal. |
| **Stripe Subscriptions & Entitlements** | `DEFERRED` | Code exists but feature flags are hardcoded `false` on production. |
| **Online Booking Payments (`PAYMENTS_BOOKING`)** | `DEFERRED` | Disabled in production feature flags. |
| **End-to-End Chat Encryption (E2EE)** | `PLANNED` | Architecture defined in `docs/chat-e2ee-design.md`, not active. |

---

## 13. Codex Development Instructions & Operating Rules

When working on this repository, Codex must adhere to the following principles:

1. **Read Before Writing:** Inspect existing component implementations and backend services before proposing edits.
2. **Preserve Business Rules:** Never alter the appointment approval workflow, cash-only food policy, or feature flags without explicit written instructions.
3. **Protect CLS and LCP:** When editing marketing components, never remove `DeferredBelowFold.tsx` placeholder height constraints or introduce synchronous heavy client libraries into the critical path.
4. **Isolate Changes:** Make small, targeted modifications. Do not perform wholesale refactoring or reformat unrelated files.
5. **No Secret Leaks:** Never commit or expose passwords, API tokens, connection strings, or private keys.
6. **Verify Commands:** Always ensure `pnpm --filter web check-types` and relevant unit/E2E tests pass before completing tasks.
7. **Preserve Working-Tree Exceptions:** Never stage or discard `apps/web/app/businesses/page.tsx` or `scripts/capture_student_screenshots.mjs`.

### Appointment notification queues

General delivery uses `email-notifications` and `whatsapp-notifications`; appointment delivery uses `appointment-email-notifications` and `appointment-whatsapp-notifications`. Authentication email stays on the general queue. API-only mode registers producers only. `general-worker` and `appointment-worker` are separate consumers; `combined` activates both explicitly. Appointment events never fall back to general queues.

PostgreSQL reminder, outbox and channel delivery rows are authoritative. Deterministic job IDs support queue handoff recovery. Stale claims with matching provider-success evidence reconcile to sent; otherwise they become uncertain and must not be replayed automatically. `NotificationQueueMigration` is a reviewed inventory/migration ledger, not a bulk queue-copy job.

The historical baseline at `c037684b979508120c144ac8616df4981cadac81` cannot safely run against shared appointment infrastructure. Supported rollback requires a compatible API build with `APPOINTMENT_QUEUE_COMPATIBLE=false`; retain queue state and do not restart the historical build.

---
*End of CODEX_CONTEXT.md — Maintain this file as the single source of truth for AI development.*
