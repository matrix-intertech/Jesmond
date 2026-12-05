-- CreateEnum
CREATE TYPE "VendorOfferingType" AS ENUM ('PRODUCT', 'SERVICE', 'ADDITIONAL_ITEM');

-- CreateEnum
CREATE TYPE "VendorOfferingStatus" AS ENUM ('DRAFT', 'PUBLISHED', 'ARCHIVED');

-- CreateEnum
CREATE TYPE "VendorOfferingMediaType" AS ENUM ('IMAGE', 'ATTACHMENT');

-- CreateEnum
CREATE TYPE "VendorPricingModel" AS ENUM ('FIXED', 'PER_UNIT', 'HOURLY', 'QUOTE_REQUIRED');

-- CreateEnum
CREATE TYPE "VendorInventoryMode" AS ENUM ('BASIC_AVAILABILITY', 'FULL_INVENTORY');

-- CreateEnum
CREATE TYPE "VendorPriceChangeType" AS ENUM ('BASE_PRICE', 'TIER_UPDATE', 'NEGOTIATED_PRICE', 'PRICING_MODEL');

-- CreateEnum
CREATE TYPE "VendorStockMovementType" AS ENUM ('IN', 'OUT', 'ADJUSTMENT');

-- AlterTable
ALTER TABLE "VendorLocation" ADD COLUMN     "timezone" TEXT;

-- CreateTable
CREATE TABLE "VendorOffering" (
    "id" TEXT NOT NULL,
    "vendorAccountId" TEXT NOT NULL,
    "profileId" TEXT NOT NULL,
    "categoryId" TEXT,
    "type" "VendorOfferingType" NOT NULL,
    "name" TEXT NOT NULL,
    "sku" TEXT,
    "description" TEXT,
    "unitOfMeasure" TEXT NOT NULL DEFAULT 'UNIT',
    "pricingModel" "VendorPricingModel" NOT NULL,
    "basePriceMinor" INTEGER,
    "currency" VARCHAR(3) NOT NULL DEFAULT 'AUD',
    "minOrderQty" INTEGER NOT NULL DEFAULT 1,
    "minOrderValueMinor" INTEGER,
    "inventoryMode" "VendorInventoryMode" NOT NULL DEFAULT 'BASIC_AVAILABILITY',
    "status" "VendorOfferingStatus" NOT NULL DEFAULT 'DRAFT',
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "VendorOffering_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "VendorOfferingMedia" (
    "id" TEXT NOT NULL,
    "offeringId" TEXT NOT NULL,
    "url" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "type" "VendorOfferingMediaType" NOT NULL DEFAULT 'IMAGE',
    "displayOrder" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "VendorOfferingMedia_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "VendorPriceTier" (
    "id" TEXT NOT NULL,
    "offeringId" TEXT NOT NULL,
    "minQty" INTEGER NOT NULL,
    "maxQty" INTEGER,
    "unitPriceMinor" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "VendorPriceTier_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "VendorBusinessPrice" (
    "id" TEXT NOT NULL,
    "offeringId" TEXT NOT NULL,
    "buyerOrganizationId" TEXT NOT NULL,
    "unitPriceMinor" INTEGER NOT NULL,
    "effectiveFrom" TIMESTAMPTZ(3) NOT NULL,
    "effectiveTo" TIMESTAMPTZ(3),
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "VendorBusinessPrice_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "VendorPriceHistory" (
    "id" TEXT NOT NULL,
    "offeringId" TEXT NOT NULL,
    "changeType" "VendorPriceChangeType" NOT NULL,
    "pricingModel" "VendorPricingModel" NOT NULL,
    "basePriceMinor" INTEGER,
    "currency" VARCHAR(3) NOT NULL,
    "snapshotJson" JSONB,
    "changedByUserId" TEXT NOT NULL,
    "reason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "VendorPriceHistory_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "VendorAvailability" (
    "id" TEXT NOT NULL,
    "offeringId" TEXT NOT NULL,
    "locationId" TEXT,
    "dayOfWeek" INTEGER NOT NULL,
    "startTime" TEXT NOT NULL,
    "endTime" TEXT NOT NULL,
    "maxCapacity" INTEGER,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "VendorAvailability_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "VendorInventory" (
    "id" TEXT NOT NULL,
    "offeringId" TEXT NOT NULL,
    "locationId" TEXT,
    "onHandQty" INTEGER NOT NULL DEFAULT 0,
    "reservedQty" INTEGER NOT NULL DEFAULT 0,
    "lowStockThreshold" INTEGER,
    "unitOfMeasure" TEXT NOT NULL DEFAULT 'UNIT',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "VendorInventory_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "VendorStockMovement" (
    "id" TEXT NOT NULL,
    "inventoryId" TEXT NOT NULL,
    "type" "VendorStockMovementType" NOT NULL,
    "qtyDelta" INTEGER NOT NULL,
    "balanceAfter" INTEGER NOT NULL,
    "referenceType" TEXT,
    "referenceId" TEXT,
    "reason" TEXT,
    "actorUserId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "VendorStockMovement_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "VendorOffering_vendorAccountId_isActive_status_idx" ON "VendorOffering"("vendorAccountId", "isActive", "status");

-- CreateIndex
CREATE INDEX "VendorOffering_profileId_isActive_status_idx" ON "VendorOffering"("profileId", "isActive", "status");

-- CreateIndex
CREATE INDEX "VendorOffering_categoryId_idx" ON "VendorOffering"("categoryId");

-- CreateIndex
CREATE INDEX "VendorOfferingMedia_offeringId_displayOrder_idx" ON "VendorOfferingMedia"("offeringId", "displayOrder");

-- CreateIndex
CREATE UNIQUE INDEX "VendorPriceTier_offeringId_minQty_key" ON "VendorPriceTier"("offeringId", "minQty");

-- CreateIndex
CREATE INDEX "VendorBusinessPrice_buyerOrganizationId_isActive_idx" ON "VendorBusinessPrice"("buyerOrganizationId", "isActive");

-- CreateIndex
CREATE UNIQUE INDEX "VendorBusinessPrice_offeringId_buyerOrganizationId_effectiv_key" ON "VendorBusinessPrice"("offeringId", "buyerOrganizationId", "effectiveFrom");

-- CreateIndex
CREATE INDEX "VendorPriceHistory_offeringId_createdAt_idx" ON "VendorPriceHistory"("offeringId", "createdAt" DESC);

-- CreateIndex
CREATE INDEX "VendorPriceHistory_changedByUserId_idx" ON "VendorPriceHistory"("changedByUserId");

-- CreateIndex
CREATE INDEX "VendorAvailability_locationId_isActive_idx" ON "VendorAvailability"("locationId", "isActive");

-- CreateIndex
CREATE UNIQUE INDEX "VendorAvailability_offeringId_locationId_dayOfWeek_startTim_key" ON "VendorAvailability"("offeringId", "locationId", "dayOfWeek", "startTime");

-- CreateIndex
CREATE INDEX "VendorInventory_locationId_idx" ON "VendorInventory"("locationId");

-- CreateIndex
CREATE UNIQUE INDEX "VendorInventory_offeringId_locationId_key" ON "VendorInventory"("offeringId", "locationId");

-- CreateIndex
CREATE INDEX "VendorStockMovement_inventoryId_createdAt_idx" ON "VendorStockMovement"("inventoryId", "createdAt" DESC);

-- CreateIndex
CREATE INDEX "VendorStockMovement_actorUserId_idx" ON "VendorStockMovement"("actorUserId");

-- CreateIndex
CREATE UNIQUE INDEX "VendorBusinessProfile_id_vendorAccountId_key" ON "VendorBusinessProfile"("id", "vendorAccountId");

-- AddForeignKey
ALTER TABLE "VendorOffering" ADD CONSTRAINT "VendorOffering_vendorAccountId_fkey" FOREIGN KEY ("vendorAccountId") REFERENCES "VendorAccount"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VendorOffering" ADD CONSTRAINT "VendorOffering_profileId_vendorAccountId_fkey" FOREIGN KEY ("profileId", "vendorAccountId") REFERENCES "VendorBusinessProfile"("id", "vendorAccountId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VendorOffering" ADD CONSTRAINT "VendorOffering_categoryId_fkey" FOREIGN KEY ("categoryId") REFERENCES "VendorCategory"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VendorOfferingMedia" ADD CONSTRAINT "VendorOfferingMedia_offeringId_fkey" FOREIGN KEY ("offeringId") REFERENCES "VendorOffering"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VendorPriceTier" ADD CONSTRAINT "VendorPriceTier_offeringId_fkey" FOREIGN KEY ("offeringId") REFERENCES "VendorOffering"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VendorBusinessPrice" ADD CONSTRAINT "VendorBusinessPrice_offeringId_fkey" FOREIGN KEY ("offeringId") REFERENCES "VendorOffering"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VendorBusinessPrice" ADD CONSTRAINT "VendorBusinessPrice_buyerOrganizationId_fkey" FOREIGN KEY ("buyerOrganizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VendorPriceHistory" ADD CONSTRAINT "VendorPriceHistory_offeringId_fkey" FOREIGN KEY ("offeringId") REFERENCES "VendorOffering"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VendorPriceHistory" ADD CONSTRAINT "VendorPriceHistory_changedByUserId_fkey" FOREIGN KEY ("changedByUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VendorAvailability" ADD CONSTRAINT "VendorAvailability_offeringId_fkey" FOREIGN KEY ("offeringId") REFERENCES "VendorOffering"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VendorAvailability" ADD CONSTRAINT "VendorAvailability_locationId_fkey" FOREIGN KEY ("locationId") REFERENCES "VendorLocation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VendorInventory" ADD CONSTRAINT "VendorInventory_offeringId_fkey" FOREIGN KEY ("offeringId") REFERENCES "VendorOffering"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VendorInventory" ADD CONSTRAINT "VendorInventory_locationId_fkey" FOREIGN KEY ("locationId") REFERENCES "VendorLocation"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VendorStockMovement" ADD CONSTRAINT "VendorStockMovement_inventoryId_fkey" FOREIGN KEY ("inventoryId") REFERENCES "VendorInventory"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VendorStockMovement" ADD CONSTRAINT "VendorStockMovement_actorUserId_fkey" FOREIGN KEY ("actorUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ============================================================================
-- Custom PostgreSQL Constraints, Partial Unique Indexes & Exclusion Rules
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS btree_gist;

-- 1. Partial unique indexes for nullable locationId & case-insensitive active SKU
CREATE UNIQUE INDEX "VendorAvailability_global_slot_key"
  ON "VendorAvailability" ("offeringId", "dayOfWeek", "startTime")
  WHERE "locationId" IS NULL;

CREATE UNIQUE INDEX "VendorInventory_offeringId_global_key"
  ON "VendorInventory" ("offeringId")
  WHERE "locationId" IS NULL;

CREATE UNIQUE INDEX "VendorOffering_profile_sku_active_key"
  ON "VendorOffering" ("profileId", lower("sku"))
  WHERE "sku" IS NOT NULL AND "deletedAt" IS NULL;

-- 2. Offering bounds and lifecycle consistency CHECK constraints
ALTER TABLE "VendorOffering"
  ADD CONSTRAINT "VendorOffering_bounds_chk"
  CHECK (
    "minOrderQty" >= 1
    AND ("minOrderValueMinor" IS NULL OR "minOrderValueMinor" >= 0)
    AND ("basePriceMinor" IS NULL OR "basePriceMinor" >= 0)
    AND (("deletedAt" IS NULL) OR ("isActive" = false))
    AND (("status" <> 'ARCHIVED') OR ("isActive" = false))
  );

-- 3. Bulk pricing CHECK & non-overlapping int8range exclusion constraint
ALTER TABLE "VendorPriceTier"
  ADD CONSTRAINT "VendorPriceTier_range_chk"
  CHECK (
    "minQty" >= 1
    AND "unitPriceMinor" >= 0
    AND ("maxQty" IS NULL OR "maxQty" >= "minQty")
  );

ALTER TABLE "VendorPriceTier"
  ADD CONSTRAINT "VendorPriceTier_no_overlap_excl"
  EXCLUDE USING gist (
    "offeringId" WITH =,
    int8range(
      "minQty"::bigint,
      CASE
        WHEN "maxQty" IS NULL THEN NULL
        ELSE "maxQty"::bigint + 1
      END,
      '[)'
    ) WITH &&
  );

-- 4. Negotiated pricing CHECK & non-overlapping tstzrange exclusion constraint
ALTER TABLE "VendorBusinessPrice"
  ADD CONSTRAINT "VendorBusinessPrice_valid_interval_chk"
  CHECK (
    "unitPriceMinor" >= 0
    AND ("effectiveTo" IS NULL OR "effectiveTo" > "effectiveFrom")
  );

ALTER TABLE "VendorBusinessPrice"
  ADD CONSTRAINT "VendorBusinessPrice_no_overlap_excl"
  EXCLUDE USING gist (
    "offeringId" WITH =,
    "buyerOrganizationId" WITH =,
    tstzrange("effectiveFrom", "effectiveTo", '[)') WITH &&
  )
  WHERE ("isActive" = true);

-- 5. Availability format, same-day, capacity & non-overlapping active slot constraints
ALTER TABLE "VendorAvailability"
  ADD CONSTRAINT "VendorAvailability_slot_chk"
  CHECK (
    "dayOfWeek" BETWEEN 0 AND 6
    AND "startTime" ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
    AND "endTime" ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
    AND "startTime" < "endTime"
    AND ("maxCapacity" IS NULL OR "maxCapacity" > 0)
  );

ALTER TABLE "VendorAvailability"
  ADD CONSTRAINT "VendorAvailability_no_overlap_excl"
  EXCLUDE USING gist (
    "offeringId" WITH =,
    COALESCE("locationId", '') WITH =,
    "dayOfWeek" WITH =,
    int4range(
      (split_part("startTime", ':', 1)::int * 60 + split_part("startTime", ':', 2)::int),
      (split_part("endTime", ':', 1)::int * 60 + split_part("endTime", ':', 2)::int),
      '[)'
    ) WITH &&
  )
  WHERE ("isActive" = true);

-- 6. Inventory quantity & Phase 2 reservedQty = 0 constraints
ALTER TABLE "VendorInventory"
  ADD CONSTRAINT "VendorInventory_qty_bounds_chk"
  CHECK ("onHandQty" >= 0 AND "reservedQty" >= 0 AND "reservedQty" <= "onHandQty");

ALTER TABLE "VendorInventory"
  ADD CONSTRAINT "VendorInventory_phase2_reserved_zero_chk"
  CHECK ("reservedQty" = 0);

-- 7. Stock movement direction & balance constraints
ALTER TABLE "VendorStockMovement"
  ADD CONSTRAINT "VendorStockMovement_direction_balance_chk"
  CHECK (
    "qtyDelta" <> 0
    AND "balanceAfter" >= 0
    AND (
      ("type" = 'IN' AND "qtyDelta" > 0)
      OR ("type" = 'OUT' AND "qtyDelta" < 0)
      OR ("type" = 'ADJUSTMENT' AND "qtyDelta" <> 0)
    )
  );

