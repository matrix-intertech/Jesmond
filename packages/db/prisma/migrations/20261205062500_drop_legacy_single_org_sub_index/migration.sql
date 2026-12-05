-- Replace legacy single-per-org unique index with per-(organizationId, profileType) unique index
DROP INDEX IF EXISTS "OrgSub_one_current_per_org_idx";
DROP INDEX IF EXISTS "OrganizationSubscription_active_org_profile_key";
CREATE UNIQUE INDEX "OrganizationSubscription_active_org_profile_key"
  ON "OrganizationSubscription" ("organizationId", "profileType")
  WHERE "status" IN ('TRIALING', 'ACTIVE', 'PAST_DUE', 'GRACE_PERIOD', 'SUSPENDED');