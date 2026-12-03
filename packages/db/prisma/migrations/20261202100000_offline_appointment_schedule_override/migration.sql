CREATE TABLE "OfflineAppointmentScheduleOverride" (
  "id" TEXT NOT NULL,
  "appointmentId" TEXT NOT NULL,
  "branchId" TEXT NOT NULL,
  "actorId" TEXT NOT NULL,
  "reason" VARCHAR(500) NOT NULL,
  "restrictions" TEXT[] NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "OfflineAppointmentScheduleOverride_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "OfflineAppointmentScheduleOverride_appointmentId_fkey"
    FOREIGN KEY ("appointmentId") REFERENCES "Appointment"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "OfflineAppointmentScheduleOverride_branchId_fkey"
    FOREIGN KEY ("branchId") REFERENCES "RetailBranch"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "OfflineAppointmentScheduleOverride_actorId_fkey"
    FOREIGN KEY ("actorId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX "OfflineAppointmentScheduleOverride_appointmentId_idx"
  ON "OfflineAppointmentScheduleOverride"("appointmentId");
CREATE INDEX "OfflineAppointmentScheduleOverride_branchId_createdAt_idx"
  ON "OfflineAppointmentScheduleOverride"("branchId", "createdAt");
CREATE INDEX "OfflineAppointmentScheduleOverride_actorId_createdAt_idx"
  ON "OfflineAppointmentScheduleOverride"("actorId", "createdAt");
