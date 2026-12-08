-- CreateEnum
CREATE TYPE "VendorEmployeeStatus" AS ENUM ('INVITED', 'ACTIVE', 'DEACTIVATED');

-- CreateEnum
CREATE TYPE "VendorBranchScope" AS ENUM ('ALL_BRANCHES', 'ASSIGNED_BRANCHES');

-- CreateTable
CREATE TABLE "VendorRole" (
    "id" TEXT NOT NULL,
    "vendorAccountId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "description" TEXT,
    "isSystem" BOOLEAN NOT NULL DEFAULT false,
    "isProtected" BOOLEAN NOT NULL DEFAULT false,
    "permissions" TEXT[] NOT NULL,
    "createdByUserId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "VendorRole_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "VendorEmployee" (
    "id" TEXT NOT NULL,
    "vendorAccountId" TEXT NOT NULL,
    "userId" TEXT,
    "orgStaffId" TEXT,
    "vendorRoleId" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "firstName" TEXT,
    "lastName" TEXT,
    "status" "VendorEmployeeStatus" NOT NULL DEFAULT 'INVITED',
    "isOwner" BOOLEAN NOT NULL DEFAULT false,
    "branchScope" "VendorBranchScope" NOT NULL DEFAULT 'ALL_BRANCHES',
    "invitedByUserId" TEXT,
    "inviteTokenHash" TEXT,
    "inviteExpiresAt" TIMESTAMP(3),
    "invitationMessage" TEXT,
    "acceptedAt" TIMESTAMP(3),
    "deactivatedAt" TIMESTAMP(3),
    "deactivatedReason" TEXT,
    "lastLoginAt" TIMESTAMP(3),
    "lastActiveAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "VendorEmployee_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "VendorEmployeeBranch" (
    "id" TEXT NOT NULL,
    "vendorEmployeeId" TEXT NOT NULL,
    "locationId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "VendorEmployeeBranch_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "VendorRole_vendorAccountId_slug_key" ON "VendorRole"("vendorAccountId", "slug");

-- CreateIndex
CREATE INDEX "VendorRole_vendorAccountId_idx" ON "VendorRole"("vendorAccountId");

-- CreateIndex
CREATE UNIQUE INDEX "VendorEmployee_inviteTokenHash_key" ON "VendorEmployee"("inviteTokenHash");

-- CreateIndex
CREATE UNIQUE INDEX "VendorEmployee_vendorAccountId_email_key" ON "VendorEmployee"("vendorAccountId", "email");

-- CreateIndex
CREATE UNIQUE INDEX "VendorEmployee_vendorAccountId_userId_key" ON "VendorEmployee"("vendorAccountId", "userId");

-- CreateIndex
CREATE INDEX "VendorEmployee_vendorAccountId_status_idx" ON "VendorEmployee"("vendorAccountId", "status");

-- CreateIndex
CREATE INDEX "VendorEmployee_userId_status_idx" ON "VendorEmployee"("userId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "VendorEmployeeBranch_vendorEmployeeId_locationId_key" ON "VendorEmployeeBranch"("vendorEmployeeId", "locationId");

-- CreateIndex
CREATE INDEX "VendorEmployeeBranch_locationId_idx" ON "VendorEmployeeBranch"("locationId");

-- AddForeignKey
ALTER TABLE "VendorRole" ADD CONSTRAINT "VendorRole_vendorAccountId_fkey" FOREIGN KEY ("vendorAccountId") REFERENCES "VendorAccount"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VendorEmployee" ADD CONSTRAINT "VendorEmployee_vendorAccountId_fkey" FOREIGN KEY ("vendorAccountId") REFERENCES "VendorAccount"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VendorEmployee" ADD CONSTRAINT "VendorEmployee_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VendorEmployee" ADD CONSTRAINT "VendorEmployee_orgStaffId_fkey" FOREIGN KEY ("orgStaffId") REFERENCES "OrgStaff"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VendorEmployee" ADD CONSTRAINT "VendorEmployee_vendorRoleId_fkey" FOREIGN KEY ("vendorRoleId") REFERENCES "VendorRole"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VendorEmployee" ADD CONSTRAINT "VendorEmployee_invitedByUserId_fkey" FOREIGN KEY ("invitedByUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VendorEmployeeBranch" ADD CONSTRAINT "VendorEmployeeBranch_vendorEmployeeId_fkey" FOREIGN KEY ("vendorEmployeeId") REFERENCES "VendorEmployee"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VendorEmployeeBranch" ADD CONSTRAINT "VendorEmployeeBranch_locationId_fkey" FOREIGN KEY ("locationId") REFERENCES "VendorLocation"("id") ON DELETE CASCADE ON UPDATE CASCADE;
