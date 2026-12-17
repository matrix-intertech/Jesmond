-- CreateEnum
CREATE TYPE "BugReportCategory" AS ENUM ('BUG_TECHNICAL', 'UI_DESIGN', 'PERFORMANCE', 'LOGIN_AUTH', 'PAYMENT_SUBSCRIPTION', 'FEATURE_REQUEST', 'OTHER');

-- CreateEnum
CREATE TYPE "BugReportStatus" AS ENUM ('NEW', 'UNDER_REVIEW', 'IN_PROGRESS', 'RESOLVED', 'CLOSED');

-- CreateEnum
CREATE TYPE "BugReportPriority" AS ENUM ('LOW', 'MEDIUM', 'HIGH', 'CRITICAL');

-- CreateTable
CREATE TABLE "BugReport" (
    "id" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "category" "BugReportCategory" NOT NULL,
    "status" "BugReportStatus" NOT NULL DEFAULT 'NEW',
    "priority" "BugReportPriority",
    "pageUrl" TEXT,
    "pageRoute" TEXT,
    "browserInfo" TEXT,
    "deviceInfo" TEXT,
    "betaModeEnabled" BOOLEAN NOT NULL DEFAULT false,
    "reporterUserId" TEXT,
    "reporterEmail" TEXT,
    "reporterName" TEXT,
    "organizationId" TEXT,
    "reporterRole" TEXT,
    "attachmentKey" TEXT,
    "attachmentFilename" TEXT,
    "attachmentMimeType" TEXT,
    "attachmentSizeBytes" INTEGER,
    "internalNotes" TEXT,
    "resolvedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "BugReport_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "BugReport_status_createdAt_idx" ON "BugReport"("status", "createdAt" DESC);

-- CreateIndex
CREATE INDEX "BugReport_category_createdAt_idx" ON "BugReport"("category", "createdAt" DESC);

-- CreateIndex
CREATE INDEX "BugReport_createdAt_idx" ON "BugReport"("createdAt" DESC);

-- CreateIndex
CREATE INDEX "BugReport_reporterUserId_idx" ON "BugReport"("reporterUserId");

-- CreateIndex
CREATE INDEX "BugReport_organizationId_idx" ON "BugReport"("organizationId");
