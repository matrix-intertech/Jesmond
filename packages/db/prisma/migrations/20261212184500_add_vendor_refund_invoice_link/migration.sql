-- AlterTable
ALTER TABLE "VendorOrderRefundRecord" ADD COLUMN "invoiceId" TEXT;

-- CreateIndex
CREATE INDEX "VendorOrderRefundRecord_invoiceId_idx" ON "VendorOrderRefundRecord"("invoiceId");

-- AddForeignKey
ALTER TABLE "VendorOrderRefundRecord" ADD CONSTRAINT "VendorOrderRefundRecord_invoiceId_fkey" FOREIGN KEY ("invoiceId") REFERENCES "VendorInvoice"("id") ON DELETE SET NULL ON UPDATE CASCADE;
