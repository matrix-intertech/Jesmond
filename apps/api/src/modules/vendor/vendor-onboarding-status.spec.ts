import {
  AbnExemptionStatus,
  BusinessVerificationStatus,
  CredentialStatus,
  OrgStatus,
  VendorAccountStatus,
} from '@prisma/client';
import { VendorOnboardingService } from './services/vendor-onboarding.service';

describe('VendorOnboardingService — Account & Business Verification Statuses', () => {
  const user = {
    id: 'user-1',
    email: 'demo-vendor@jesmond.demo',
    role: 'ORG_STAFF',
    organizationId: 'org-1',
    orgRole: 'ADMIN',
    permissions: ['*'],
  };

  function makeService(overrides: {
    accountStatus: VendorAccountStatus;
    rejectedReason?: string | null;
    suspendedReason?: string | null;
    deactivatedReason?: string | null;
    statusHistory?: Array<{ reason?: string | null }>;
    organization?: { id: string; name: string; abn: string | null; status: OrgStatus } | null;
    completion?: {
      abnExempt?: boolean;
      abnExemptionStatus?: AbnExemptionStatus;
      abnExemptionReason?: string | null;
      abnExemptionReviewNotes?: string | null;
      overallStatus?: BusinessVerificationStatus;
    } | null;
    credentials?: Array<{ id: string; status: CredentialStatus; expiresAt: Date | null }>;
  }) {
    const prisma: any = {
      vendorAccount: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'va-1',
          organizationId: 'org-1',
          status: overrides.accountStatus,
          rejectedReason: overrides.rejectedReason ?? null,
          suspendedReason: overrides.suspendedReason ?? null,
          deactivatedReason: overrides.deactivatedReason ?? null,
          profiles: [],
          statusHistory: overrides.statusHistory ?? [],
        }),
      },
      organization: {
        findUnique: jest.fn().mockResolvedValue(
          overrides.organization === undefined
            ? {
                id: 'org-1',
                name: 'Demo Vendor Org',
                abn: null,
                status: OrgStatus.PENDING,
              }
            : overrides.organization,
        ),
      },
      businessProfileCompletion: {
        findUnique: jest.fn().mockResolvedValue(overrides.completion ?? null),
      },
      businessCredential: {
        findMany: jest.fn().mockResolvedValue(overrides.credentials ?? []),
      },
    };

    const vendorAccess: any = {};
    return new VendorOnboardingService(prisma, vendorAccess);
  }

  it('displays Approved vendor account with Not Verified business when organization is PENDING and no credentials exist (demo account)', async () => {
    const service = makeService({
      accountStatus: VendorAccountStatus.APPROVED,
      organization: {
        id: 'org-1',
        name: 'Jesmond Demo Vendor Pty Ltd',
        abn: null,
        status: OrgStatus.PENDING,
      },
      completion: null,
      credentials: [],
    });

    const result = await service.getOnboardingStatus(user);

    expect(result.statusSummary.vendorAccount).toEqual({
      code: 'APPROVED',
      label: 'Approved',
      tone: 'green',
      reason: null,
    });
    expect(result.statusSummary.businessVerification).toMatchObject({
      code: 'NOT_VERIFIED',
      label: 'Not Verified',
      tone: 'amber',
    });
  });

  it('displays Approved vendor account with Verified business when organization is VERIFIED', async () => {
    const service = makeService({
      accountStatus: VendorAccountStatus.APPROVED,
      organization: {
        id: 'org-1',
        name: 'Verified Vendor Pty Ltd',
        abn: '51824753556',
        status: OrgStatus.VERIFIED,
      },
      completion: null,
      credentials: [],
    });

    const result = await service.getOnboardingStatus(user);

    expect(result.statusSummary.vendorAccount.code).toBe('APPROVED');
    expect(result.statusSummary.vendorAccount.tone).toBe('green');
    expect(result.statusSummary.businessVerification.code).toBe('VERIFIED');
    expect(result.statusSummary.businessVerification.label).toBe('Verified');
    expect(result.statusSummary.businessVerification.tone).toBe('green');
  });

  it('displays Pending Approval for PENDING_ONBOARDING or PENDING_VERIFICATION vendor account independently of business verification', async () => {
    const service = makeService({
      accountStatus: VendorAccountStatus.PENDING_VERIFICATION,
      organization: {
        id: 'org-1',
        name: 'Verified Org Pending Vendor',
        abn: '51824753556',
        status: OrgStatus.VERIFIED,
      },
    });

    const result = await service.getOnboardingStatus(user);

    expect(result.statusSummary.vendorAccount).toMatchObject({
      code: 'PENDING_APPROVAL',
      label: 'Pending Approval',
      tone: 'amber',
    });
    expect(result.statusSummary.businessVerification.code).toBe('VERIFIED');
  });

  it('displays Suspended vendor account with reason independently of verified organization', async () => {
    const service = makeService({
      accountStatus: VendorAccountStatus.SUSPENDED,
      suspendedReason: 'Compliance review in progress',
      organization: {
        id: 'org-1',
        name: 'Suspended Vendor',
        abn: '51824753556',
        status: OrgStatus.VERIFIED,
      },
    });

    const result = await service.getOnboardingStatus(user);

    expect(result.statusSummary.vendorAccount).toEqual({
      code: 'SUSPENDED',
      label: 'Suspended',
      tone: 'red',
      reason: 'Compliance review in progress',
    });
    expect(result.statusSummary.businessVerification.code).toBe('VERIFIED');
  });

  it('displays Under Review when organization verification or credentials are pending review', async () => {
    const service = makeService({
      accountStatus: VendorAccountStatus.APPROVED,
      organization: {
        id: 'org-1',
        name: 'Under Review Vendor',
        abn: '51824753556',
        status: OrgStatus.PENDING,
      },
      completion: {
        overallStatus: BusinessVerificationStatus.PENDING_REVIEW,
      },
      credentials: [
        { id: 'cred-1', status: CredentialStatus.PENDING, expiresAt: null },
      ],
    });

    const result = await service.getOnboardingStatus(user);

    expect(result.statusSummary.vendorAccount.code).toBe('APPROVED');
    expect(result.statusSummary.businessVerification).toMatchObject({
      code: 'UNDER_REVIEW',
      label: 'Under Review',
      tone: 'amber',
    });
  });

  it('displays Verification Expired when a credential has EXPIRED status or past expiresAt', async () => {
    const pastDate = new Date(Date.now() - 24 * 60 * 60 * 1000);
    const service = makeService({
      accountStatus: VendorAccountStatus.APPROVED,
      organization: {
        id: 'org-1',
        name: 'Expired Cred Vendor',
        abn: '51824753556',
        status: OrgStatus.VERIFIED,
      },
      credentials: [
        { id: 'cred-exp', status: CredentialStatus.VERIFIED, expiresAt: pastDate },
      ],
    });

    const result = await service.getOnboardingStatus(user);

    expect(result.statusSummary.vendorAccount.code).toBe('APPROVED');
    expect(result.statusSummary.businessVerification).toMatchObject({
      code: 'VERIFICATION_EXPIRED',
      label: 'Verification Expired',
      tone: 'red',
    });
  });

  it('handles missing optional credential and completion data safely without returning UNKNOWN', async () => {
    const service = makeService({
      accountStatus: VendorAccountStatus.APPROVED,
      organization: {
        id: 'org-1',
        name: 'No Optional Data Vendor',
        abn: null,
        status: OrgStatus.PENDING,
      },
      completion: null,
      credentials: [],
    });

    const result = await service.getOnboardingStatus(user);

    expect(result.statusSummary.vendorAccount.label).not.toBe('UNKNOWN');
    expect(result.statusSummary.businessVerification.label).not.toBe('UNKNOWN');
    expect(result.statusSummary.businessVerification.code).toBe('NOT_VERIFIED');
  });

  it('displays Action Required for rejected credentials and Status unavailable when organization is missing', async () => {
    const actionService = makeService({
      accountStatus: VendorAccountStatus.REJECTED,
      rejectedReason: 'Please provide trade certificate',
      organization: {
        id: 'org-1',
        name: 'Action Required Vendor',
        abn: null,
        status: OrgStatus.PENDING,
      },
      credentials: [
        { id: 'cred-rej', status: CredentialStatus.NEEDS_INFORMATION, expiresAt: null },
      ],
    });

    const actionRes = await actionService.getOnboardingStatus(user);
    expect(actionRes.statusSummary.vendorAccount).toEqual({
      code: 'MORE_INFO_REQUIRED',
      label: 'More Info Required',
      tone: 'red',
      reason: 'Please provide trade certificate',
    });
    expect(actionRes.statusSummary.businessVerification).toMatchObject({
      code: 'ACTION_REQUIRED',
      label: 'Action Required',
      tone: 'red',
    });

    const missingOrgService = makeService({
      accountStatus: VendorAccountStatus.DEACTIVATED,
      deactivatedReason: 'Voluntarily deactivated',
      organization: null,
    });
    const missingOrgRes = await missingOrgService.getOnboardingStatus(user);
    expect(missingOrgRes.statusSummary.vendorAccount).toEqual({
      code: 'DEACTIVATED',
      label: 'Deactivated',
      tone: 'red',
      reason: 'Voluntarily deactivated',
    });
    expect(missingOrgRes.statusSummary.businessVerification).toMatchObject({
      code: 'UNAVAILABLE',
      label: 'Status unavailable',
      tone: 'amber',
    });
  });

  it('maps supported AbnExemptionStatus values (NOT_REQUESTED, PENDING_REVIEW, APPROVED, REJECTED) accurately', async () => {
    const notRequested = await makeService({
      accountStatus: VendorAccountStatus.APPROVED,
      organization: {
        id: 'org-1',
        name: 'Not Requested Org',
        abn: null,
        status: OrgStatus.PENDING,
      },
      completion: {
        abnExemptionStatus: AbnExemptionStatus.NOT_REQUESTED,
        overallStatus: BusinessVerificationStatus.NOT_SUBMITTED,
      },
    }).getOnboardingStatus(user);
    expect(notRequested.statusSummary.businessVerification.code).toBe(
      'NOT_VERIFIED',
    );

    const pendingReview = await makeService({
      accountStatus: VendorAccountStatus.APPROVED,
      organization: {
        id: 'org-1',
        name: 'Pending Exemption Org',
        abn: null,
        status: OrgStatus.PENDING,
      },
      completion: {
        abnExemptionStatus: AbnExemptionStatus.PENDING_REVIEW,
        overallStatus: BusinessVerificationStatus.NOT_SUBMITTED,
      },
    }).getOnboardingStatus(user);
    expect(pendingReview.statusSummary.businessVerification.code).toBe(
      'UNDER_REVIEW',
    );

    const approvedExemption = await makeService({
      accountStatus: VendorAccountStatus.APPROVED,
      organization: {
        id: 'org-1',
        name: 'Approved Exemption Org',
        abn: null,
        status: OrgStatus.PENDING,
      },
      completion: {
        abnExemptionStatus: AbnExemptionStatus.APPROVED,
        overallStatus: BusinessVerificationStatus.VERIFIED,
      },
    }).getOnboardingStatus(user);
    expect(approvedExemption.statusSummary.businessVerification.code).toBe(
      'VERIFIED',
    );

    const rejectedExemption = await makeService({
      accountStatus: VendorAccountStatus.APPROVED,
      organization: {
        id: 'org-1',
        name: 'Rejected Exemption Org',
        abn: null,
        status: OrgStatus.PENDING,
      },
      completion: {
        abnExemptionStatus: AbnExemptionStatus.REJECTED,
        overallStatus: BusinessVerificationStatus.ACTION_REQUIRED,
      },
    }).getOnboardingStatus(user);
    expect(rejectedExemption.statusSummary.businessVerification.code).toBe(
      'ACTION_REQUIRED',
    );
  });
});
