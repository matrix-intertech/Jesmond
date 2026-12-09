-- CreateTable
CREATE TABLE "BuyerSavedSupplier" (
    "id" TEXT NOT NULL,
    "buyerOrganizationId" TEXT NOT NULL,
    "vendorAccountId" TEXT NOT NULL,
    "profileId" TEXT,
    "savedByUserId" TEXT NOT NULL,
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "BuyerSavedSupplier_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "VendorOffering_status_isActive_deletedAt_idx" ON "VendorOffering"("status", "isActive", "deletedAt");

-- CreateIndex
CREATE INDEX "BuyerSavedSupplier_buyerOrganizationId_createdAt_idx" ON "BuyerSavedSupplier"("buyerOrganizationId", "createdAt" DESC);

-- CreateIndex
CREATE INDEX "BuyerSavedSupplier_vendorAccountId_idx" ON "BuyerSavedSupplier"("vendorAccountId");

-- CreateIndex
CREATE INDEX "BuyerSavedSupplier_profileId_idx" ON "BuyerSavedSupplier"("profileId");

-- CreateIndex
CREATE UNIQUE INDEX "BuyerSavedSupplier_buyerOrganizationId_vendorAccountId_key" ON "BuyerSavedSupplier"("buyerOrganizationId", "vendorAccountId");

-- AddForeignKey
ALTER TABLE "BuyerSavedSupplier" ADD CONSTRAINT "BuyerSavedSupplier_buyerOrganizationId_fkey" FOREIGN KEY ("buyerOrganizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BuyerSavedSupplier" ADD CONSTRAINT "BuyerSavedSupplier_vendorAccountId_fkey" FOREIGN KEY ("vendorAccountId") REFERENCES "VendorAccount"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BuyerSavedSupplier" ADD CONSTRAINT "BuyerSavedSupplier_profileId_fkey" FOREIGN KEY ("profileId") REFERENCES "VendorBusinessProfile"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BuyerSavedSupplier" ADD CONSTRAINT "BuyerSavedSupplier_savedByUserId_fkey" FOREIGN KEY ("savedByUserId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
