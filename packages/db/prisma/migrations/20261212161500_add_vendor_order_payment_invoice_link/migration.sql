-- AlterTable
ALTER TABLE "VendorOrderPayment" ADD COLUMN "invoiceId" TEXT;

-- CreateIndex
CREATE INDEX "VendorOrderPayment_invoiceId_idx" ON "VendorOrderPayment"("invoiceId");

-- AddForeignKey
ALTER TABLE "VendorOrderPayment" ADD CONSTRAINT "VendorOrderPayment_invoiceId_fkey" FOREIGN KEY ("invoiceId") REFERENCES "VendorInvoice"("id") ON DELETE SET NULL ON UPDATE CASCADE;
