-- DropForeignKey
ALTER TABLE "VendorTrialHistory" DROP CONSTRAINT "VendorTrialHistory_subscriptionId_organizationId_profileTy_fkey";

-- AddForeignKey
ALTER TABLE "VendorTrialHistory" ADD CONSTRAINT "VendorTrialHistory_subscriptionId_organizationId_profileTy_fkey" FOREIGN KEY ("subscriptionId", "organizationId", "profileType") REFERENCES "OrganizationSubscription"("id", "organizationId", "profileType") ON DELETE RESTRICT ON UPDATE CASCADE;

