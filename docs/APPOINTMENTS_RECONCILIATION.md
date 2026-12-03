# Appointment reconciliation assessment

The appointment changes preserve existing appointment and time-off timestamps. The schedule-version migration adds a default for new appointments and backfills from the highest version retained on each appointment's reminder rows. This report identifies records for review.

## Review categories

| Record category | Interpretation and confidence | Proposed remediation | Risk and approval |
| --- | --- | --- | --- |
| Confirmed booking without a professional | High confidence that the row lacks an assignment. The row could come from the former generic confirmation path or older imports. | Compare status history, business records and any customer communication. Ask the business to identify the professional or confirm a new time. | Reassignment can change service delivery and notify a different professional. Business and customer approval are needed before any schedule change. |
| Active appointment with an inconsistent assignment | High confidence for tenant or branch mismatch. Medium confidence for inactive staff or missing current qualifications, which may reflect a change after booking. | Confirm the branch and the professional's eligibility as of the booking date. Review upcoming appointments first. | Changing staff without checking availability can create a double booking. Business approval is required before reassigning. |
| Appointment timestamp possibly stored as wall time labeled UTC | Low confidence. A shift match is a clue. The stored timestamp alone cannot establish the originally intended wall time. Legitimate changes, historical hours and manual bookings produce false positives. | Compare the original request, audit history and communications. For confirmed upcoming appointments, verify the local date and time with both parties before proposing a correction. | A blanket offset shift moves valid bookings and can create duplicate or stale reminders. Obtain separate approval for each proposed correction or approved group of verified records. |
| Time-off zone and recurrence | Medium confidence for an unknown zone or a mismatch with current organization settings. Low confidence for an older recurring block's intended wall time. The organization timezone could have changed since entry. | Ask the scheduling owner to verify the original local pattern and end date. Compare projected occurrences with confirmed appointments. | Correction can free reserved time or block existing appointments. The business must approve the proposed schedule change. |
| Reminder version inconsistency or previously suppressed reminder | High confidence for a scheduled reminder that disagrees with the current appointment version or status. A cancellation reason referring to an undefined version identifies the earlier worker defect. | Confirm current status, start time, schedule version, and prior delivery before proposing any requeue. | Requeueing can send duplicates or obsolete reminders. Platform operations must approve any replay. |
| Duplicate reminder outbox entries | High confidence that multiple outbox rows reference the same reminder. Delivery records establish which channels, if any, already sent. | Compare notification and email delivery records before marking duplicate pending work or scheduling a replay. | Removing history or replaying both rows loses evidence or duplicates messages. Platform approval is required. |
| Outstanding stale reminder outbox work | High confidence when an event has no matching current reminder, its linked appointment is cancelled or completed, or the appointment has started. | Review with the linked reminder and notification delivery records. Current processing skips obsolete work. | Manual replay can send a cancelled reminder. Platform approval is required for any intervention. |

## Read-only detection

Run the queries against an explicitly approved disposable copy. They return counts and avoid extracting customer details. For individual review, select the matching appointment, time-off, reminder, or outbox IDs under the same predicates. The legacy timestamp query compares clock values with current staff hours. It is a screening query for assigned appointments.

```sql
BEGIN READ ONLY;

SELECT 'confirmed_without_professional' AS category, COUNT(*) AS records
FROM "Appointment"
WHERE status = 'CONFIRMED' AND "staffId" IS NULL AND "deletedAt" IS NULL;

SELECT 'active_assignment_inconsistency' AS category, COUNT(*) AS records
FROM "Appointment" AS a
LEFT JOIN "OrgStaff" AS s ON s.id = a."staffId"
LEFT JOIN "User" AS u ON u.id = s."userId"
WHERE a."deletedAt" IS NULL
  AND a.status IN ('CONFIRMED', 'IN_PROGRESS') AND a."staffId" IS NOT NULL
  AND (
    s.id IS NULL OR s."organizationId" <> a."organizationId" OR s."deletedAt" IS NOT NULL
    OR u.id IS NULL OR u."deletedAt" IS NOT NULL OR u."accountStatus" <> 'ACTIVE'
    OR NOT (s."retailBranchId" IS NOT DISTINCT FROM a."branchId" OR EXISTS (
      SELECT 1 FROM "OrgStaffBranch" AS sb
      WHERE sb."staffId" = s.id AND sb."branchId" = a."branchId"
    ))
    OR NOT EXISTS (
      SELECT 1 FROM "StaffServiceAssignment" AS qualification
      WHERE qualification."staffId" = s.id AND qualification."serviceId" = a."serviceId"
    )
  );

-- A candidate is a stored UTC clock that fits a staff shift while the converted business time does not.
WITH clocks AS (
  SELECT a.id, a."staffId", a."startTime" AS raw_start,
    a."startTime" AT TIME ZONE 'UTC' AT TIME ZONE zones.name AS local_start
  FROM "Appointment" AS a
  JOIN pg_timezone_names AS zones ON zones.name = a.timezone
  WHERE a."deletedAt" IS NULL AND a."staffId" IS NOT NULL
)
SELECT 'possible_wall_time_labeled_utc' AS category, COUNT(*) AS records
FROM clocks AS c
WHERE c.raw_start <> c.local_start
  AND EXISTS (
    SELECT 1 FROM "StaffWorkingHours" AS shift
    WHERE shift."staffId" = c."staffId"
      AND shift."dayOfWeek" = EXTRACT(DOW FROM c.raw_start)
      AND TO_CHAR(c.raw_start, 'HH24:MI') >= shift."startTime"
      AND TO_CHAR(c.raw_start, 'HH24:MI') < shift."endTime"
  )
  AND NOT EXISTS (
    SELECT 1 FROM "StaffWorkingHours" AS shift
    WHERE shift."staffId" = c."staffId"
      AND shift."dayOfWeek" = EXTRACT(DOW FROM c.local_start)
      AND TO_CHAR(c.local_start, 'HH24:MI') >= shift."startTime"
      AND TO_CHAR(c.local_start, 'HH24:MI') < shift."endTime"
  );

SELECT 'time_off_needs_timezone_review' AS category, COUNT(*) AS records
FROM "StaffTimeOff" AS t
JOIN "Organization" AS o ON o.id = t."organizationId"
LEFT JOIN pg_timezone_names AS zones ON zones.name = t.timezone
WHERE t."deletedAt" IS NULL
  AND (zones.name IS NULL OR t.timezone IS DISTINCT FROM COALESCE(o.timezone, 'Australia/Sydney')
       OR (t.recurrence IN ('DAILY', 'WEEKLY', 'CUSTOM') AND t.timezone <> 'UTC'));

SELECT 'stale_or_previously_cancelled_reminders' AS category, COUNT(*) AS records
FROM "AppointmentReminder" AS r
JOIN "Appointment" AS a ON a.id = r."appointmentId"
WHERE (r.status = 'SCHEDULED'
       AND (r."scheduleVersion" <> a."scheduleVersion" OR a.status <> 'CONFIRMED'))
   OR r."cancellationReason" LIKE 'Outdated schedule version%current undefined%';

SELECT 'duplicate_reminder_outbox_groups' AS category, COUNT(*) AS records
FROM (
  SELECT payload->>'reminderId' AS reminder_id
  FROM "NotificationOutbox"
  WHERE "eventType" IN ('APPOINTMENT_REMINDER_24H', 'APPOINTMENT_REMINDER_1H')
    AND payload->>'reminderId' IS NOT NULL
  GROUP BY payload->>'reminderId'
  HAVING COUNT(*) > 1
) AS duplicates;

SELECT 'stale_queued_reminder_events' AS category, COUNT(*) AS records
FROM "NotificationOutbox" AS x
LEFT JOIN "AppointmentReminder" AS r ON r.id = x.payload->>'reminderId'
LEFT JOIN "Appointment" AS a ON a.id = x."aggregateId"
WHERE x."eventType" IN ('APPOINTMENT_REMINDER_24H', 'APPOINTMENT_REMINDER_1H')
  AND x.status IN ('PENDING', 'PROCESSING')
  AND (r.id IS NULL OR a.id IS NULL OR r."appointmentId" <> a.id
       OR r."recipientUserId" IS DISTINCT FROM x.payload->>'recipientUserId'
       OR r.status <> 'SENT' OR a.status <> 'CONFIRMED' OR a."deletedAt" IS NOT NULL
       OR r."scheduleVersion" <> a."scheduleVersion" OR a."startTime" <= NOW() AT TIME ZONE 'UTC');

COMMIT;
```

## Validation result

The seven queries ran successfully in a read-only transaction on the disposable PostgreSQL test database. These counts describe synthetic fixtures. Counts for real business records are unavailable in this review.

| Query | Synthetic count |
| --- | ---: |
| confirmed without professional | 0 |
| active assignment inconsistency | 0 |
| possible wall time labeled utc | 0 |
| time off needs timezone review | 0 |
| stale or previously cancelled reminders | 1 |
| duplicate reminder outbox groups | 0 |
| stale queued reminder events | 0 |

The stale reminder result is the synthetic migration fixture. Its version 4 backfill was verified separately. The fixture intentionally has a scheduled reminder on a pending appointment.

## Delivery work that needs review

- A WhatsApp reminder job without an appointment schedule version is obsolete at cutover. Compare its job ID and recipient with the current appointment version before approving a replacement. A versioned log marked `DELAYED_QUEUE_UNAVAILABLE` records an enqueue failure and can be considered for requeue if still current and due in the future.
- An email delivery left `QUEUED` with `PROVIDER_OUTCOME_UNKNOWN`, or a WhatsApp attempt marked with an unknown provider outcome, may have been accepted. Check provider-side delivery evidence before any replay. An accepted message cannot be recalled.
- Compare duplicate legacy outbox rows with existing notification and channel delivery records. Keep the history and avoid replaying multiple rows for a single reminder and recipient.


### Send claims and legacy email

The appointment transaction and both reminder send claims use the same PostgreSQL advisory lock. A cancellation, rejection, or reschedule that commits before a claim invalidates that reminder. The commit of a current send claim is the send-start boundary. After it commits, a provider may still accept the notification during a later appointment change. Network calls run outside the transaction.

The general email and WhatsApp consumers suppress appointment events found on their queues. The dedicated appointment processors validate event allowlists, appointment ownership/status, recipient, and reminder schedule version. PostgreSQL reminder and outbox rows are authoritative. A matching outbox delivery record is claimed before provider I/O; the queue result does not acknowledge provider acceptance. Retain logs and queue evidence when suppressing legacy work.

For either channel, `NotificationDelivery.IN_FLIGHT` records the committed send claim. If the worker disappears after the claim, recovery reconciles a provider-success log to `SENT`; otherwise it moves the delivery to `UNCERTAIN` and does not replay it. A timeout or lost acknowledgement after provider handoff may have been accepted. Treat it as uncertain until the provider confirms the outcome. Record explicit provider rejection separately. `PROCESSED` on a queue or outbox row alone establishes neither.

## Queue ownership and rollback boundary

| Queue | Producer | Consumer | Ownership |
| --- | --- | --- | --- |
| `email-notifications` | General `EmailService` events, including authentication | `EmailProcessor` in `general-worker` | General email only; appointment event payloads are suppressed |
| `whatsapp-notifications` | General `WhatsAppService` events, including authentication | `WhatsAppProcessor` in `general-worker` | General WhatsApp only; appointment event payloads are suppressed |
| `appointment-email-notifications` | Appointment allowlisted events and durable outbox delivery | `AppointmentEmailProcessor` in `appointment-worker` | Appointment email only |
| `appointment-whatsapp-notifications` | Appointment allowlisted events and durable outbox delivery | `AppointmentWhatsAppProcessor` in `appointment-worker` | Appointment WhatsApp only |

`api` starts producers and routes only; `general-worker` and `appointment-worker` activate their own consumers; `combined` is explicit. The historical build at `c037684b979508120c144ac8616df4981cadac81` consumes the two general queue names and does not know the appointment queue names. It is not supported against the shared live appointment database/outbox because its appointment timers and direct legacy paths predate the compatibility gate. Rollback requires a compatible API build with `APPOINTMENT_QUEUE_COMPATIBLE=false`; do not restart the historical build against shared active infrastructure.

The persistent `NotificationQueueMigration` ledger records source/destination queue and IDs, payload SHA-256, source state, classification, decision, operator reason, and timestamps. `NotificationQueueMigrationService.dryRunInventory()` is read-only. `migrateReviewedJob()` migrates only one idle job explicitly selected by an operator and linked to a queued PostgreSQL delivery; active, delayed-without-due-authority, failed, unlinked, and uncertain work is quarantined. It retains the source job. Stop legacy workers before an approved migration operation. Never infer provider acceptance from BullMQ state or blindly replay jobs.

## Reconciliation gate

Document the proposed before and after values, evidence, affected appointments, and notification plan. Obtain explicit approval before running any historical repair. Test the approved change on a disposable copy and retain audit history. The queries above contain no repair commands.
# Legacy notification queue classification

The migration inventory classifies legacy appointment queue work deterministically. `SAFELY_MIGRATABLE` requires an idle waiting/prioritized/delayed source job, a recognized appointment event, an exact payload job ID match, and a linked PostgreSQL delivery still `QUEUED` with the same source queue and BullMQ job ID. `ALREADY_DELIVERED` is never replayed. `ACTIVE_IN_FLIGHT`, `UNCERTAIN`, `MISSING_LINKAGE`, `UNSUPPORTED`, and `REQUIRES_MANUAL_RECONCILIATION` are quarantined for review. A BullMQ completed state alone does not prove provider acceptance. No blanket backfill or automatic migration infers historical provider outcomes.

Delivery ordering: cancellation/rescheduling and appointment notification workers use the same appointment schedule lock. The worker revalidates current status, recipient, and any job-carried schedule version after acquiring the lock, then commits the fenced delivery claim. The lock is released before provider I/O. A mutation that wins before claim suppresses the queued delivery; a claim that commits first means provider handoff may proceed. Provider acceptance cannot be recalled, and unknown acknowledgements remain uncertain pending reconciliation.

# Appointment notification claim and legacy queue reconciliation

After migration review and a verified backup, apply the appointment
schedule-version migration, isolated-queue migration, notification-log
claim-fencing migration, and offline schedule override audit migration in
timestamp order:

1. `20261130000000_appointment_schedule_version`
2. `20261130130000_appointment_notification_queue_isolation`
3. `20261201140000_appointment_notification_log_claim_fencing`
4. `20261202100000_offline_appointment_schedule_override`

The fourth migration creates `OfflineAppointmentScheduleOverride`, which
preserves the actor, branch, appointment, reason, overridden restrictions, and
timestamp for an authorized offline schedule override. The override-capable
application requires this table; do not enable that code before migration and
schema verification. Its appointment, branch, and actor foreign keys use
`ON DELETE RESTRICT` so referenced audit evidence is not silently removed.

The third migration only adds nullable claim tokens to email and WhatsApp logs;
it does not infer delivery outcomes for existing rows. A legacy appointment
job is eligible for reviewed migration only when it is idle, durably linked,
still queued, and carries a positive current schedule version. Missing linkage,
missing version, active work, and uncertain provider outcomes stay quarantined
for manual reconciliation.

For new appointment email and WhatsApp work, the worker rechecks status,
recipient, and schedule version while holding the appointment schedule lock,
then commits the delivery/log claim before provider I/O. Cancellation or
rescheduling that obtains the lock first suppresses the job. If the claim
commits first, the notification is in flight and cannot be recalled after
provider handoff. The claim token fences completion; an uncertain provider
acknowledgement is retained for manual reconciliation and is never blindly
replayed.
