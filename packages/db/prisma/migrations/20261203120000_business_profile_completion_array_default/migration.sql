-- Normalize any NULL list values to the empty-array value required by Prisma.
UPDATE "BusinessProfileCompletion"
SET "missingRequirementIds" = ARRAY[]::TEXT[]
WHERE "missingRequirementIds" IS NULL;

ALTER TABLE "BusinessProfileCompletion"
  ALTER COLUMN "missingRequirementIds" SET DEFAULT ARRAY[]::TEXT[],
  ALTER COLUMN "missingRequirementIds" SET NOT NULL;
