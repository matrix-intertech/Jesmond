-- CreateEnum
CREATE TYPE "VendorBusinessScope" AS ENUM ('ALL_BUSINESSES', 'ASSIGNED_BUSINESSES');

-- AlterTable: add column with safe restricted default for all future inserts
ALTER TABLE "VendorEmployee" ADD COLUMN "businessScope" "VendorBusinessScope" NOT NULL DEFAULT 'ASSIGNED_BUSINESSES';

-- CreateTable
CREATE TABLE "VendorEmployeeBusiness" (
    "id" TEXT NOT NULL,
    "vendorEmployeeId" TEXT NOT NULL,
    "profileId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "VendorEmployeeBusiness_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "VendorEmployeeBusiness_vendorEmployeeId_profileId_key" ON "VendorEmployeeBusiness"("vendorEmployeeId", "profileId");

-- CreateIndex
CREATE INDEX "VendorEmployeeBusiness_profileId_idx" ON "VendorEmployeeBusiness"("profileId");

-- AddForeignKey
ALTER TABLE "VendorEmployeeBusiness" ADD CONSTRAINT "VendorEmployeeBusiness_vendorEmployeeId_fkey" FOREIGN KEY ("vendorEmployeeId") REFERENCES "VendorEmployee"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VendorEmployeeBusiness" ADD CONSTRAINT "VendorEmployeeBusiness_profileId_fkey" FOREIGN KEY ("profileId") REFERENCES "VendorBusinessProfile"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Explicit, non-broadening backfill for existing VendorEmployee records:
-- 1. Owners always retain ALL_BUSINESSES access.
UPDATE "VendorEmployee"
SET "businessScope" = 'ALL_BUSINESSES'
WHERE "isOwner" = true;

-- 2. Existing non-owner employees who previously had ALL_BRANCHES (unrestricted across all profiles
--    in their vendor account) keep ALL_BUSINESSES so existing workflows are not broken without
--    granting any broader access than they previously held.
UPDATE "VendorEmployee"
SET "businessScope" = 'ALL_BUSINESSES'
WHERE "isOwner" = false AND "branchScope" = 'ALL_BRANCHES';

-- 3. Existing non-owner employees who previously had ASSIGNED_BRANCHES remain on ASSIGNED_BUSINESSES
--    and are backfilled with only the distinct businesses owning their currently assigned branches.
INSERT INTO "VendorEmployeeBusiness" ("id", "vendorEmployeeId", "profileId", "createdAt")
SELECT
    md5(eb."vendorEmployeeId" || ':' || vl."profileId"),
    eb."vendorEmployeeId",
    vl."profileId",
    CURRENT_TIMESTAMP
FROM "VendorEmployeeBranch" eb
INNER JOIN "VendorLocation" vl ON vl."id" = eb."locationId"
INNER JOIN "VendorEmployee" ve ON ve."id" = eb."vendorEmployeeId"
WHERE ve."isOwner" = false AND ve."branchScope" = 'ASSIGNED_BRANCHES'
GROUP BY eb."vendorEmployeeId", vl."profileId"
ON CONFLICT ("vendorEmployeeId", "profileId") DO NOTHING;
