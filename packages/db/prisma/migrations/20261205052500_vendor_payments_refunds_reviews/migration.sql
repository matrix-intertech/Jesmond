-- CreateEnum
CREATE TYPE "VendorOfflinePaymentMethod" AS ENUM ('BANK_TRANSFER', 'CASH', 'UPI', 'CHEQUE', 'CARD_TERMINAL_OFFLINE', 'OTHER');

-- CreateEnum
CREATE TYPE "VendorOrderPaymentStatus" AS ENUM ('PENDING_VERIFICATION', 'CONFIRMED', 'DISPUTED', 'CANCELLED', 'REVERSED');

-- CreateEnum
CREATE TYPE "VendorOrderRefundStatus" AS ENUM ('RECORDED', 'CONFIRMED_BY_BUYER', 'DISPUTED');

-- CreateEnum
CREATE TYPE "VendorReviewModerationStatus" AS ENUM ('PENDING_MODERATION', 'APPROVED', 'HIDDEN', 'REJECTED');

-- CreateTable
CREATE TABLE "VendorOrderPayment" (
    "id" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "buyerOrganizationId" TEXT NOT NULL,
    "vendorAccountId" TEXT NOT NULL,
    "amountMinor" INTEGER NOT NULL,
    "currency" VARCHAR(3) NOT NULL DEFAULT 'AUD',
    "paymentMethod" "VendorOfflinePaymentMethod" NOT NULL,
    "status" "VendorOrderPaymentStatus" NOT NULL DEFAULT 'PENDING_VERIFICATION',
    "externalReference" TEXT,
    "paidAt" TIMESTAMP(3) NOT NULL,
    "notes" TEXT,
    "disputeReason" TEXT,
    "proofFileName" TEXT,
    "proofKey" TEXT,
    "proofMimeType" TEXT,
    "proofSizeBytes" INTEGER,
    "recordedByUserId" TEXT NOT NULL,
    "verifiedByUserId" TEXT,
    "verifiedAt" TIMESTAMP(3),
    "disputedAt" TIMESTAMP(3),
    "cancelledAt" TIMESTAMP(3),
    "reversedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "VendorOrderPayment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "VendorOrderPaymentStatusHistory" (
    "id" TEXT NOT NULL,
    "paymentId" TEXT NOT NULL,
    "previousStatus" "VendorOrderPaymentStatus",
    "newStatus" "VendorOrderPaymentStatus" NOT NULL,
    "reason" TEXT,
    "actorUserId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "VendorOrderPaymentStatusHistory_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "VendorOrderRefundRecord" (
    "id" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "buyerOrganizationId" TEXT NOT NULL,
    "vendorAccountId" TEXT NOT NULL,
    "paymentId" TEXT,
    "amountMinor" INTEGER NOT NULL,
    "currency" VARCHAR(3) NOT NULL DEFAULT 'AUD',
    "refundMethod" "VendorOfflinePaymentMethod" NOT NULL,
    "externalReference" TEXT,
    "refundedAt" TIMESTAMP(3) NOT NULL,
    "notes" TEXT,
    "disputeReason" TEXT,
    "status" "VendorOrderRefundStatus" NOT NULL DEFAULT 'RECORDED',
    "recordedByUserId" TEXT NOT NULL,
    "confirmedByUserId" TEXT,
    "confirmedAt" TIMESTAMP(3),
    "disputedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "VendorOrderRefundRecord_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "VendorReview" (
    "id" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "buyerOrganizationId" TEXT NOT NULL,
    "vendorAccountId" TEXT NOT NULL,
    "vendorProfileId" TEXT NOT NULL,
    "qualityRating" INTEGER NOT NULL,
    "punctualityRating" INTEGER NOT NULL,
    "communicationRating" INTEGER NOT NULL,
    "overallRating" INTEGER NOT NULL,
    "comment" TEXT,
    "moderationStatus" "VendorReviewModerationStatus" NOT NULL DEFAULT 'PENDING_MODERATION',
    "submittedByUserId" TEXT NOT NULL,
    "submittedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "moderatedByUserId" TEXT,
    "moderatedAt" TIMESTAMP(3),
    "moderationReason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "VendorReview_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "VendorReviewModerationHistory" (
    "id" TEXT NOT NULL,
    "reviewId" TEXT NOT NULL,
    "previousStatus" "VendorReviewModerationStatus",
    "newStatus" "VendorReviewModerationStatus" NOT NULL,
    "reason" TEXT NOT NULL,
    "actorUserId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "VendorReviewModerationHistory_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "VendorReviewResponse" (
    "id" TEXT NOT NULL,
    "reviewId" TEXT NOT NULL,
    "vendorAccountId" TEXT NOT NULL,
    "responseText" TEXT NOT NULL,
    "respondedByUserId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "VendorReviewResponse_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "VendorOrderPayment_orderId_status_idx" ON "VendorOrderPayment"("orderId", "status");

-- CreateIndex
CREATE INDEX "VendorOrderPayment_buyerOrganizationId_status_createdAt_idx" ON "VendorOrderPayment"("buyerOrganizationId", "status", "createdAt" DESC);

-- CreateIndex
CREATE INDEX "VendorOrderPayment_vendorAccountId_status_createdAt_idx" ON "VendorOrderPayment"("vendorAccountId", "status", "createdAt" DESC);

-- CreateIndex
CREATE INDEX "VendorOrderPaymentStatusHistory_paymentId_createdAt_idx" ON "VendorOrderPaymentStatusHistory"("paymentId", "createdAt" DESC);

-- CreateIndex
CREATE INDEX "VendorOrderPaymentStatusHistory_actorUserId_idx" ON "VendorOrderPaymentStatusHistory"("actorUserId");

-- CreateIndex
CREATE INDEX "VendorOrderRefundRecord_orderId_status_idx" ON "VendorOrderRefundRecord"("orderId", "status");

-- CreateIndex
CREATE INDEX "VendorOrderRefundRecord_paymentId_idx" ON "VendorOrderRefundRecord"("paymentId");

-- CreateIndex
CREATE INDEX "VendorOrderRefundRecord_buyerOrganizationId_status_idx" ON "VendorOrderRefundRecord"("buyerOrganizationId", "status");

-- CreateIndex
CREATE INDEX "VendorOrderRefundRecord_vendorAccountId_status_idx" ON "VendorOrderRefundRecord"("vendorAccountId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "VendorReview_orderId_key" ON "VendorReview"("orderId");

-- CreateIndex
CREATE INDEX "VendorReview_vendorAccountId_moderationStatus_createdAt_idx" ON "VendorReview"("vendorAccountId", "moderationStatus", "createdAt" DESC);

-- CreateIndex
CREATE INDEX "VendorReview_vendorProfileId_moderationStatus_createdAt_idx" ON "VendorReview"("vendorProfileId", "moderationStatus", "createdAt" DESC);

-- CreateIndex
CREATE INDEX "VendorReview_buyerOrganizationId_idx" ON "VendorReview"("buyerOrganizationId");

-- CreateIndex
CREATE UNIQUE INDEX "VendorReview_id_vendorAccountId_key" ON "VendorReview"("id", "vendorAccountId");

-- CreateIndex
CREATE UNIQUE INDEX "VendorReview_orderId_buyerOrganizationId_vendorAccountId_key" ON "VendorReview"("orderId", "buyerOrganizationId", "vendorAccountId");

-- CreateIndex
CREATE INDEX "VendorReviewModerationHistory_reviewId_createdAt_idx" ON "VendorReviewModerationHistory"("reviewId", "createdAt" DESC);

-- CreateIndex
CREATE INDEX "VendorReviewModerationHistory_actorUserId_idx" ON "VendorReviewModerationHistory"("actorUserId");

-- CreateIndex
CREATE UNIQUE INDEX "VendorReviewResponse_reviewId_key" ON "VendorReviewResponse"("reviewId");

-- CreateIndex
CREATE INDEX "VendorReviewResponse_vendorAccountId_idx" ON "VendorReviewResponse"("vendorAccountId");

-- CreateIndex
CREATE UNIQUE INDEX "VendorReviewResponse_reviewId_vendorAccountId_key" ON "VendorReviewResponse"("reviewId", "vendorAccountId");

-- CreateIndex
CREATE UNIQUE INDEX "VendorOrder_id_buyerOrganizationId_vendorAccountId_key" ON "VendorOrder"("id", "buyerOrganizationId", "vendorAccountId");

-- AddForeignKey
ALTER TABLE "VendorOrderPayment" ADD CONSTRAINT "VendorOrderPayment_orderId_buyerOrganizationId_vendorAccou_fkey" FOREIGN KEY ("orderId", "buyerOrganizationId", "vendorAccountId") REFERENCES "VendorOrder"("id", "buyerOrganizationId", "vendorAccountId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VendorOrderPayment" ADD CONSTRAINT "VendorOrderPayment_buyerOrganizationId_fkey" FOREIGN KEY ("buyerOrganizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VendorOrderPayment" ADD CONSTRAINT "VendorOrderPayment_vendorAccountId_fkey" FOREIGN KEY ("vendorAccountId") REFERENCES "VendorAccount"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VendorOrderPayment" ADD CONSTRAINT "VendorOrderPayment_recordedByUserId_fkey" FOREIGN KEY ("recordedByUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VendorOrderPayment" ADD CONSTRAINT "VendorOrderPayment_verifiedByUserId_fkey" FOREIGN KEY ("verifiedByUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VendorOrderPaymentStatusHistory" ADD CONSTRAINT "VendorOrderPaymentStatusHistory_paymentId_fkey" FOREIGN KEY ("paymentId") REFERENCES "VendorOrderPayment"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VendorOrderPaymentStatusHistory" ADD CONSTRAINT "VendorOrderPaymentStatusHistory_actorUserId_fkey" FOREIGN KEY ("actorUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VendorOrderRefundRecord" ADD CONSTRAINT "VendorOrderRefundRecord_orderId_buyerOrganizationId_vendor_fkey" FOREIGN KEY ("orderId", "buyerOrganizationId", "vendorAccountId") REFERENCES "VendorOrder"("id", "buyerOrganizationId", "vendorAccountId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VendorOrderRefundRecord" ADD CONSTRAINT "VendorOrderRefundRecord_paymentId_fkey" FOREIGN KEY ("paymentId") REFERENCES "VendorOrderPayment"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VendorOrderRefundRecord" ADD CONSTRAINT "VendorOrderRefundRecord_buyerOrganizationId_fkey" FOREIGN KEY ("buyerOrganizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VendorOrderRefundRecord" ADD CONSTRAINT "VendorOrderRefundRecord_vendorAccountId_fkey" FOREIGN KEY ("vendorAccountId") REFERENCES "VendorAccount"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VendorOrderRefundRecord" ADD CONSTRAINT "VendorOrderRefundRecord_recordedByUserId_fkey" FOREIGN KEY ("recordedByUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VendorOrderRefundRecord" ADD CONSTRAINT "VendorOrderRefundRecord_confirmedByUserId_fkey" FOREIGN KEY ("confirmedByUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VendorReview" ADD CONSTRAINT "VendorReview_orderId_buyerOrganizationId_vendorAccountId_fkey" FOREIGN KEY ("orderId", "buyerOrganizationId", "vendorAccountId") REFERENCES "VendorOrder"("id", "buyerOrganizationId", "vendorAccountId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VendorReview" ADD CONSTRAINT "VendorReview_buyerOrganizationId_fkey" FOREIGN KEY ("buyerOrganizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VendorReview" ADD CONSTRAINT "VendorReview_vendorAccountId_fkey" FOREIGN KEY ("vendorAccountId") REFERENCES "VendorAccount"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VendorReview" ADD CONSTRAINT "VendorReview_vendorProfileId_vendorAccountId_fkey" FOREIGN KEY ("vendorProfileId", "vendorAccountId") REFERENCES "VendorBusinessProfile"("id", "vendorAccountId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VendorReview" ADD CONSTRAINT "VendorReview_submittedByUserId_fkey" FOREIGN KEY ("submittedByUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VendorReview" ADD CONSTRAINT "VendorReview_moderatedByUserId_fkey" FOREIGN KEY ("moderatedByUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VendorReviewModerationHistory" ADD CONSTRAINT "VendorReviewModerationHistory_reviewId_fkey" FOREIGN KEY ("reviewId") REFERENCES "VendorReview"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VendorReviewModerationHistory" ADD CONSTRAINT "VendorReviewModerationHistory_actorUserId_fkey" FOREIGN KEY ("actorUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VendorReviewResponse" ADD CONSTRAINT "VendorReviewResponse_reviewId_vendorAccountId_fkey" FOREIGN KEY ("reviewId", "vendorAccountId") REFERENCES "VendorReview"("id", "vendorAccountId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VendorReviewResponse" ADD CONSTRAINT "VendorReviewResponse_vendorAccountId_fkey" FOREIGN KEY ("vendorAccountId") REFERENCES "VendorAccount"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VendorReviewResponse" ADD CONSTRAINT "VendorReviewResponse_respondedByUserId_fkey" FOREIGN KEY ("respondedByUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- ============================================================================
-- Phase 5 Custom Constraints & Partial Unique Indexes
-- ============================================================================

-- Payment amount > 0 and proof file size <= 10MB
ALTER TABLE "VendorOrderPayment"
  ADD CONSTRAINT "VendorOrderPayment_amount_chk"
  CHECK ("amountMinor" > 0 AND ("proofSizeBytes" IS NULL OR ("proofSizeBytes" > 0 AND "proofSizeBytes" <= 10485760)));

-- Prevent duplicate external payment references per vendor (excluding cancelled payments)
CREATE UNIQUE INDEX "VendorOrderPayment_vendor_ext_ref_key"
  ON "VendorOrderPayment" ("vendorAccountId", "externalReference")
  WHERE ("externalReference" IS NOT NULL AND "status" <> 'CANCELLED');

-- Refund amount > 0
ALTER TABLE "VendorOrderRefundRecord"
  ADD CONSTRAINT "VendorOrderRefundRecord_amount_chk"
  CHECK ("amountMinor" > 0);

-- Review rating dimensions strictly 1..5
ALTER TABLE "VendorReview"
  ADD CONSTRAINT "VendorReview_ratings_chk"
  CHECK (
    "qualityRating" BETWEEN 1 AND 5 AND
    "punctualityRating" BETWEEN 1 AND 5 AND
    "communicationRating" BETWEEN 1 AND 5 AND
    "overallRating" BETWEEN 1 AND 5
  );
