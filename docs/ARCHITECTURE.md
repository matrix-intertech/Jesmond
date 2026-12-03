# Jesmond 2.0 — System Architecture & Technical Specifications

> **Target Audience:** Engineering Team, System Architects, OpenAI Codex  
> **Repository:** `F:\Jesmond2.0`  
> **Last Updated:** November 30, 2026

---

## 1. Overall System Architecture

Jesmond 2.0 is designed as a modular, containerized multi-tier web application. It integrates a Next.js 14/16 App Router frontend, a NestJS 11 backend API, PostgreSQL 15/16 via Prisma ORM, Redis for caching and BullMQ background task processing, and Cloudflare R2 for asset storage.

```mermaid
flowchart TD
    subgraph Clients["Client Layer"]
        C_Web["Public Web Customer<br/>(jesmond.com.au)"]
        C_Biz["Business Portal Operator<br/>(business.jesmond.com.au)"]
        C_Admin["Super Admin<br/>(/admin/*)"]
    end

    subgraph Edge["Edge & Reverse Proxy (Production VPS)"]
        Nginx["Host Nginx (SSL / Let's Encrypt)<br/>Port 80 / 443"]
    end

    subgraph Containers["Docker Container Layer (docker-compose.production.yml)"]
        Web_App["jesmond-web (Next.js Standalone)<br/>Port 3000 (Host 127.0.0.1:3300)"]
        API_App["jesmond-api (NestJS)<br/>Port 3001 (Host 127.0.0.1:3301)"]
        Redis_App["jesmond-redis (Redis 7 Alpine)<br/>Internal Port 6379"]
    end

    subgraph Data["Persistent Storage Layer"]
        PG_DB[("PostgreSQL Database<br/>(110 Prisma Models)")]
        Redis_Vol[("Redis Volume<br/>(jesmond-redis-data)")]
    end

    subgraph External["External Cloud Services"]
        R2["Cloudflare R2 (S3 API)<br/>Media & Document Storage"]
        Office365["Microsoft 365 SMTP<br/>Transactional Email"]
        MSG91["MSG91 Gateway<br/>Australian WhatsApp API"]
        Turnstile["Cloudflare Turnstile<br/>Bot Protection"]
    end

    C_Web -->|HTTPS| Nginx
    C_Biz -->|HTTPS| Nginx
    C_Admin -->|HTTPS| Nginx

    Nginx -->|Proxy pass :3300| Web_App
    Nginx -->|Proxy pass :3301| API_App

    Web_App -->|Internal REST / BFF| API_App
    Web_App -->|Verify Turnstile| Turnstile

    API_App -->|Prisma ORM| PG_DB
    API_App -->|BullMQ / Cache| Redis_App
    Redis_App --> Redis_Vol
    API_App -->|S3 Upload / Presigned URLs| R2
    API_App -->|SMTP Mail| Office365
    API_App -->|Outbound REST| MSG91
```

---

## 2. Frontend / Backend Communication & BFF Pattern

The Next.js web application acts as both a Server Component renderer and a client-side interface. It communicates with the NestJS API via a Backend-for-Frontend (BFF) pattern:

```mermaid
sequenceDiagram
    autonumber
    actor User as User Browser
    participant NextClient as Next.js Client Component
    participant NextServer as Next.js Server (BFF / RSC)
    participant NestAPI as NestJS API (/api/v1)
    participant DB as PostgreSQL (Prisma)

    %% Scenario 1: Server-side rendering
    Note over User, DB: 1. Server Component Rendering (e.g. Homepage Hero)
    User->>NextServer: GET https://jesmond.com.au/
    NextServer->>NestAPI: GET /api/v1/properties/featured-count
    NestAPI->>DB: prisma.property.count({ where: { isVerified: true } })
    DB-->>NestAPI: count: 248
    NestAPI-->>NextServer: JSON { count: 248 }
    NextServer-->>User: Initial HTML with AVIF Image & CSS Keyframes

    %% Scenario 2: Client-side Interactive Action
    Note over User, DB: 2. Interactive Booking Action (e.g. Appointment Request)
    User->>NextClient: Select service, time slot, click "Book"
    NextClient->>NestAPI: POST /api/v1/appointments/request (Bearer JWT)
    NestAPI->>NestAPI: Validate DTO via ValidationPipe
    NestAPI->>DB: prisma.appointment.create({ status: 'PENDING_APPROVAL' })
    DB-->>NestAPI: Created appointment record
    NestAPI-->>NextClient: HTTP 201 Created { id: "apt_123", status: "PENDING_APPROVAL" }
    NextClient-->>User: Show booking confirmation banner (Pending Review)
```

---

## 3. Authentication & Cross-Domain SSO PKCE Flow

Jesmond 2.0 uses **RFC 7636 PKCE (S256)** to enable seamless, secure Single Sign-On between the customer website (`https://jesmond.com.au`) and the Business Portal (`https://business.jesmond.com.au`):

```mermaid
sequenceDiagram
    autonumber
    actor User as Business Operator
    participant MainWeb as jesmond.com.au (Client)
    participant AuthAPI as NestJS Auth Module (/api/v1/auth)
    participant BizPortal as business.jesmond.com.au

    User->>MainWeb: Click "Access Business Portal"
    MainWeb->>MainWeb: Generate random 32-byte code_verifier
    MainWeb->>MainWeb: Compute code_challenge = Base64URL(SHA256(verifier))
    MainWeb->>AuthAPI: POST /api/v1/auth/sso/authorize<br/>{ code_challenge, organizationId }
    AuthAPI->>AuthAPI: Store challenge in Redis with 60s TTL
    AuthAPI-->>MainWeb: Return authorization code: "auth_code_xyz"
    MainWeb->>BizPortal: Redirect: business.jesmond.com.au/auth/callback?code=auth_code_xyz
    BizPortal->>AuthAPI: POST /api/v1/auth/sso/exchange<br/>{ code, code_verifier }
    AuthAPI->>AuthAPI: Verify SHA256(verifier) matches challenge
    AuthAPI->>AuthAPI: Invalidate authorization code (One-time use)
    AuthAPI-->>BizPortal: Return Business Session Token (JWT)
    BizPortal-->>User: Mount Business Portal Dashboard (/portal/business/appointments)
```

---

## 4. Database Domain Entity Relationship Diagram

The PostgreSQL database is organized into modular relational domains in `packages/db/prisma/schema.prisma`:

```mermaid
erDiagram
    ORGANIZATION {
        string id PK
        string name
        OrgType orgType
        BusinessCategory businessCategory
        boolean isPubliclyVisible
        datetime deletedAt
    }

    USER {
        string id PK
        string email
        string phone
        UserRole role
        datetime emailVerified
    }

    ORG_STAFF {
        string id PK
        string userId FK
        string organizationId FK
        AgencyRole role
        string[] permissions
    }

    RETAIL_BRANCH {
        string id PK
        string organizationId FK
        string name
        string address
        string suburb
    }

    BUSINESS_SERVICE {
        string id PK
        string branchId FK
        string name
        int durationMinutes
        int priceCents
        boolean isActive
    }

    STAFF_WORKING_HOURS {
        string id PK
        string staffId FK
        int dayOfWeek
        string startTime
        string endTime
    }

    APPOINTMENT {
        string id PK
        string organizationId FK
        string branchId FK
        string serviceId FK
        string staffId FK
        string customerId FK
        AppointmentStatus status
        datetime startTime
        datetime endTime
        string timezone
        int scheduleVersion
    }

    FOOD_MENU {
        string id PK
        string organizationId FK
        string name
    }

    FOOD_MENU_ITEM {
        string id PK
        string categoryId FK
        string name
        int priceCents
        boolean isAvailable
    }

    FOOD_ORDER {
        string id PK
        string branchId FK
        string customerId FK
        FoodOrderStatus status
        PaymentMethod paymentMethod
        int totalCents
    }

    PROPERTY {
        string id PK
        string organizationId FK
        string title
        string address
        boolean isVerified
    }

    ROOM_TYPE {
        string id PK
        string propertyId FK
        string name
        int weeklyRentCents
    }

    ORGANIZATION ||--o{ ORG_STAFF : employs
    USER ||--o{ ORG_STAFF : assigned
    ORGANIZATION ||--o{ RETAIL_BRANCH : operates
    ORGANIZATION ||--o{ PROPERTY : lists
    ORGANIZATION ||--o{ FOOD_MENU : provides
    
    RETAIL_BRANCH ||--o{ BUSINESS_SERVICE : offers
    RETAIL_BRANCH ||--o{ APPOINTMENT : hosts
    RETAIL_BRANCH ||--o{ FOOD_ORDER : fulfills
    
    ORG_STAFF ||--o{ STAFF_WORKING_HOURS : scheduled
    ORG_STAFF ||--o{ APPOINTMENT : assigned
    BUSINESS_SERVICE ||--o{ APPOINTMENT : categorizes
    USER ||--o{ APPOINTMENT : books
    
    FOOD_MENU ||--o{ FOOD_MENU_ITEM : contains
    FOOD_MENU_ITEM ||--o{ FOOD_ORDER : ordered
    USER ||--o{ FOOD_ORDER : places
    
    PROPERTY ||--o{ ROOM_TYPE : contains
```

---

## 5. Deployment & Infrastructure Topology

On the Ubuntu production VPS, application containers run under Docker Compose behind an Nginx reverse proxy:

```mermaid
flowchart LR
    subgraph Internet["Public Internet"]
        HTTPS_Traffic["HTTPS Requests<br/>(Ports 80 / 443)"]
    end

    subgraph HostVPS["Production VPS (/var/www/jesmond)"]
        subgraph HostProxy["Nginx Host Gateway"]
            NginxServer["Nginx Reverse Proxy<br/>Let's Encrypt SSL"]
        end

        subgraph DockerBridge["Docker Network: jesmond-network"]
            direction TB
            WebContainer["jesmond-web<br/>Port 3000<br/>(127.0.0.1:3300)"]
            APIContainer["jesmond-api<br/>Port 3001<br/>(127.0.0.1:3301)"]
            RedisContainer["jesmond-redis<br/>Port 6379<br/>(Append-only: yes)"]
        end

        subgraph DataVolumes["Persistent Storage"]
            RedisVol[("jesmond-redis-data")]
            AppLogs[("/var/log/jesmond")]
        end
    end

    subgraph CloudDB["Database Tier"]
        PostgresDB[("PostgreSQL Server<br/>(Managed / Standalone)")]
    end

    HTTPS_Traffic --> NginxServer
    NginxServer -->|jesmond.com.au| WebContainer
    NginxServer -->|business.jesmond.com.au| WebContainer
    NginxServer -->|api.jesmond.com.au / api/*| APIContainer

    WebContainer -->|Internal Calls| APIContainer
    APIContainer --> RedisContainer
    RedisContainer --> RedisVol
    APIContainer --> PostgresDB
```

---

## 6. Appointment lifecycle and schedule

- Requests are created unassigned in `PENDING_APPROVAL`. The dedicated business approval checks organization, branch, active professional, service qualification, working hours, leave, and conflicts. A successful approval records the assignment, status history, reminders, and confirmation outbox event. The generic status endpoint rejects confirmation. Offline walk-in creation remains an explicit business workflow.
- Business appointment operations use the active organization from JWT membership resolution. Primary and secondary branch memberships scope branch-bound staff. Organization admins and explicit wildcard permissions retain organization-wide access. An unassigned non-admin membership has no branch access. Customer-level mutations use customer ownership.
- Rescheduling accepts offset-bearing ISO timestamps. It uses the organization timezone, preserves duration, and rechecks scheduling within a transaction. A pending appointment keeps its pending status. A confirmed appointment retains its assigned professional only if eligible and available. Unavailable moves leave appointment, history, reminders, and outbox unchanged.
- The organization IANA timezone, defaulting to `Australia/Sydney`, defines the civil calendar and working hours. Availability keeps the `startTime` and `endTime` labels and adds UTC `startsAt` and `endsAt` to bookable slots. The time-only picker excludes slots with missing or ambiguous start/end wall times. Repeat leave is evaluated in its recorded timezone. If a leave boundary falls in a repeated hour, the block covers both occurrences. If a leave boundary falls in a gap, Luxon advances that boundary by the offset change.
- `GET /api/v1/business-appointments/timezone` exposes the active organization timezone to the business calendar and scheduling forms. The booking and reschedule request fields continue to carry ISO timestamps. Coordinate API and frontend updates because the new picker submits the canonical instants from the API.
- `Appointment.scheduleVersion` identifies the current schedule. Each actual reschedule increments it atomically. Reminders for previous versions are invalidated, and the worker and outbox check the current version and appointment status. Reminders remain one and 24 elapsed hours before the appointment. The 24-hour rule can land at a different local clock time on the preceding day when DST changes.
- Appointment email and WhatsApp claims are committed while holding the appointment schedule advisory lock. The claim is the ordering boundary: if cancellation/rescheduling commits first, the event is suppressed; if the claim commits first, provider handoff may proceed after the lock is released. Log and delivery completion updates are fenced by claim token. Existing legacy jobs without a positive `scheduleVersion` are quarantined for reconciliation; uncertain provider outcomes are never automatically replayed.

- Staff hours and leave apply to every branch a professional works at. Branch-restricted actors must cover all of those branches to edit a shared professional's hours, leave, or full qualification list. Service-level qualification edits are scoped to the service's branch. Adding or reactivating a professional requires organization-wide access. Customer contact fields require a non-deleted appointment in an authorized branch. Unrelated and unknown customers receive the same history response.
- Dedicated approval holds the appointment, branch, and selected professional scheduling locks. It revalidates the service's buffer, branch hours, working hours, leave, and overlap. An existing pending request keeps its reservation for approval. Offline business bookings retain their separate rules. Changes to recurring leave are rejected when a scheduled occurrence conflicts with a confirmed or in-progress appointment.
- The organization timezone defines current scheduling. An appointment's stored booking timezone defines its displayed and communicated time, including after rescheduling. Leave edits preserve the stored leave timezone. History date filters use half-open day boundaries in the current organization timezone. The picker and direct validated writes exclude ambiguous endpoints and autumn rollback crossings.

### Shared-professional capacity

A primary `OrgStaff.retailBranchId` and additional `OrgStaffBranch` rows link one staff schedule to multiple branches. Pending reservations currently count against their own branch or service. Confirmed overlaps for the same professional are checked across branches. Offline walk-ins check staff conflicts and leave and can consume availability previously shown to an unassigned pending customer. Existing concurrency tests establish branch-local pending protection and staff-level protection for assigned appointments. A cross-branch pending reservation or a walk-in priority rule needs a separate product decision.

### Booking cutover and reminder delivery

Availability returns a signed `slotToken` alongside each bookable slot's canonical instants. The token binds the service, branch, organization, configuration, instants and a 15-minute expiry. The API revalidates availability under the branch lock. Missing, expired, altered and no-longer-available slots return HTTP 409 with `REFRESH_APPOINTMENT_SLOT`. Clients fetch a fresh slot and ask the customer to select it again. Roll out the API and booking client together.

Durable reminders keep their elapsed offsets of one and 24 hours and expire 15 minutes after the scheduled send. Email outbox processing fences each claim with a unique identity and a five-minute lease. The notification and channel delivery keys use the reminder and recipient. The network call runs outside an interactive transaction. Explicit temporary SMTP rejections can retry. A provider timeout, crash after send, or missing acknowledgement requires reconciliation before replay. A provider-accepted message cannot be recalled.

WhatsApp reminders are emitted by PostgreSQL `AppointmentReminder` and `NotificationOutbox` records through versioned, deterministic jobs. Rescheduling creates current-version reminders; cancellation and rejection invalidate old reminder rows. Queue failure leaves durable work recoverable without falling back to the general queue. Legacy delayed appointment scheduling methods remain compatibility no-ops.

Appointment time-off and staff directory reads follow the caller's primary and secondary branch affiliations. A restricted actor can see a shared professional's leave through an authorized branch. Organization-wide access remains unchanged. Offline appointments use the same DST ambiguity check as validated customer bookings while retaining their other walk-in rules.

For an appointment-enabled release, run the API and notification workers as separate processes from the same artifact. The API publishes work. Only the worker registers the email and WhatsApp consumers and runs the reminder and outbox timers. Appointment queue delivery rechecks event status, recipient and any carried schedule version while holding the appointment mutation lock, then commits the fenced delivery claim. That committed claim is the send-start ordering boundary; the lock is released before provider I/O. If a cancellation or reschedule obtains the lock first, the queued event is suppressed. If delivery claim commits first, the provider handoff may proceed and cannot be recalled; uncertain outcomes require reconciliation.

`AppointmentReminder.status = SENT` means the reminder timer handed the event to the PostgreSQL outbox. It does not mean an email or WhatsApp provider accepted or delivered the message. Provider delivery state is tracked separately by `NotificationDelivery` and provider logs.

Queue ownership is explicit: `email-notifications` and `whatsapp-notifications` serve general events; `appointment-email-notifications` and `appointment-whatsapp-notifications` serve appointment allowlisted events. `api` registers producers only, `general-worker` registers general consumers, `appointment-worker` registers appointment consumers and the reminder/outbox timers, and `combined` registers both. Appointment events found in general consumers are suppressed; no queue fallback exists.

`NotificationDelivery` is durable PostgreSQL handoff state. Its stable identity is notification plus channel; `bullJobId` is deterministic. Stale provider claims are reconciled from provider success logs or marked `UNCERTAIN`. `NotificationQueueMigration` is an operator-reviewed ledger; source jobs are retained, and automatic bulk queue copying is not supported. The exact historical baseline cannot safely run against active appointment infrastructure because it has old appointment timers and legacy delivery behavior even though it cannot address the new queue names.

---
*End of ARCHITECTURE.md*
