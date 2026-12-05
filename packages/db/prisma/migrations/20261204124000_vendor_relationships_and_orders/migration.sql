-- CreateEnum
CREATE TYPE "VendorRelationshipStatus" AS ENUM ('REQUESTED', 'ACTIVE', 'REJECTED');

-- CreateEnum
CREATE TYPE "VendorOrderStatus" AS ENUM ('PENDING_VENDOR_ACCEPTANCE', 'ACCEPTED', 'REJECTED', 'CANCELLED', 'IN_FULFILMENT', 'COMPLETED');

-- CreateEnum
CREATE TYPE "VendorStockReservationStatus" AS ENUM ('ACTIVE', 'RELEASED', 'CONSUMED');

-- CreateTable
CREATE TABLE "VendorRelationship" (
    "id" TEXT NOT NULL,
    "buyerOrganizationId" TEXT NOT NULL,
    "vendorAccountId" TEXT NOT NULL,
    "status" "VendorRelationshipStatus" NOT NULL DEFAULT 'REQUESTED',
    "allowedProfileIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "allowedLocationIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "notes" TEXT,
    "rejectionReason" TEXT,
    "requestedByUserId" TEXT NOT NULL,
    "reviewedByUserId" TEXT,
    "requestedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "approvedAt" TIMESTAMP(3),
    "rejectedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "VendorRelationship_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "VendorRelationshipStatusHistory" (
    "id" TEXT NOT NULL,
    "relationshipId" TEXT NOT NULL,
    "previousStatus" "VendorRelationshipStatus",
    "newStatus" "VendorRelationshipStatus" NOT NULL,
    "reason" TEXT,
    "actorUserId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "VendorRelationshipStatusHistory_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "VendorFirstOrderAllowance" (
    "id" TEXT NOT NULL,
    "buyerOrganizationId" TEXT NOT NULL,
    "vendorAccountId" TEXT NOT NULL,
    "consumedOrderId" TEXT,
    "consumedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "VendorFirstOrderAllowance_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "VendorOrder" (
    "id" TEXT NOT NULL,
    "orderNumber" TEXT NOT NULL,
    "buyerOrganizationId" TEXT NOT NULL,
    "vendorAccountId" TEXT NOT NULL,
    "profileId" TEXT NOT NULL,
    "locationId" TEXT,
    "relationshipId" TEXT,
    "usedFirstOrderAllowance" BOOLEAN NOT NULL DEFAULT false,
    "status" "VendorOrderStatus" NOT NULL DEFAULT 'PENDING_VENDOR_ACCEPTANCE',
    "currency" VARCHAR(3) NOT NULL DEFAULT 'AUD',
    "subtotalMinor" INTEGER NOT NULL,
    "totalMinor" INTEGER NOT NULL,
    "buyerNotes" TEXT,
    "vendorNotes" TEXT,
    "rejectionReason" TEXT,
    "cancellationReason" TEXT,
    "createdByUserId" TEXT NOT NULL,
    "acceptedByUserId" TEXT,
    "rejectedByUserId" TEXT,
    "cancelledByUserId" TEXT,
    "completedByUserId" TEXT,
    "acceptedAt" TIMESTAMP(3),
    "rejectedAt" TIMESTAMP(3),
    "cancelledAt" TIMESTAMP(3),
    "inFulfilmentAt" TIMESTAMP(3),
    "completedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "VendorOrder_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "VendorOrderItem" (
    "id" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "offeringId" TEXT NOT NULL,
    "inventoryId" TEXT,
    "offeringName" TEXT NOT NULL,
    "offeringType" "VendorOfferingType" NOT NULL,
    "sku" TEXT,
    "unitOfMeasure" TEXT NOT NULL,
    "pricingModel" "VendorPricingModel" NOT NULL,
    "quantity" INTEGER NOT NULL,
    "unitPriceMinor" INTEGER NOT NULL,
    "currency" VARCHAR(3) NOT NULL,
    "appliedPriceSource" TEXT NOT NULL,
    "negotiatedPriceId" TEXT,
    "lineTotalMinor" INTEGER NOT NULL,
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "VendorOrderItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "VendorOrderStatusHistory" (
    "id" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "previousStatus" "VendorOrderStatus",
    "newStatus" "VendorOrderStatus" NOT NULL,
    "reason" TEXT,
    "actorUserId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "VendorOrderStatusHistory_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "VendorStockReservation" (
    "id" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "orderItemId" TEXT NOT NULL,
    "inventoryId" TEXT NOT NULL,
    "quantity" INTEGER NOT NULL,
    "status" "VendorStockReservationStatus" NOT NULL DEFAULT 'ACTIVE',
    "reservedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "releasedAt" TIMESTAMP(3),
    "consumedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "VendorStockReservation_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "VendorRelationship_buyerOrganizationId_status_idx" ON "VendorRelationship"("buyerOrganizationId", "status");

-- CreateIndex
CREATE INDEX "VendorRelationship_vendorAccountId_status_idx" ON "VendorRelationship"("vendorAccountId", "status");

-- CreateIndex
CREATE INDEX "VendorRelationship_buyerOrganizationId_vendorAccountId_idx" ON "VendorRelationship"("buyerOrganizationId", "vendorAccountId");

-- CreateIndex
CREATE INDEX "VendorRelationshipStatusHistory_relationshipId_createdAt_idx" ON "VendorRelationshipStatusHistory"("relationshipId", "createdAt" DESC);

-- CreateIndex
CREATE INDEX "VendorRelationshipStatusHistory_actorUserId_idx" ON "VendorRelationshipStatusHistory"("actorUserId");

-- CreateIndex
CREATE UNIQUE INDEX "VendorFirstOrderAllowance_consumedOrderId_key" ON "VendorFirstOrderAllowance"("consumedOrderId");

-- CreateIndex
CREATE INDEX "VendorFirstOrderAllowance_vendorAccountId_idx" ON "VendorFirstOrderAllowance"("vendorAccountId");

-- CreateIndex
CREATE UNIQUE INDEX "VendorFirstOrderAllowance_buyerOrganizationId_vendorAccount_key" ON "VendorFirstOrderAllowance"("buyerOrganizationId", "vendorAccountId");

-- CreateIndex
CREATE UNIQUE INDEX "VendorOrder_orderNumber_key" ON "VendorOrder"("orderNumber");

-- CreateIndex
CREATE INDEX "VendorOrder_buyerOrganizationId_status_createdAt_idx" ON "VendorOrder"("buyerOrganizationId", "status", "createdAt" DESC);

-- CreateIndex
CREATE INDEX "VendorOrder_vendorAccountId_status_createdAt_idx" ON "VendorOrder"("vendorAccountId", "status", "createdAt" DESC);

-- CreateIndex
CREATE INDEX "VendorOrder_profileId_status_createdAt_idx" ON "VendorOrder"("profileId", "status", "createdAt" DESC);

-- CreateIndex
CREATE INDEX "VendorOrder_locationId_idx" ON "VendorOrder"("locationId");

-- CreateIndex
CREATE INDEX "VendorOrder_relationshipId_idx" ON "VendorOrder"("relationshipId");

-- CreateIndex
CREATE INDEX "VendorOrderItem_orderId_idx" ON "VendorOrderItem"("orderId");

-- CreateIndex
CREATE INDEX "VendorOrderItem_offeringId_idx" ON "VendorOrderItem"("offeringId");

-- CreateIndex
CREATE INDEX "VendorOrderItem_inventoryId_idx" ON "VendorOrderItem"("inventoryId");

-- CreateIndex
CREATE INDEX "VendorOrderStatusHistory_orderId_createdAt_idx" ON "VendorOrderStatusHistory"("orderId", "createdAt" DESC);

-- CreateIndex
CREATE INDEX "VendorOrderStatusHistory_actorUserId_idx" ON "VendorOrderStatusHistory"("actorUserId");

-- CreateIndex
CREATE UNIQUE INDEX "VendorStockReservation_orderItemId_key" ON "VendorStockReservation"("orderItemId");

-- CreateIndex
CREATE INDEX "VendorStockReservation_orderId_status_idx" ON "VendorStockReservation"("orderId", "status");

-- CreateIndex
CREATE INDEX "VendorStockReservation_inventoryId_status_idx" ON "VendorStockReservation"("inventoryId", "status");

-- AddForeignKey
ALTER TABLE "VendorRelationship" ADD CONSTRAINT "VendorRelationship_buyerOrganizationId_fkey" FOREIGN KEY ("buyerOrganizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VendorRelationship" ADD CONSTRAINT "VendorRelationship_vendorAccountId_fkey" FOREIGN KEY ("vendorAccountId") REFERENCES "VendorAccount"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VendorRelationship" ADD CONSTRAINT "VendorRelationship_requestedByUserId_fkey" FOREIGN KEY ("requestedByUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VendorRelationship" ADD CONSTRAINT "VendorRelationship_reviewedByUserId_fkey" FOREIGN KEY ("reviewedByUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VendorRelationshipStatusHistory" ADD CONSTRAINT "VendorRelationshipStatusHistory_relationshipId_fkey" FOREIGN KEY ("relationshipId") REFERENCES "VendorRelationship"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VendorRelationshipStatusHistory" ADD CONSTRAINT "VendorRelationshipStatusHistory_actorUserId_fkey" FOREIGN KEY ("actorUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VendorFirstOrderAllowance" ADD CONSTRAINT "VendorFirstOrderAllowance_buyerOrganizationId_fkey" FOREIGN KEY ("buyerOrganizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VendorFirstOrderAllowance" ADD CONSTRAINT "VendorFirstOrderAllowance_vendorAccountId_fkey" FOREIGN KEY ("vendorAccountId") REFERENCES "VendorAccount"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VendorFirstOrderAllowance" ADD CONSTRAINT "VendorFirstOrderAllowance_consumedOrderId_fkey" FOREIGN KEY ("consumedOrderId") REFERENCES "VendorOrder"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VendorOrder" ADD CONSTRAINT "VendorOrder_buyerOrganizationId_fkey" FOREIGN KEY ("buyerOrganizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VendorOrder" ADD CONSTRAINT "VendorOrder_vendorAccountId_fkey" FOREIGN KEY ("vendorAccountId") REFERENCES "VendorAccount"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VendorOrder" ADD CONSTRAINT "VendorOrder_profileId_vendorAccountId_fkey" FOREIGN KEY ("profileId", "vendorAccountId") REFERENCES "VendorBusinessProfile"("id", "vendorAccountId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VendorOrder" ADD CONSTRAINT "VendorOrder_locationId_fkey" FOREIGN KEY ("locationId") REFERENCES "VendorLocation"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VendorOrder" ADD CONSTRAINT "VendorOrder_relationshipId_fkey" FOREIGN KEY ("relationshipId") REFERENCES "VendorRelationship"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VendorOrder" ADD CONSTRAINT "VendorOrder_createdByUserId_fkey" FOREIGN KEY ("createdByUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VendorOrder" ADD CONSTRAINT "VendorOrder_acceptedByUserId_fkey" FOREIGN KEY ("acceptedByUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VendorOrder" ADD CONSTRAINT "VendorOrder_rejectedByUserId_fkey" FOREIGN KEY ("rejectedByUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VendorOrder" ADD CONSTRAINT "VendorOrder_cancelledByUserId_fkey" FOREIGN KEY ("cancelledByUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VendorOrder" ADD CONSTRAINT "VendorOrder_completedByUserId_fkey" FOREIGN KEY ("completedByUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VendorOrderItem" ADD CONSTRAINT "VendorOrderItem_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "VendorOrder"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VendorOrderItem" ADD CONSTRAINT "VendorOrderItem_offeringId_fkey" FOREIGN KEY ("offeringId") REFERENCES "VendorOffering"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VendorOrderItem" ADD CONSTRAINT "VendorOrderItem_inventoryId_fkey" FOREIGN KEY ("inventoryId") REFERENCES "VendorInventory"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VendorOrderStatusHistory" ADD CONSTRAINT "VendorOrderStatusHistory_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "VendorOrder"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VendorOrderStatusHistory" ADD CONSTRAINT "VendorOrderStatusHistory_actorUserId_fkey" FOREIGN KEY ("actorUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VendorStockReservation" ADD CONSTRAINT "VendorStockReservation_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "VendorOrder"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VendorStockReservation" ADD CONSTRAINT "VendorStockReservation_orderItemId_fkey" FOREIGN KEY ("orderItemId") REFERENCES "VendorOrderItem"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VendorStockReservation" ADD CONSTRAINT "VendorStockReservation_inventoryId_fkey" FOREIGN KEY ("inventoryId") REFERENCES "VendorInventory"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- ============================================================================
-- Phase 3 Custom Constraints & Partial Unique Indexes
-- ============================================================================

-- Remove Phase 2 temporary reservedQty = 0 constraint now that VendorStockReservation exists
ALTER TABLE "VendorInventory" DROP CONSTRAINT IF EXISTS "VendorInventory_phase2_reserved_zero_chk";

-- Prevent duplicate ACTIVE or REQUESTED relationships for the same (buyerOrganizationId, vendorAccountId)
CREATE UNIQUE INDEX "VendorRelationship_buyer_vendor_active_key"
  ON "VendorRelationship" ("buyerOrganizationId", "vendorAccountId")
  WHERE ("status" = 'ACTIVE');

CREATE UNIQUE INDEX "VendorRelationship_buyer_vendor_requested_key"
  ON "VendorRelationship" ("buyerOrganizationId", "vendorAccountId")
  WHERE ("status" = 'REQUESTED');

-- Order and reservation integrity checks
ALTER TABLE "VendorOrder"
  ADD CONSTRAINT "VendorOrder_totals_chk"
  CHECK ("subtotalMinor" >= 0 AND "totalMinor" >= 0);

ALTER TABLE "VendorOrderItem"
  ADD CONSTRAINT "VendorOrderItem_bounds_chk"
  CHECK ("quantity" >= 1 AND "unitPriceMinor" >= 0 AND "lineTotalMinor" >= 0);

ALTER TABLE "VendorStockReservation"
  ADD CONSTRAINT "VendorStockReservation_qty_chk"
  CHECK ("quantity" > 0);
