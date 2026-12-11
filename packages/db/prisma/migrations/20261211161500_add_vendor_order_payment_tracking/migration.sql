-- CreateEnum
CREATE TYPE "VendorProcurementPaymentStatus" AS ENUM ('UNPAID', 'PARTIALLY_PAID', 'PAID', 'OVERDUE');

-- AlterTable
ALTER TABLE "VendorOrder"
ADD COLUMN "paymentStatus" "VendorProcurementPaymentStatus" NOT NULL DEFAULT 'UNPAID',
ADD COLUMN "isCreditOrder" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN "paymentUpdatedByUserId" TEXT,
ADD COLUMN "paymentUpdatedAt" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "VendorOrderPaymentAudit" (
    "id" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "previousPaymentStatus" "VendorProcurementPaymentStatus",
    "newPaymentStatus" "VendorProcurementPaymentStatus" NOT NULL,
    "previousIsCreditOrder" BOOLEAN,
    "newIsCreditOrder" BOOLEAN,
    "reason" TEXT,
    "actorUserId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "VendorOrderPaymentAudit_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "VendorOrderPaymentAudit_orderId_createdAt_idx" ON "VendorOrderPaymentAudit"("orderId", "createdAt" DESC);

-- CreateIndex
CREATE INDEX "VendorOrderPaymentAudit_actorUserId_idx" ON "VendorOrderPaymentAudit"("actorUserId");

-- AddForeignKey
ALTER TABLE "VendorOrder" ADD CONSTRAINT "VendorOrder_paymentUpdatedByUserId_fkey" FOREIGN KEY ("paymentUpdatedByUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VendorOrderPaymentAudit" ADD CONSTRAINT "VendorOrderPaymentAudit_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "VendorOrder"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VendorOrderPaymentAudit" ADD CONSTRAINT "VendorOrderPaymentAudit_actorUserId_fkey" FOREIGN KEY ("actorUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
