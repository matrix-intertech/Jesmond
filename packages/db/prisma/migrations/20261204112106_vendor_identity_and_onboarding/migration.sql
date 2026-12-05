-- CreateEnum
CREATE TYPE "VendorAccountStatus" AS ENUM ('PENDING_ONBOARDING', 'PENDING_VERIFICATION', 'APPROVED', 'REJECTED', 'SUSPENDED', 'DEACTIVATED');

-- CreateEnum
CREATE TYPE "VendorInvitationStatus" AS ENUM ('PENDING', 'ACCEPTED', 'EXPIRED', 'REVOKED');

-- CreateEnum
CREATE TYPE "VendorFulfilmentType" AS ENUM ('VENDOR_DELIVERY', 'BUYER_PICKUP', 'ON_SITE_SERVICE');

-- AlterEnum
ALTER TYPE "AbnExemptionStatus" ADD VALUE 'MORE_INFO_REQUIRED';

-- CreateTable
CREATE TABLE "VendorAccount" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "status" "VendorAccountStatus" NOT NULL DEFAULT 'PENDING_ONBOARDING',
    "allowFirstOrderWithoutRelationship" BOOLEAN NOT NULL DEFAULT true,
    "showExternalContactDetails" BOOLEAN NOT NULL DEFAULT false,
    "verifiedAt" TIMESTAMP(3),
    "rejectedAt" TIMESTAMP(3),
    "rejectedReason" TEXT,
    "suspendedAt" TIMESTAMP(3),
    "suspendedReason" TEXT,
    "deactivatedAt" TIMESTAMP(3),
    "deactivatedReason" TEXT,
    "reactivatedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "VendorAccount_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "VendorInvitation" (
    "id" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "organizationName" TEXT,
    "invitedByOrgId" TEXT,
    "invitedByUserId" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "status" "VendorInvitationStatus" NOT NULL DEFAULT 'PENDING',
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "acceptedAt" TIMESTAMP(3),
    "acceptedOrgId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "VendorInvitation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "VendorAccountStatusHistory" (
    "id" TEXT NOT NULL,
    "vendorAccountId" TEXT NOT NULL,
    "previousStatus" "VendorAccountStatus",
    "newStatus" "VendorAccountStatus" NOT NULL,
    "reason" TEXT,
    "actorUserId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "VendorAccountStatusHistory_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "VendorBusinessProfile" (
    "id" TEXT NOT NULL,
    "vendorAccountId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "description" TEXT,
    "logoUrl" TEXT,
    "fulfilmentOptions" "VendorFulfilmentType"[],
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "VendorBusinessProfile_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "VendorCategory" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "parentId" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "VendorCategory_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "VendorProfileCategory" (
    "profileId" TEXT NOT NULL,
    "categoryId" TEXT NOT NULL,
    "assignedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "VendorProfileCategory_pkey" PRIMARY KEY ("profileId","categoryId")
);

-- CreateTable
CREATE TABLE "VendorLocation" (
    "id" TEXT NOT NULL,
    "profileId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "address" TEXT NOT NULL,
    "stateId" TEXT,
    "cityId" TEXT,
    "suburbId" TEXT,
    "postcode" TEXT,
    "lat" DOUBLE PRECISION,
    "lng" DOUBLE PRECISION,
    "serviceRadiusKm" DOUBLE PRECISION,
    "isPrimary" BOOLEAN NOT NULL DEFAULT false,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "VendorLocation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "VendorProfileStaff" (
    "id" TEXT NOT NULL,
    "profileId" TEXT NOT NULL,
    "orgStaffId" TEXT NOT NULL,
    "locationId" TEXT,
    "permissions" TEXT[],
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "VendorProfileStaff_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "VendorAccount_organizationId_key" ON "VendorAccount"("organizationId");

-- CreateIndex
CREATE INDEX "VendorAccount_status_idx" ON "VendorAccount"("status");

-- CreateIndex
CREATE UNIQUE INDEX "VendorAccount_id_organizationId_key" ON "VendorAccount"("id", "organizationId");

-- CreateIndex
CREATE UNIQUE INDEX "VendorInvitation_tokenHash_key" ON "VendorInvitation"("tokenHash");

-- CreateIndex
CREATE INDEX "VendorInvitation_email_status_idx" ON "VendorInvitation"("email", "status");

-- CreateIndex
CREATE INDEX "VendorInvitation_invitedByOrgId_idx" ON "VendorInvitation"("invitedByOrgId");

-- CreateIndex
CREATE INDEX "VendorInvitation_status_expiresAt_idx" ON "VendorInvitation"("status", "expiresAt");

-- CreateIndex
CREATE INDEX "VendorAccountStatusHistory_vendorAccountId_createdAt_idx" ON "VendorAccountStatusHistory"("vendorAccountId", "createdAt" DESC);

-- CreateIndex
CREATE INDEX "VendorAccountStatusHistory_actorUserId_idx" ON "VendorAccountStatusHistory"("actorUserId");

-- CreateIndex
CREATE UNIQUE INDEX "VendorBusinessProfile_slug_key" ON "VendorBusinessProfile"("slug");

-- CreateIndex
CREATE INDEX "VendorBusinessProfile_vendorAccountId_isActive_idx" ON "VendorBusinessProfile"("vendorAccountId", "isActive");

-- CreateIndex
CREATE UNIQUE INDEX "VendorCategory_name_key" ON "VendorCategory"("name");

-- CreateIndex
CREATE UNIQUE INDEX "VendorCategory_slug_key" ON "VendorCategory"("slug");

-- CreateIndex
CREATE INDEX "VendorCategory_parentId_idx" ON "VendorCategory"("parentId");

-- CreateIndex
CREATE INDEX "VendorCategory_isActive_idx" ON "VendorCategory"("isActive");

-- CreateIndex
CREATE INDEX "VendorProfileCategory_categoryId_idx" ON "VendorProfileCategory"("categoryId");

-- CreateIndex
CREATE INDEX "VendorLocation_profileId_isActive_idx" ON "VendorLocation"("profileId", "isActive");

-- CreateIndex
CREATE INDEX "VendorLocation_stateId_idx" ON "VendorLocation"("stateId");

-- CreateIndex
CREATE INDEX "VendorLocation_cityId_idx" ON "VendorLocation"("cityId");

-- CreateIndex
CREATE INDEX "VendorLocation_suburbId_idx" ON "VendorLocation"("suburbId");

-- CreateIndex
CREATE INDEX "VendorProfileStaff_orgStaffId_idx" ON "VendorProfileStaff"("orgStaffId");

-- CreateIndex
CREATE INDEX "VendorProfileStaff_locationId_idx" ON "VendorProfileStaff"("locationId");

-- CreateIndex
CREATE UNIQUE INDEX "VendorProfileStaff_profileId_orgStaffId_locationId_key" ON "VendorProfileStaff"("profileId", "orgStaffId", "locationId");

-- AddForeignKey
ALTER TABLE "VendorAccount" ADD CONSTRAINT "VendorAccount_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VendorInvitation" ADD CONSTRAINT "VendorInvitation_invitedByOrgId_fkey" FOREIGN KEY ("invitedByOrgId") REFERENCES "Organization"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VendorInvitation" ADD CONSTRAINT "VendorInvitation_invitedByUserId_fkey" FOREIGN KEY ("invitedByUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VendorInvitation" ADD CONSTRAINT "VendorInvitation_acceptedOrgId_fkey" FOREIGN KEY ("acceptedOrgId") REFERENCES "Organization"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VendorAccountStatusHistory" ADD CONSTRAINT "VendorAccountStatusHistory_vendorAccountId_fkey" FOREIGN KEY ("vendorAccountId") REFERENCES "VendorAccount"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VendorAccountStatusHistory" ADD CONSTRAINT "VendorAccountStatusHistory_actorUserId_fkey" FOREIGN KEY ("actorUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VendorBusinessProfile" ADD CONSTRAINT "VendorBusinessProfile_vendorAccountId_fkey" FOREIGN KEY ("vendorAccountId") REFERENCES "VendorAccount"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VendorCategory" ADD CONSTRAINT "VendorCategory_parentId_fkey" FOREIGN KEY ("parentId") REFERENCES "VendorCategory"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VendorProfileCategory" ADD CONSTRAINT "VendorProfileCategory_profileId_fkey" FOREIGN KEY ("profileId") REFERENCES "VendorBusinessProfile"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VendorProfileCategory" ADD CONSTRAINT "VendorProfileCategory_categoryId_fkey" FOREIGN KEY ("categoryId") REFERENCES "VendorCategory"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VendorLocation" ADD CONSTRAINT "VendorLocation_profileId_fkey" FOREIGN KEY ("profileId") REFERENCES "VendorBusinessProfile"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VendorLocation" ADD CONSTRAINT "VendorLocation_stateId_fkey" FOREIGN KEY ("stateId") REFERENCES "State"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VendorLocation" ADD CONSTRAINT "VendorLocation_cityId_fkey" FOREIGN KEY ("cityId") REFERENCES "City"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VendorLocation" ADD CONSTRAINT "VendorLocation_suburbId_fkey" FOREIGN KEY ("suburbId") REFERENCES "Suburb"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VendorProfileStaff" ADD CONSTRAINT "VendorProfileStaff_profileId_fkey" FOREIGN KEY ("profileId") REFERENCES "VendorBusinessProfile"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VendorProfileStaff" ADD CONSTRAINT "VendorProfileStaff_orgStaffId_fkey" FOREIGN KEY ("orgStaffId") REFERENCES "OrgStaff"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VendorProfileStaff" ADD CONSTRAINT "VendorProfileStaff_locationId_fkey" FOREIGN KEY ("locationId") REFERENCES "VendorLocation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Partial unique index: enforce at most one profile-wide (locationId IS NULL) staff assignment per (profileId, orgStaffId)
CREATE UNIQUE INDEX "VendorProfileStaff_profile_staff_global_key" ON "VendorProfileStaff"("profileId", "orgStaffId") WHERE "locationId" IS NULL;
