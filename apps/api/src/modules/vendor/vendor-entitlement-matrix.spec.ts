import { ForbiddenException } from '@nestjs/common';
import {
  BusinessCategory,
  SubscriptionBillingInterval,
  SubscriptionProfileType,
  SubscriptionStatus,
  VendorAccountStatus,
  VendorRelationshipStatus,
  VendorRfqRecipientStatus,
  VendorRfqStatus,
} from '@prisma/client';
import { FeatureFlagService } from '../admin/feature-flag.service';
import { SubscriptionStatusService } from '../subscriptions/services/subscription-status.service';
import { VendorEntitlementService } from './services/vendor-entitlement.service';
import { VendorRelationshipsService } from './services/vendor-relationships.service';
import { VendorRfqService } from './services/vendor-rfq.service';

describe('Phase 6 Entitlement Enforcement Matrix', () => {
  const buyerUser: any = {
    id: 'buyer-user-1',
    role: 'ORG_STAFF',
    organizationId: 'org-buyer-1',
    orgRole: 'ADMIN',
    permissions: ['*'],
  };

  const vendorUser: any = {
    id: 'vendor-user-1',
    role: 'ORG_STAFF',
    organizationId: 'org-vendor-1',
    orgRole: 'ADMIN',
    permissions: ['*'],
  };

  const mockAccessService: any = {
    assertOrgAdminOrVendorAdmin: jest.fn(),
    assertStaffHasProfileAccess: jest.fn().mockResolvedValue(undefined),
  };

  const mockNotifications: any = {
    notifyOrganizationAdmins: jest.fn().mockResolvedValue(undefined),
  };

  const mockStorage: any = {};

  function buildEntitlementService(params: {
    flagEnabled: boolean | null;
    vendorSub?: any;
  }) {
    const prisma: any = {
      featureFlag: {
        findUnique: jest.fn().mockResolvedValue(
          params.flagEnabled === null ? null : { enabled: params.flagEnabled },
        ),
      },
      organizationSubscription: {
        findFirst: jest.fn().mockImplementation(async ({ where }: any) => {
          if (where.profileType !== SubscriptionProfileType.VENDOR) {
            return null;
          }
          return params.vendorSub ?? null;
        }),
      },
    };
    const featureFlagService = new FeatureFlagService(prisma);
    return new VendorEntitlementService(
      prisma,
      featureFlagService,
      {} as any,
      new SubscriptionStatusService(),
    );
  }

  function buildRelationshipsService(
    entitlementService: VendorEntitlementService,
    vendorStatus: VendorAccountStatus = VendorAccountStatus.APPROVED,
  ) {
    const tx: any = {
      $queryRaw: jest.fn(),
      vendorBusinessProfile: {
        findMany: jest.fn().mockResolvedValue([]),
      },
      vendorLocation: {
        findMany: jest.fn().mockResolvedValue([]),
      },
      vendorRelationship: {
        findFirst: jest.fn().mockResolvedValue(null),
        findUnique: jest.fn().mockResolvedValue({
          id: 'rel-1',
          buyerOrganizationId: 'org-buyer-1',
          vendorAccountId: 'va-1',
          status: VendorRelationshipStatus.REQUESTED,
        }),
        create: jest.fn().mockResolvedValue({
          id: 'rel-new-1',
          status: VendorRelationshipStatus.REQUESTED,
        }),
        update: jest.fn().mockResolvedValue({
          id: 'rel-1',
          status: VendorRelationshipStatus.ACTIVE,
        }),
      },
      vendorRelationshipStatusHistory: { create: jest.fn() },
      auditLog: { create: jest.fn() },
    };

    const prisma: any = {
      organization: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'org-buyer-1',
          name: 'Buyer Org',
          businessCategory: BusinessCategory.RETAIL,
          deletedAt: null,
        }),
      },
      vendorAccount: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'va-1',
          organizationId: 'org-vendor-1',
          status: vendorStatus,
          organization: {
            id: 'org-vendor-1',
            name: 'Vendor Org',
            businessCategory: BusinessCategory.RETAIL,
            deletedAt: null,
          },
        }),
      },
      $transaction: jest.fn(async (cb: any) => cb(tx)),
    };

    return new VendorRelationshipsService(
      prisma,
      mockAccessService,
      mockNotifications,
      entitlementService,
    );
  }

  function buildRfqService(
    entitlementService: VendorEntitlementService,
    vendorStatus: VendorAccountStatus = VendorAccountStatus.APPROVED,
  ) {
    const tx: any = {
      vendorAccount: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'va-1',
          organizationId: 'org-vendor-1',
          status: vendorStatus,
          organization: {
            id: 'org-vendor-1',
            businessCategory: BusinessCategory.RETAIL,
            deletedAt: null,
          },
        }),
      },
      vendorBusinessProfile: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'prof-1',
          vendorAccountId: 'va-1',
          isActive: true,
        }),
      },
      vendorRfq: {
        create: jest.fn().mockResolvedValue({ id: 'rfq-1', recipients: [] }),
        findUnique: jest.fn().mockResolvedValue({ id: 'rfq-1', rfqNumber: 'RFQ-1', buyerOrganizationId: 'org-buyer-1', status: VendorRfqStatus.OPEN, expiresAt: new Date(Date.now() + 86400000) }),
        update: jest.fn(),
      },
      vendorRfqRecipient: {
        findUnique: jest.fn().mockResolvedValue({ id: 'rec-1', status: VendorRfqRecipientStatus.INVITED }),
        create: jest.fn().mockResolvedValue({
          id: 'rec-1',
          rfqId: 'rfq-1',
          vendorAccountId: 'va-1',
          profileId: 'prof-1',
          status: VendorRfqRecipientStatus.INVITED,
        }),
        update: jest.fn().mockResolvedValue({
          id: 'rec-1',
          status: VendorRfqRecipientStatus.ACCEPTED_TO_QUOTE,
        }),
      },
      vendorRelationshipStatusHistory: { create: jest.fn() },
      auditLog: { create: jest.fn() },
    };

    const prisma: any = {
      organization: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'org-buyer-1',
          businessCategory: BusinessCategory.RETAIL,
          deletedAt: null,
        }),
      },
      vendorRfq: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'rfq-1',
          buyerOrganizationId: 'org-buyer-1',
          status: VendorRfqStatus.OPEN,
          expiresAt: new Date(Date.now() + 86400000),
        }),
      },
      vendorRfqRecipient: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'rec-1',
          rfqId: 'rfq-1',
          vendorAccountId: 'va-1',
          profileId: 'prof-1',
          locationId: null,
          status: VendorRfqRecipientStatus.INVITED,
          rfq: {
            id: 'rfq-1',
            status: VendorRfqStatus.OPEN,
            expiresAt: new Date(Date.now() + 86400000),
          },
        }),
        update: jest.fn().mockResolvedValue({
          id: 'rec-1',
          status: VendorRfqRecipientStatus.ACCEPTED_TO_QUOTE,
        }),
      },
      $transaction: jest.fn(async (cb: any) => cb(tx)),
    };

    return new VendorRfqService(
      prisma,
      mockStorage,
      mockAccessService,
      mockNotifications,
      entitlementService,
    );
  }

  const activeVendorSub = {
    id: 'sub-vendor-1',
    profileType: SubscriptionProfileType.VENDOR,
    status: SubscriptionStatus.ACTIVE,
    billingInterval: SubscriptionBillingInterval.MONTHLY,
    cancelAtPeriodEnd: false,
    currentPeriodEnd: new Date(Date.now() + 86400000),
    graceEndsAt: null,
    canceledAt: null,
    plan: { isFree: false },
  };

  it('1. Unsubscribed vendor receives new relationship request (Switch ON) -> Block', async () => {
    const ent = buildEntitlementService({ flagEnabled: true, vendorSub: null });
    const rels = buildRelationshipsService(ent);
    await expect(
      rels.requestRelationship(buyerUser, { vendorAccountId: 'va-1' }),
    ).rejects.toThrow(ForbiddenException);
  });

  it('2. Subscribed vendor receives new relationship request (Switch ON) -> Allow', async () => {
    const ent = buildEntitlementService({
      flagEnabled: true,
      vendorSub: activeVendorSub,
    });
    const rels = buildRelationshipsService(ent);
    const res = await rels.requestRelationship(buyerUser, {
      vendorAccountId: 'va-1',
    });
    expect(res.id).toBe('rel-new-1');
  });

  it('3. Unsubscribed vendor receives new RFQ invitation (Switch ON) -> Block', async () => {
    const ent = buildEntitlementService({ flagEnabled: true, vendorSub: null });
    const rfqs = buildRfqService(ent);
    await expect(
      rfqs.inviteRecipients(buyerUser, 'rfq-1', {
        recipients: [{ vendorAccountId: 'va-1', profileId: 'prof-1' }],
      }),
    ).rejects.toThrow(ForbiddenException);
  });

  it('4. Subscribed vendor receives new RFQ invitation (Switch ON) -> Allow', async () => {
    const ent = buildEntitlementService({
      flagEnabled: true,
      vendorSub: activeVendorSub,
    });
    const rfqs = buildRfqService(ent);
    const res = await rfqs.inviteRecipients(buyerUser, 'rfq-1', {
      recipients: [{ vendorAccountId: 'va-1', profileId: 'prof-1' }],
    });
    expect(res).toHaveLength(1);
  });

  it('5. Existing RFQ invitation accepted after subscription expiry (Switch ON) -> Allow', async () => {
    const ent = buildEntitlementService({ flagEnabled: true, vendorSub: null });
    const rfqs = buildRfqService(ent);
    const res = await rfqs.acceptInvitation(vendorUser, 'va-1', 'rec-1');
    expect(res.status).toBe(VendorRfqRecipientStatus.ACCEPTED_TO_QUOTE);
  });

  it('6. Existing relationship managed (approved) after subscription expiry (Switch ON) -> Allow', async () => {
    const ent = buildEntitlementService({ flagEnabled: true, vendorSub: null });
    const rels = buildRelationshipsService(ent);
    const res = await rels.approveRelationship(
      vendorUser,
      'va-1',
      'rel-1',
      {},
    );
    expect(res.status).toBe(VendorRelationshipStatus.ACTIVE);
  });

  it('7. New relationship request (Switch OFF) -> Allow', async () => {
    const ent = buildEntitlementService({ flagEnabled: false, vendorSub: null });
    const rels = buildRelationshipsService(ent);
    const res = await rels.requestRelationship(buyerUser, {
      vendorAccountId: 'va-1',
    });
    expect(res.id).toBe('rel-new-1');
  });

  it('8. New RFQ invitation (Switch OFF) -> Allow', async () => {
    const ent = buildEntitlementService({ flagEnabled: false, vendorSub: null });
    const rfqs = buildRfqService(ent);
    const res = await rfqs.inviteRecipients(buyerUser, 'rfq-1', {
      recipients: [{ vendorAccountId: 'va-1', profileId: 'prof-1' }],
    });
    expect(res).toHaveLength(1);
  });

  it('9. Suspended vendor (Switch OFF) -> Still blocked by vendor status rules', async () => {
    const ent = buildEntitlementService({ flagEnabled: false, vendorSub: null });
    const rels = buildRelationshipsService(ent, VendorAccountStatus.SUSPENDED);
    const rfqs = buildRfqService(ent, VendorAccountStatus.SUSPENDED);

    await expect(
      rels.requestRelationship(buyerUser, { vendorAccountId: 'va-1' }),
    ).rejects.toThrow(ForbiddenException);

    await expect(
      rfqs.inviteRecipients(buyerUser, 'rfq-1', {
        recipients: [{ vendorAccountId: 'va-1', profileId: 'prof-1' }],
      }),
    ).rejects.toThrow(ForbiddenException);
  });

  it('10. Non-VENDOR subscription on org does NOT grant VENDOR entitlement & missing flag defaults to false', async () => {
    const entMissingFlag = buildEntitlementService({
      flagEnabled: null,
      vendorSub: null,
    });
    await expect(entMissingFlag.isVendorSubscriptionsEnabled()).resolves.toBe(
      false,
    );

    const entSwitchOnOnlyRetail = buildEntitlementService({
      flagEnabled: true,
      vendorSub: null,
    });
    await expect(
      entSwitchOnOnlyRetail.hasActiveVendorEntitlement('org-vendor-1'),
    ).resolves.toBe(false);
  });
});
