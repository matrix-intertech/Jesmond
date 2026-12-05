-- CreateEnum
CREATE TYPE "VendorRfqStatus" AS ENUM ('DRAFT', 'OPEN', 'QUOTED', 'AWARDED', 'CANCELLED', 'EXPIRED');

-- CreateEnum
CREATE TYPE "VendorRfqRecipientStatus" AS ENUM ('INVITED', 'VIEWED', 'ACCEPTED_TO_QUOTE', 'DECLINED', 'QUOTED', 'EXPIRED');

-- CreateEnum
CREATE TYPE "VendorQuotationStatus" AS ENUM ('DRAFT', 'SUBMITTED', 'VIEWED', 'ACCEPTED', 'REJECTED', 'WITHDRAWN', 'SUPERSEDED', 'EXPIRED');

-- AlterTable
ALTER TABLE "VendorOrder" ADD COLUMN     "quotationId" TEXT;

-- AlterTable
ALTER TABLE "VendorOrderItem" ADD COLUMN     "description" TEXT,
ADD COLUMN     "isCustomItem" BOOLEAN NOT NULL DEFAULT false,
ALTER COLUMN "offeringId" DROP NOT NULL;

-- CreateTable
CREATE TABLE "VendorRfq" (
    "id" TEXT NOT NULL,
    "rfqNumber" TEXT NOT NULL,
    "buyerOrganizationId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT,
    "deliveryNotes" TEXT,
    "deliveryPostcode" TEXT,
    "requiredByDate" TIMESTAMP(3),
    "currency" VARCHAR(3) NOT NULL DEFAULT 'AUD',
    "status" "VendorRfqStatus" NOT NULL DEFAULT 'DRAFT',
    "expiresAt" TIMESTAMP(3),
    "publishedAt" TIMESTAMP(3),
    "awardedAt" TIMESTAMP(3),
    "cancelledAt" TIMESTAMP(3),
    "cancellationReason" TEXT,
    "createdByUserId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "VendorRfq_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "VendorRfqItem" (
    "id" TEXT NOT NULL,
    "rfqId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT,
    "specifications" TEXT,
    "quantity" INTEGER NOT NULL,
    "unitOfMeasure" TEXT NOT NULL DEFAULT 'UNIT',
    "referenceOfferingId" TEXT,
    "displayOrder" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "VendorRfqItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "VendorRfqAttachment" (
    "id" TEXT NOT NULL,
    "rfqId" TEXT NOT NULL,
    "fileName" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "url" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "sizeBytes" INTEGER NOT NULL,
    "uploadedByUserId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "VendorRfqAttachment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "VendorRfqRecipient" (
    "id" TEXT NOT NULL,
    "rfqId" TEXT NOT NULL,
    "vendorAccountId" TEXT NOT NULL,
    "profileId" TEXT NOT NULL,
    "locationId" TEXT,
    "status" "VendorRfqRecipientStatus" NOT NULL DEFAULT 'INVITED',
    "declineReason" TEXT,
    "invitedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "viewedAt" TIMESTAMP(3),
    "respondedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "VendorRfqRecipient_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "VendorRfqStatusHistory" (
    "id" TEXT NOT NULL,
    "rfqId" TEXT NOT NULL,
    "previousStatus" "VendorRfqStatus",
    "newStatus" "VendorRfqStatus" NOT NULL,
    "reason" TEXT,
    "actorUserId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "VendorRfqStatusHistory_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "VendorQuotation" (
    "id" TEXT NOT NULL,
    "quoteNumber" TEXT NOT NULL,
    "rfqId" TEXT NOT NULL,
    "recipientId" TEXT NOT NULL,
    "buyerOrganizationId" TEXT NOT NULL,
    "vendorAccountId" TEXT NOT NULL,
    "profileId" TEXT NOT NULL,
    "locationId" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "parentQuotationId" TEXT,
    "status" "VendorQuotationStatus" NOT NULL DEFAULT 'DRAFT',
    "currency" VARCHAR(3) NOT NULL DEFAULT 'AUD',
    "subtotalMinor" INTEGER NOT NULL,
    "taxMinor" INTEGER NOT NULL DEFAULT 0,
    "totalMinor" INTEGER NOT NULL,
    "validUntil" TIMESTAMP(3) NOT NULL,
    "vendorNotes" TEXT,
    "rejectionReason" TEXT,
    "withdrawalReason" TEXT,
    "submittedAt" TIMESTAMP(3),
    "viewedAt" TIMESTAMP(3),
    "acceptedAt" TIMESTAMP(3),
    "rejectedAt" TIMESTAMP(3),
    "withdrawnAt" TIMESTAMP(3),
    "supersededAt" TIMESTAMP(3),
    "createdByUserId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "VendorQuotation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "VendorQuotationItem" (
    "id" TEXT NOT NULL,
    "quotationId" TEXT NOT NULL,
    "rfqItemId" TEXT NOT NULL,
    "offeringId" TEXT,
    "isCustomItem" BOOLEAN NOT NULL DEFAULT false,
    "itemName" TEXT NOT NULL,
    "description" TEXT,
    "unitOfMeasure" TEXT NOT NULL,
    "quantity" INTEGER NOT NULL,
    "unitPriceMinor" INTEGER NOT NULL,
    "currency" VARCHAR(3) NOT NULL,
    "lineTotalMinor" INTEGER NOT NULL,
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "VendorQuotationItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "VendorQuotationStatusHistory" (
    "id" TEXT NOT NULL,
    "quotationId" TEXT NOT NULL,
    "previousStatus" "VendorQuotationStatus",
    "newStatus" "VendorQuotationStatus" NOT NULL,
    "reason" TEXT,
    "actorUserId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "VendorQuotationStatusHistory_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "VendorRfq_rfqNumber_key" ON "VendorRfq"("rfqNumber");

-- CreateIndex
CREATE INDEX "VendorRfq_buyerOrganizationId_status_createdAt_idx" ON "VendorRfq"("buyerOrganizationId", "status", "createdAt" DESC);

-- CreateIndex
CREATE INDEX "VendorRfq_status_expiresAt_idx" ON "VendorRfq"("status", "expiresAt");

-- CreateIndex
CREATE INDEX "VendorRfqItem_rfqId_displayOrder_idx" ON "VendorRfqItem"("rfqId", "displayOrder");

-- CreateIndex
CREATE INDEX "VendorRfqItem_referenceOfferingId_idx" ON "VendorRfqItem"("referenceOfferingId");

-- CreateIndex
CREATE INDEX "VendorRfqAttachment_rfqId_idx" ON "VendorRfqAttachment"("rfqId");

-- CreateIndex
CREATE INDEX "VendorRfqRecipient_vendorAccountId_status_idx" ON "VendorRfqRecipient"("vendorAccountId", "status");

-- CreateIndex
CREATE INDEX "VendorRfqRecipient_profileId_status_idx" ON "VendorRfqRecipient"("profileId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "VendorRfqRecipient_rfqId_vendorAccountId_profileId_key" ON "VendorRfqRecipient"("rfqId", "vendorAccountId", "profileId");

-- CreateIndex
CREATE INDEX "VendorRfqStatusHistory_rfqId_createdAt_idx" ON "VendorRfqStatusHistory"("rfqId", "createdAt" DESC);

-- CreateIndex
CREATE INDEX "VendorRfqStatusHistory_actorUserId_idx" ON "VendorRfqStatusHistory"("actorUserId");

-- CreateIndex
CREATE UNIQUE INDEX "VendorQuotation_quoteNumber_key" ON "VendorQuotation"("quoteNumber");

-- CreateIndex
CREATE INDEX "VendorQuotation_rfqId_status_idx" ON "VendorQuotation"("rfqId", "status");

-- CreateIndex
CREATE INDEX "VendorQuotation_vendorAccountId_status_idx" ON "VendorQuotation"("vendorAccountId", "status");

-- CreateIndex
CREATE INDEX "VendorQuotation_buyerOrganizationId_status_idx" ON "VendorQuotation"("buyerOrganizationId", "status");

-- CreateIndex
CREATE INDEX "VendorQuotation_status_validUntil_idx" ON "VendorQuotation"("status", "validUntil");

-- CreateIndex
CREATE UNIQUE INDEX "VendorQuotation_recipientId_version_key" ON "VendorQuotation"("recipientId", "version");

-- CreateIndex
CREATE INDEX "VendorQuotationItem_quotationId_idx" ON "VendorQuotationItem"("quotationId");

-- CreateIndex
CREATE INDEX "VendorQuotationItem_offeringId_idx" ON "VendorQuotationItem"("offeringId");

-- CreateIndex
CREATE UNIQUE INDEX "VendorQuotationItem_quotationId_rfqItemId_key" ON "VendorQuotationItem"("quotationId", "rfqItemId");

-- CreateIndex
CREATE INDEX "VendorQuotationStatusHistory_quotationId_createdAt_idx" ON "VendorQuotationStatusHistory"("quotationId", "createdAt" DESC);

-- CreateIndex
CREATE INDEX "VendorQuotationStatusHistory_actorUserId_idx" ON "VendorQuotationStatusHistory"("actorUserId");

-- CreateIndex
CREATE UNIQUE INDEX "VendorOrder_quotationId_key" ON "VendorOrder"("quotationId");

-- AddForeignKey
ALTER TABLE "VendorOrder" ADD CONSTRAINT "VendorOrder_quotationId_fkey" FOREIGN KEY ("quotationId") REFERENCES "VendorQuotation"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VendorRfq" ADD CONSTRAINT "VendorRfq_buyerOrganizationId_fkey" FOREIGN KEY ("buyerOrganizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VendorRfq" ADD CONSTRAINT "VendorRfq_createdByUserId_fkey" FOREIGN KEY ("createdByUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VendorRfqItem" ADD CONSTRAINT "VendorRfqItem_rfqId_fkey" FOREIGN KEY ("rfqId") REFERENCES "VendorRfq"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VendorRfqItem" ADD CONSTRAINT "VendorRfqItem_referenceOfferingId_fkey" FOREIGN KEY ("referenceOfferingId") REFERENCES "VendorOffering"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VendorRfqAttachment" ADD CONSTRAINT "VendorRfqAttachment_rfqId_fkey" FOREIGN KEY ("rfqId") REFERENCES "VendorRfq"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VendorRfqAttachment" ADD CONSTRAINT "VendorRfqAttachment_uploadedByUserId_fkey" FOREIGN KEY ("uploadedByUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VendorRfqRecipient" ADD CONSTRAINT "VendorRfqRecipient_rfqId_fkey" FOREIGN KEY ("rfqId") REFERENCES "VendorRfq"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VendorRfqRecipient" ADD CONSTRAINT "VendorRfqRecipient_vendorAccountId_fkey" FOREIGN KEY ("vendorAccountId") REFERENCES "VendorAccount"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VendorRfqRecipient" ADD CONSTRAINT "VendorRfqRecipient_profileId_vendorAccountId_fkey" FOREIGN KEY ("profileId", "vendorAccountId") REFERENCES "VendorBusinessProfile"("id", "vendorAccountId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VendorRfqRecipient" ADD CONSTRAINT "VendorRfqRecipient_locationId_fkey" FOREIGN KEY ("locationId") REFERENCES "VendorLocation"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VendorRfqStatusHistory" ADD CONSTRAINT "VendorRfqStatusHistory_rfqId_fkey" FOREIGN KEY ("rfqId") REFERENCES "VendorRfq"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VendorRfqStatusHistory" ADD CONSTRAINT "VendorRfqStatusHistory_actorUserId_fkey" FOREIGN KEY ("actorUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VendorQuotation" ADD CONSTRAINT "VendorQuotation_rfqId_fkey" FOREIGN KEY ("rfqId") REFERENCES "VendorRfq"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VendorQuotation" ADD CONSTRAINT "VendorQuotation_recipientId_fkey" FOREIGN KEY ("recipientId") REFERENCES "VendorRfqRecipient"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VendorQuotation" ADD CONSTRAINT "VendorQuotation_buyerOrganizationId_fkey" FOREIGN KEY ("buyerOrganizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VendorQuotation" ADD CONSTRAINT "VendorQuotation_vendorAccountId_fkey" FOREIGN KEY ("vendorAccountId") REFERENCES "VendorAccount"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VendorQuotation" ADD CONSTRAINT "VendorQuotation_profileId_vendorAccountId_fkey" FOREIGN KEY ("profileId", "vendorAccountId") REFERENCES "VendorBusinessProfile"("id", "vendorAccountId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VendorQuotation" ADD CONSTRAINT "VendorQuotation_locationId_fkey" FOREIGN KEY ("locationId") REFERENCES "VendorLocation"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VendorQuotation" ADD CONSTRAINT "VendorQuotation_parentQuotationId_fkey" FOREIGN KEY ("parentQuotationId") REFERENCES "VendorQuotation"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VendorQuotation" ADD CONSTRAINT "VendorQuotation_createdByUserId_fkey" FOREIGN KEY ("createdByUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VendorQuotationItem" ADD CONSTRAINT "VendorQuotationItem_quotationId_fkey" FOREIGN KEY ("quotationId") REFERENCES "VendorQuotation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VendorQuotationItem" ADD CONSTRAINT "VendorQuotationItem_rfqItemId_fkey" FOREIGN KEY ("rfqItemId") REFERENCES "VendorRfqItem"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VendorQuotationItem" ADD CONSTRAINT "VendorQuotationItem_offeringId_fkey" FOREIGN KEY ("offeringId") REFERENCES "VendorOffering"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VendorQuotationStatusHistory" ADD CONSTRAINT "VendorQuotationStatusHistory_quotationId_fkey" FOREIGN KEY ("quotationId") REFERENCES "VendorQuotation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VendorQuotationStatusHistory" ADD CONSTRAINT "VendorQuotationStatusHistory_actorUserId_fkey" FOREIGN KEY ("actorUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- ============================================================================
-- Phase 4 Custom Constraints & Partial Unique Indexes
-- ============================================================================

-- Single award per RFQ: at most one ACCEPTED quotation per rfqId
CREATE UNIQUE INDEX "VendorQuotation_rfq_accepted_key"
  ON "VendorQuotation" ("rfqId")
  WHERE ("status" = 'ACCEPTED');

-- At most one active SUBMITTED or VIEWED quotation per invited vendor recipient
CREATE UNIQUE INDEX "VendorQuotation_recipient_active_key"
  ON "VendorQuotation" ("recipientId")
  WHERE ("status" IN ('SUBMITTED', 'VIEWED'));

-- Positive quantity & attachment size checks
ALTER TABLE "VendorRfqItem"
  ADD CONSTRAINT "VendorRfqItem_qty_chk"
  CHECK ("quantity" >= 1);

ALTER TABLE "VendorRfqAttachment"
  ADD CONSTRAINT "VendorRfqAttachment_size_chk"
  CHECK ("sizeBytes" > 0 AND "sizeBytes" <= 10485760);

-- Quotation & quotation-item integrity checks
ALTER TABLE "VendorQuotation"
  ADD CONSTRAINT "VendorQuotation_totals_chk"
  CHECK ("subtotalMinor" >= 0 AND "taxMinor" >= 0 AND "totalMinor" >= 0 AND "totalMinor" = "subtotalMinor" + "taxMinor" AND "version" >= 1);

ALTER TABLE "VendorQuotationItem"
  ADD CONSTRAINT "VendorQuotationItem_bounds_chk"
  CHECK ("quantity" >= 1 AND "unitPriceMinor" >= 0 AND "lineTotalMinor" >= 0 AND ("offeringId" IS NOT NULL OR "isCustomItem" = true));

-- Custom or catalogue-linked order item invariant
ALTER TABLE "VendorOrderItem"
  ADD CONSTRAINT "VendorOrderItem_custom_or_offering_chk"
  CHECK ("offeringId" IS NOT NULL OR "isCustomItem" = true);
