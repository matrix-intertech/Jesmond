import { BusinessVerificationStatus, AbnExemptionStatus } from '@prisma/client';
import { BusinessCredentialsService } from './business-credentials.service';

describe('BusinessCredentialsService', () => {
  let service: BusinessCredentialsService;
  let mockPrisma: any;
  let mockRequirementsEngine: any;

  beforeEach(() => {
    mockPrisma = {
      businessCredential: {
        updateMany: jest.fn().mockResolvedValue({ count: 0 }),
      },
      businessProfileCompletion: {
        upsert: jest.fn().mockImplementation(async (args) => ({
          isCompleted: args.update?.isCompleted ?? true,
          completedAt: new Date('2026-12-10T00:00:00Z'),
          abnExemptionStatus:
            args.update?.abnExemptionStatus ?? AbnExemptionStatus.PENDING_REVIEW,
          abnExemptionReason: args.update?.abnExemptionReason ?? 'Sole trader',
          abnExemptionRequestedAt: new Date('2026-12-10T00:00:00Z'),
        })),
      },
      auditLog: {
        create: jest.fn().mockResolvedValue({}),
      },
    };

    mockRequirementsEngine = {
      resolveRequirementsForOrganization: jest.fn().mockResolvedValue({
        missingMandatoryCount: 0,
        requirements: [],
      }),
      recalculateOrganizationVerificationStatus: jest
        .fn()
        .mockResolvedValue(BusinessVerificationStatus.VERIFIED),
    };

    service = new BusinessCredentialsService(
      mockPrisma,
      {} as any,
      mockRequirementsEngine,
      {} as any,
    );
  });

  it('submitCredentials recalculates authoritative status instead of overwriting VERIFIED back to PENDING_REVIEW', async () => {
    const result = await service.submitCredentials('org-retail-1', 'user-1');

    expect(mockPrisma.businessProfileCompletion.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { organizationId: 'org-retail-1' },
        update: expect.not.objectContaining({
          overallStatus: BusinessVerificationStatus.PENDING_REVIEW,
        }),
      }),
    );
    expect(
      mockRequirementsEngine.recalculateOrganizationVerificationStatus,
    ).toHaveBeenCalledWith('org-retail-1');
    expect(result.overallStatus).toBe(BusinessVerificationStatus.VERIFIED);
    expect(result.isCompleted).toBe(true);
  });

  it('requestAbnExemption triggers recalculateOrganizationVerificationStatus', async () => {
    const result = await service.requestAbnExemption('org-retail-1', 'user-1', {
      reason: 'Overseas entity without ABN',
    });

    expect(result.abnExemptionStatus).toBe(AbnExemptionStatus.PENDING_REVIEW);
    expect(
      mockRequirementsEngine.recalculateOrganizationVerificationStatus,
    ).toHaveBeenCalledWith('org-retail-1');
  });
});
