-- CreateEnum
CREATE TYPE "VendorPaymentSource" AS ENUM ('BUYER_SUBMITTED', 'VENDOR_DIRECT');

-- AlterTable
ALTER TABLE "VendorOrderPayment" ADD COLUMN "paymentSource" "VendorPaymentSource" NOT NULL DEFAULT 'BUYER_SUBMITTED';
