-- Preserve historical rows as NULL; enforce buyer-organization ownership for future associations.
CREATE UNIQUE INDEX "RetailBranch_id_organizationId_key" ON "RetailBranch"("id", "organizationId");
ALTER TABLE "VendorRfq" ADD COLUMN "buyerBranchId" TEXT;
ALTER TABLE "VendorOrder" ADD COLUMN "buyerBranchId" TEXT;
CREATE INDEX "VendorRfq_buyerOrganizationId_buyerBranchId_idx" ON "VendorRfq"("buyerOrganizationId", "buyerBranchId");
CREATE INDEX "VendorOrder_buyerOrganizationId_buyerBranchId_idx" ON "VendorOrder"("buyerOrganizationId", "buyerBranchId");
ALTER TABLE "VendorRfq" ADD CONSTRAINT "VendorRfq_buyerBranchId_buyerOrganizationId_fkey" FOREIGN KEY ("buyerBranchId", "buyerOrganizationId") REFERENCES "RetailBranch"("id", "organizationId") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "VendorOrder" ADD CONSTRAINT "VendorOrder_buyerBranchId_buyerOrganizationId_fkey" FOREIGN KEY ("buyerBranchId", "buyerOrganizationId") REFERENCES "RetailBranch"("id", "organizationId") ON DELETE RESTRICT ON UPDATE RESTRICT;
