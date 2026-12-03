ALTER TABLE "Appointment"
ADD COLUMN "scheduleVersion" INTEGER NOT NULL DEFAULT 1;

-- Retain the highest historical reminder version, including cancelled replacements.
UPDATE "Appointment" AS appointment
SET "scheduleVersion" = versions.current_version
FROM (
  SELECT "appointmentId", MAX("scheduleVersion") AS current_version
  FROM "AppointmentReminder"
  GROUP BY "appointmentId"
) AS versions
WHERE appointment."id" = versions."appointmentId"
  AND versions.current_version > appointment."scheduleVersion";
