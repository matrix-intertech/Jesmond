ALTER TYPE "DeliveryStatus" ADD VALUE IF NOT EXISTS 'IN_FLIGHT';
ALTER TYPE "DeliveryStatus" ADD VALUE IF NOT EXISTS 'UNCERTAIN';
ALTER TYPE "EmailNotificationStatus" ADD VALUE IF NOT EXISTS 'UNCERTAIN';
ALTER TYPE "WhatsAppNotificationStatus" ADD VALUE IF NOT EXISTS 'UNCERTAIN';
ALTER TYPE "WhatsAppNotificationStatus" ADD VALUE IF NOT EXISTS 'SKIPPED';
ALTER TYPE "NotificationChannel" ADD VALUE IF NOT EXISTS 'WHATSAPP';

ALTER TABLE "NotificationDelivery"
  ADD COLUMN "queueName" TEXT,
  ADD COLUMN "bullJobId" TEXT,
  ADD COLUMN "claimToken" TEXT,
  ADD COLUMN "handedOffAt" TIMESTAMP(3);

CREATE TABLE "NotificationQueueMigration" (
  "id" TEXT NOT NULL,
  "sourceQueue" TEXT NOT NULL,
  "sourceJobId" TEXT NOT NULL,
  "sourceState" TEXT NOT NULL,
  "destinationQueue" TEXT,
  "destinationJobId" TEXT,
  "payloadDigest" TEXT NOT NULL,
  "classification" TEXT NOT NULL,
  "decision" TEXT NOT NULL,
  "reason" TEXT,
  "discoveredAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "migratedAt" TIMESTAMP(3),
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "NotificationQueueMigration_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "NotificationQueueMigration_sourceQueue_sourceJobId_key"
  ON "NotificationQueueMigration"("sourceQueue", "sourceJobId");
CREATE INDEX "NotificationQueueMigration_decision_discoveredAt_idx"
  ON "NotificationQueueMigration"("decision", "discoveredAt");
CREATE INDEX "NotificationQueueMigration_destinationQueue_destinationJobId_idx"
  ON "NotificationQueueMigration"("destinationQueue", "destinationJobId");
