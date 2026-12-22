-- Additive, nullable location platform relations (NOT auto-populated for existing rows)

-- AlterTable: User
ALTER TABLE "User"
  ADD COLUMN IF NOT EXISTS "preferredSuburbId" TEXT,
  ADD COLUMN IF NOT EXISTS "preferredLocationSource" TEXT;

-- AlterTable: RetailBranch
ALTER TABLE "RetailBranch"
  ADD COLUMN IF NOT EXISTS "suburbId" TEXT;

-- CreateIndex
CREATE INDEX IF NOT EXISTS "User_preferredSuburbId_idx" ON "User"("preferredSuburbId");
CREATE INDEX IF NOT EXISTS "RetailBranch_suburbId_idx" ON "RetailBranch"("suburbId");

-- AddForeignKey
ALTER TABLE "User"
  ADD CONSTRAINT "User_preferredSuburbId_fkey"
  FOREIGN KEY ("preferredSuburbId") REFERENCES "Suburb"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "RetailBranch"
  ADD CONSTRAINT "RetailBranch_suburbId_fkey"
  FOREIGN KEY ("suburbId") REFERENCES "Suburb"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;
