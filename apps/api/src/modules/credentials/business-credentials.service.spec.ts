import { BadRequestException } from '@nestjs/common';
import {
  BusinessCategory,
  BusinessVerificationStatus,
  AbnExemptionStatus,
  CredentialStatus,
  OrgStatus,
  VerificationMethod,
} from '@prisma/client';
import { BusinessCredentialsService } from './business-credentials.service';
import { RequirementsEngineService } from './services/requirements-engine.service';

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

  describe('verifyAbn — exemption preservation regression tests', () => {
    const origAbrEnv = process.env.ENABLE_AUTOMATED_ABR;
    const origAbrGuid = process.env.ABR_GUID;
    const origNodeEnv = process.env.NODE_ENV;

    afterEach(() => {
      if (origAbrEnv === undefined) delete process.env.ENABLE_AUTOMATED_ABR;
      else process.env.ENABLE_AUTOMATED_ABR = origAbrEnv;
      if (origAbrGuid === undefined) delete process.env.ABR_GUID;
      else process.env.ABR_GUID = origAbrGuid;
      if (origNodeEnv === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = origNodeEnv;
    });

    const buildAbnMocks = (exemptionStatus: AbnExemptionStatus) => {
      const abnLookup = {
        cleanAbn: jest.fn((v: string) => v.replace(/\s+/g, '')),
        isValidAbnChecksum: jest.fn((v: string) => v === '51824753556'),
        lookupAbn: jest.fn(),
      };
      const prisma = {
        businessProfileCompletion: {
          findUnique: jest.fn().mockResolvedValue({
            abnExemptionStatus: exemptionStatus,
          }),
          upsert: jest.fn().mockResolvedValue({}),
        },
        organization: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'org-exempt-1',
            name: 'Exempt Business Pty Ltd',
          }),
          update: jest.fn().mockResolvedValue({
            id: 'org-exempt-1',
            name: 'Exempt Business Pty Ltd',
          }),
        },
        credentialType: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'ct-abn',
            code: 'ABN',
          }),
        },
        businessCredential: {
          upsert: jest.fn().mockResolvedValue({}),
        },
      };
      const engine = {
        resolveRequirementsForOrganization: jest.fn(),
        recalculateOrganizationVerificationStatus: jest
          .fn()
          .mockResolvedValue(BusinessVerificationStatus.VERIFIED),
      };
      const svc = new BusinessCredentialsService(
        prisma as any,
        abnLookup as any,
        engine as any,
        {} as any,
      );
      return { prisma, abnLookup, engine, svc };
    };

    it('manual mode (ENABLE_AUTOMATED_ABR=false) preserves approved exemption and does not overwrite Organization.abn while replacement ABN is PENDING', async () => {
      process.env.ENABLE_AUTOMATED_ABR = 'false';
      const { prisma, engine, svc } = buildAbnMocks(AbnExemptionStatus.APPROVED);

      const res = await svc.verifyAbn('org-exempt-1', { abn: '51 824 753 556' });

      expect(res.verified).toBe(false);
      expect(res.status).toBe('Pending Admin Review');
      expect(prisma.organization.update).not.toHaveBeenCalled();
      expect(prisma.organization.findUnique).toHaveBeenCalledWith({
        where: { id: 'org-exempt-1' },
        select: { id: true, name: true },
      });
      expect(prisma.businessCredential.upsert).toHaveBeenCalledWith(
        expect.objectContaining({
          create: expect.objectContaining({
            credentialNumber: '51824753556',
            status: CredentialStatus.PENDING,
            verificationMethod: null,
          }),
          update: expect.objectContaining({
            credentialNumber: '51824753556',
            status: CredentialStatus.PENDING,
            verificationMethod: null,
          }),
        }),
      );
      expect(
        engine.recalculateOrganizationVerificationStatus,
      ).toHaveBeenCalledWith('org-exempt-1');
    });

    it('invalid ABN checksum throws BadRequestException and leaves approved exemption untouched', async () => {
      process.env.ENABLE_AUTOMATED_ABR = 'false';
      const { prisma, engine, svc } = buildAbnMocks(AbnExemptionStatus.APPROVED);

      await expect(
        svc.verifyAbn('org-exempt-1', { abn: '12 345 678 901' }),
      ).rejects.toThrow(BadRequestException);

      expect(prisma.organization.update).not.toHaveBeenCalled();
      expect(prisma.businessCredential.upsert).not.toHaveBeenCalled();
      expect(prisma.businessProfileCompletion.upsert).not.toHaveBeenCalled();
      expect(
        engine.recalculateOrganizationVerificationStatus,
      ).not.toHaveBeenCalled();
    });

    it('automated ABR mode (ENABLE_AUTOMATED_ABR=true) updates Organization.abn and marks ABN VERIFIED on active lookup', async () => {
      process.env.ENABLE_AUTOMATED_ABR = 'true';
      const { prisma, abnLookup, engine, svc } = buildAbnMocks(
        AbnExemptionStatus.APPROVED,
      );
      abnLookup.lookupAbn.mockResolvedValue({
        isValid: true,
        abn: '51824753556',
        entityName: 'Exempt Business Pty Ltd',
        entityTypeCode: 'PRV',
        status: 'Active',
        gstRegistered: true,
        verified: true,
        manualReviewRequired: false,
      });

      const res = await svc.verifyAbn('org-exempt-1', { abn: '51 824 753 556' });

      expect(res.verified).toBe(true);
      expect(prisma.organization.update).toHaveBeenCalledWith({
        where: { id: 'org-exempt-1' },
        data: { abn: '51824753556' },
      });
      expect(prisma.businessCredential.upsert).toHaveBeenCalledWith(
        expect.objectContaining({
          update: expect.objectContaining({
            status: CredentialStatus.VERIFIED,
            verificationMethod: VerificationMethod.AUTOMATED_ABR,
          }),
        }),
      );
      expect(
        engine.recalculateOrganizationVerificationStatus,
      ).toHaveBeenCalledWith('org-exempt-1');
    });

    it('automated ABR mode leaves approved exemption untouched when ABR lookup is inactive or fails', async () => {
      process.env.ENABLE_AUTOMATED_ABR = 'true';
      const { prisma, abnLookup, engine, svc } = buildAbnMocks(
        AbnExemptionStatus.APPROVED,
      );
      abnLookup.lookupAbn.mockResolvedValue({
        isValid: false,
        abn: '51824753556',
        status: 'Cancelled',
        manualReviewRequired: true,
      });

      await expect(
        svc.verifyAbn('org-exempt-1', { abn: '51 824 753 556' }),
      ).rejects.toThrow(BadRequestException);

      expect(prisma.organization.update).not.toHaveBeenCalled();
      expect(prisma.businessCredential.upsert).not.toHaveBeenCalled();
      expect(
        engine.recalculateOrganizationVerificationStatus,
      ).not.toHaveBeenCalled();
    });
  });

  describe('RequirementsEngineService — ABN exemption preservation', () => {
    const buildEngine = (opts: {
      abn: string | null;
      abnExemptionStatus: AbnExemptionStatus;
      abnCredStatus?: CredentialStatus;
      overallStatus?: BusinessVerificationStatus;
    }) => {
      const credentials = opts.abnCredStatus
        ? [
            {
              id: 'cred-abn-1',
              credentialTypeId: 'ct-abn',
              credentialType: { id: 'ct-abn', code: 'ABN' },
              credentialNumber: opts.abn ?? '51824753556',
              holderName: 'Exempt Business Pty Ltd',
              status: opts.abnCredStatus,
              expiresAt: null,
              rejectionReason:
                opts.abnCredStatus === CredentialStatus.REJECTED
                  ? 'Mismatch with entity name'
                  : null,
              reviewerNotes: null,
              documents: [],
            },
          ]
        : [];

      const prisma = {
        organization: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'org-exempt-1',
            name: 'Exempt Business Pty Ltd',
            abn: opts.abn,
            status: OrgStatus.VERIFIED,
            businessCategory: BusinessCategory.RETAIL,
            RetailBranch: [{ id: 'br-1', address: '1 Main St, Newcastle NSW 2299' }],
            businessServices: [],
            profileCompletion: {
              overallStatus: opts.overallStatus ?? BusinessVerificationStatus.VERIFIED,
              isCompleted: true,
              abnExemptionStatus: opts.abnExemptionStatus,
              abnExemptionReason: 'Foreign entity',
              dismissedUntil: null,
            },
            credentials,
          }),
          updateMany: jest.fn().mockResolvedValue({ count: 0 }),
        },
        credentialRequirement: {
          findMany: jest.fn().mockResolvedValue([
            {
              id: 'req-abn',
              businessCategory: BusinessCategory.RETAIL,
              state: null,
              serviceName: null,
              isMandatory: true,
              credentialTypeId: 'ct-abn',
              credentialType: {
                id: 'ct-abn',
                code: 'ABN',
                name: 'Australian Business Number',
                description: 'ABN',
                issuer: 'ABR',
                jurisdiction: 'AU',
                requiresDocument: false,
                requiresExpiryDate: false,
                requiresNumber: true,
                numberPattern: null,
                isPublic: true,
              },
            },
          ]),
        },
        businessProfileCompletion: {
          upsert: jest.fn().mockResolvedValue({}),
        },
      };

      const engine = new RequirementsEngineService(prisma as any);
      return { prisma, engine };
    };

    it('keeps overallStatus VERIFIED and abnStatus EXEMPTION_APPROVED while replacement ABN is PENDING', async () => {
      const { prisma, engine } = buildEngine({
        abn: null,
        abnExemptionStatus: AbnExemptionStatus.APPROVED,
        abnCredStatus: CredentialStatus.PENDING,
      });

      const resolved = await engine.resolveRequirementsForOrganization('org-exempt-1');
      expect(resolved.abnStatus).toBe('EXEMPTION_APPROVED');
      expect(resolved.requirements[0].currentStatus).toBe(CredentialStatus.VERIFIED);
      expect(resolved.requirements[0].currentCredential?.status).toBe(
        CredentialStatus.PENDING,
      );

      const overall = await engine.recalculateOrganizationVerificationStatus('org-exempt-1');
      expect(overall).toBe(BusinessVerificationStatus.VERIFIED);
      expect(prisma.businessProfileCompletion.upsert).toHaveBeenCalledWith(
        expect.objectContaining({
          update: { overallStatus: BusinessVerificationStatus.VERIFIED },
        }),
      );
    });

    it('preserves approved exemption and VERIFIED overallStatus when replacement ABN is REJECTED', async () => {
      const { engine } = buildEngine({
        abn: null,
        abnExemptionStatus: AbnExemptionStatus.APPROVED,
        abnCredStatus: CredentialStatus.REJECTED,
      });

      const resolved = await engine.resolveRequirementsForOrganization('org-exempt-1');
      expect(resolved.abnStatus).toBe('EXEMPTION_APPROVED');
      expect(resolved.requirements[0].currentStatus).toBe(CredentialStatus.VERIFIED);
      expect(resolved.requirements[0].currentCredential?.status).toBe(
        CredentialStatus.REJECTED,
      );

      const overall = await engine.recalculateOrganizationVerificationStatus('org-exempt-1');
      expect(overall).toBe(BusinessVerificationStatus.VERIFIED);
    });

    it('transitions to abnStatus VERIFIED once replacement ABN is verified and stored', async () => {
      const { engine } = buildEngine({
        abn: '51824753556',
        abnExemptionStatus: AbnExemptionStatus.APPROVED,
        abnCredStatus: CredentialStatus.VERIFIED,
      });

      const resolved = await engine.resolveRequirementsForOrganization('org-exempt-1');
      expect(resolved.abnStatus).toBe('VERIFIED');
      expect(resolved.requirements[0].currentStatus).toBe(CredentialStatus.VERIFIED);

      const overall = await engine.recalculateOrganizationVerificationStatus('org-exempt-1');
      expect(overall).toBe(BusinessVerificationStatus.VERIFIED);
    });

    it('marks overallStatus ACTION_REQUIRED when ABN is REJECTED and no approved exemption exists', async () => {
      const { engine } = buildEngine({
        abn: '51824753556',
        abnExemptionStatus: AbnExemptionStatus.NOT_REQUESTED,
        abnCredStatus: CredentialStatus.REJECTED,
      });

      const resolved = await engine.resolveRequirementsForOrganization('org-exempt-1');
      expect(resolved.requirements[0].currentStatus).toBe(CredentialStatus.REJECTED);

      const overall = await engine.recalculateOrganizationVerificationStatus('org-exempt-1');
      expect(overall).toBe(BusinessVerificationStatus.ACTION_REQUIRED);
    });
  });
});
