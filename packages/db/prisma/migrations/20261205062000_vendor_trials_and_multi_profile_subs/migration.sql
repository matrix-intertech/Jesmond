-- CreateTable
CREATE TABLE "VendorTrialHistory" (
    "id" TEXT NOT NULL,
    "vendorAccountId" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "endsAt" TIMESTAMP(3) NOT NULL,
    "convertedAt" TIMESTAMP(3),
    "expiredAt" TIMESTAMP(3),
    "subscriptionId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "VendorTrialHistory_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "VendorTrialHistory_vendorAccountId_key" ON "VendorTrialHistory"("vendorAccountId");

-- CreateIndex
CREATE UNIQUE INDEX "VendorTrialHistory_organizationId_key" ON "VendorTrialHistory"("organizationId");

-- CreateIndex
CREATE INDEX "VendorTrialHistory_endsAt_expiredAt_idx" ON "VendorTrialHistory"("endsAt", "expiredAt");

-- CreateIndex
CREATE UNIQUE INDEX "VendorTrialHistory_vendorAccountId_organizationId_key" ON "VendorTrialHistory"("vendorAccountId", "organizationId");

-- AddForeignKey
ALTER TABLE "VendorTrialHistory" ADD CONSTRAINT "VendorTrialHistory_vendorAccountId_organizationId_fkey" FOREIGN KEY ("vendorAccountId", "organizationId") REFERENCES "VendorAccount"("id", "organizationId") ON DELETE CASCADE ON UPDATE CASCADE;


-- 7-day trial duration guard
ALTER TABLE "VendorTrialHistory" ADD CONSTRAINT "VendorTrialHistory_7day_chk"
  CHECK ("endsAt" > "startedAt" AND "endsAt" <= "startedAt" + INTERVAL '7 days 1 minute');

-- Partial unique index: at most one live/active subscription per (organizationId, profileType)
CREATE UNIQUE INDEX "OrganizationSubscription_active_org_profile_key"
  ON "OrganizationSubscription" ("organizationId", "profileType")
  WHERE "status" IN ('TRIALING', 'ACTIVE', 'PAST_DUE', 'GRACE_PERIOD');