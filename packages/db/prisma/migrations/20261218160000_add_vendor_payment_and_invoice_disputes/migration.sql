-- CreateEnum
CREATE TYPE "VendorDisputeWorkflowStatus" AS ENUM ('OPEN', 'UNDER_REVIEW', 'RESPONDED', 'RESOLVED', 'CLOSED');

-- CreateEnum
CREATE TYPE "VendorPaymentDisputeCategory" AS ENUM ('INCORRECT_PAYMENT_AMOUNT', 'TRANSACTION_REFERENCE_MISMATCH', 'PAYMENT_NOT_RECEIVED', 'DUPLICATE_PAYMENT', 'INCORRECT_PAYMENT_METHOD', 'OTHER');

-- CreateEnum
CREATE TYPE "VendorInvoiceDisputeCategory" AS ENUM ('INCORRECT_INVOICE_AMOUNT', 'INCORRECT_QUANTITY', 'MISSING_ITEMS', 'INCORRECT_PRODUCT_OR_SERVICE', 'DUPLICATE_INVOICE', 'INCORRECT_TAX_OR_CHARGES', 'SUPPORTING_DOCUMENTS_MISSING', 'OTHER');

-- CreateTable
CREATE TABLE "VendorPaymentDispute" (
    "id" TEXT NOT NULL,
    "paymentId" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "buyerOrganizationId" TEXT NOT NULL,
    "vendorAccountId" TEXT NOT NULL,
    "raisedByUserId" TEXT NOT NULL,
    "raisedByOrganizationId" TEXT NOT NULL,
    "assignedToUserId" TEXT,
    "category" "VendorPaymentDisputeCategory" NOT NULL DEFAULT 'OTHER',
    "reason" TEXT NOT NULL,
    "description" TEXT,
    "disputedAmountMinor" INTEGER,
    "evidenceFileName" TEXT,
    "evidenceKey" TEXT,
    "evidenceMimeType" TEXT,
    "evidenceSizeBytes" INTEGER,
    "status" "VendorDisputeWorkflowStatus" NOT NULL DEFAULT 'OPEN',
    "buyerResponse" TEXT,
    "respondedByUserId" TEXT,
    "respondedAt" TIMESTAMP(3),
    "resolutionReason" TEXT,
    "resolvedByUserId" TEXT,
    "resolvedAt" TIMESTAMP(3),
    "closedReason" TEXT,
    "closedByUserId" TEXT,
    "closedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "VendorPaymentDispute_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "VendorPaymentDisputeHistory" (
    "id" TEXT NOT NULL,
    "disputeId" TEXT NOT NULL,
    "previousStatus" "VendorDisputeWorkflowStatus",
    "newStatus" "VendorDisputeWorkflowStatus" NOT NULL,
    "note" TEXT,
    "actorUserId" TEXT NOT NULL,
    "actorOrganizationId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "VendorPaymentDisputeHistory_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "VendorInvoiceDispute" (
    "id" TEXT NOT NULL,
    "invoiceId" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "buyerOrganizationId" TEXT NOT NULL,
    "vendorAccountId" TEXT NOT NULL,
    "raisedByUserId" TEXT NOT NULL,
    "raisedByOrganizationId" TEXT NOT NULL,
    "assignedToUserId" TEXT,
    "category" "VendorInvoiceDisputeCategory" NOT NULL DEFAULT 'OTHER',
    "reason" TEXT NOT NULL,
    "description" TEXT,
    "disputedAmountMinor" INTEGER,
    "evidenceFileName" TEXT,
    "evidenceKey" TEXT,
    "evidenceMimeType" TEXT,
    "evidenceSizeBytes" INTEGER,
    "status" "VendorDisputeWorkflowStatus" NOT NULL DEFAULT 'OPEN',
    "vendorResponse" TEXT,
    "respondedByUserId" TEXT,
    "respondedAt" TIMESTAMP(3),
    "resolutionReason" TEXT,
    "resolvedByUserId" TEXT,
    "resolvedAt" TIMESTAMP(3),
    "closedReason" TEXT,
    "closedByUserId" TEXT,
    "closedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "VendorInvoiceDispute_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "VendorInvoiceDisputeHistory" (
    "id" TEXT NOT NULL,
    "disputeId" TEXT NOT NULL,
    "previousStatus" "VendorDisputeWorkflowStatus",
    "newStatus" "VendorDisputeWorkflowStatus" NOT NULL,
    "note" TEXT,
    "actorUserId" TEXT NOT NULL,
    "actorOrganizationId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "VendorInvoiceDisputeHistory_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "VendorPaymentDispute_paymentId_status_idx" ON "VendorPaymentDispute"("paymentId", "status");

-- CreateIndex
CREATE INDEX "VendorPaymentDispute_orderId_status_idx" ON "VendorPaymentDispute"("orderId", "status");

-- CreateIndex
CREATE INDEX "VendorPaymentDispute_vendorAccountId_status_createdAt_idx" ON "VendorPaymentDispute"("vendorAccountId", "status", "createdAt" DESC);

-- CreateIndex
CREATE INDEX "VendorPaymentDispute_buyerOrganizationId_status_createdAt_idx" ON "VendorPaymentDispute"("buyerOrganizationId", "status", "createdAt" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "VendorPaymentDispute_active_payment_uq" ON "VendorPaymentDispute"("paymentId") WHERE "status" IN ('OPEN', 'UNDER_REVIEW', 'RESPONDED');

-- CreateIndex
CREATE INDEX "VendorPaymentDisputeHistory_disputeId_createdAt_idx" ON "VendorPaymentDisputeHistory"("disputeId", "createdAt" DESC);

-- CreateIndex
CREATE INDEX "VendorPaymentDisputeHistory_actorUserId_idx" ON "VendorPaymentDisputeHistory"("actorUserId");

-- CreateIndex
CREATE INDEX "VendorInvoiceDispute_invoiceId_status_idx" ON "VendorInvoiceDispute"("invoiceId", "status");

-- CreateIndex
CREATE INDEX "VendorInvoiceDispute_orderId_status_idx" ON "VendorInvoiceDispute"("orderId", "status");

-- CreateIndex
CREATE INDEX "VendorInvoiceDispute_buyerOrganizationId_status_createdAt_idx" ON "VendorInvoiceDispute"("buyerOrganizationId", "status", "createdAt" DESC);

-- CreateIndex
CREATE INDEX "VendorInvoiceDispute_vendorAccountId_status_createdAt_idx" ON "VendorInvoiceDispute"("vendorAccountId", "status", "createdAt" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "VendorInvoiceDispute_active_invoice_uq" ON "VendorInvoiceDispute"("invoiceId") WHERE "status" IN ('OPEN', 'UNDER_REVIEW', 'RESPONDED');

-- CreateIndex
CREATE INDEX "VendorInvoiceDisputeHistory_disputeId_createdAt_idx" ON "VendorInvoiceDisputeHistory"("disputeId", "createdAt" DESC);

-- CreateIndex
CREATE INDEX "VendorInvoiceDisputeHistory_actorUserId_idx" ON "VendorInvoiceDisputeHistory"("actorUserId");

-- AddForeignKey
ALTER TABLE "VendorPaymentDispute" ADD CONSTRAINT "VendorPaymentDispute_paymentId_fkey" FOREIGN KEY ("paymentId") REFERENCES "VendorOrderPayment"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VendorPaymentDisputeHistory" ADD CONSTRAINT "VendorPaymentDisputeHistory_disputeId_fkey" FOREIGN KEY ("disputeId") REFERENCES "VendorPaymentDispute"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VendorInvoiceDispute" ADD CONSTRAINT "VendorInvoiceDispute_invoiceId_fkey" FOREIGN KEY ("invoiceId") REFERENCES "VendorInvoice"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VendorInvoiceDisputeHistory" ADD CONSTRAINT "VendorInvoiceDisputeHistory_disputeId_fkey" FOREIGN KEY ("disputeId") REFERENCES "VendorInvoiceDispute"("id") ON DELETE CASCADE ON UPDATE CASCADE;
