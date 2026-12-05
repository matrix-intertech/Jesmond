-- AlterTable
ALTER TABLE "VendorTrialHistory" ADD COLUMN     "profileType" "SubscriptionProfileType" NOT NULL DEFAULT 'VENDOR';

-- CreateIndex
CREATE UNIQUE INDEX "OrganizationSubscription_id_organizationId_profileType_key" ON "OrganizationSubscription"("id", "organizationId", "profileType");

-- AddForeignKey
ALTER TABLE "VendorTrialHistory" ADD CONSTRAINT "VendorTrialHistory_subscriptionId_organizationId_profileTy_fkey" FOREIGN KEY ("subscriptionId", "organizationId", "profileType") REFERENCES "OrganizationSubscription"("id", "organizationId", "profileType") ON DELETE SET NULL ON UPDATE CASCADE;


-- Enforce VendorTrialHistory.profileType = 'VENDOR'
ALTER TABLE "VendorTrialHistory" ADD CONSTRAINT "VendorTrialHistory_profileType_chk"
  CHECK ("profileType" = 'VENDOR');