ALTER TABLE "EmailNotificationLog"
  ADD COLUMN "claimToken" TEXT;

ALTER TABLE "WhatsAppNotificationLog"
  ADD COLUMN "claimToken" TEXT;
