import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { createHash, randomBytes } from 'crypto';
import {
  AbnExemptionStatus,
  ActorType,
  BusinessVerificationStatus,
  CredentialStatus,
  OrgStatus,
  Prisma,
  VendorAccountStatus,
  VendorInvitationStatus,
} from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import {
  AcceptVendorInvitationDto,
  AdminCreateVendorDto,
  CreateVendorAccountDto,
  CreateVendorInvitationDto,
} from '../dto/vendor.dto';
import { VendorAccessService } from './vendor-access.service';

export interface AuthenticatedOrgUser {
  id: string;
  email: string;
  role: string;
  organizationId?: string;
  orgRole?: string;
  permissions?: string[];
}

const VALID_ADMIN_TRANSITIONS: Record<
  VendorAccountStatus,
  VendorAccountStatus[]
> = {
  PENDING_ONBOARDING: [VendorAccountStatus.APPROVED, VendorAccountStatus.REJECTED],
  PENDING_VERIFICATION: [
    VendorAccountStatus.APPROVED,
    VendorAccountStatus.REJECTED,
  ],
  APPROVED: [VendorAccountStatus.SUSPENDED],
  REJECTED: [VendorAccountStatus.APPROVED],
  SUSPENDED: [VendorAccountStatus.APPROVED],
  DEACTIVATED: [VendorAccountStatus.APPROVED],
};

@Injectable()
export class VendorOnboardingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly accessService: VendorAccessService,
  ) {}

  private hashToken(rawToken: string): string {
    return createHash('sha256').update(rawToken).digest('hex');
  }

  private assertOrgContext(user: AuthenticatedOrgUser): string {
    if (!user?.organizationId) {
      throw new ForbiddenException(
        'User must belong to an authenticated organization.',
      );
    }
    return user.organizationId;
  }

  async selfRegisterVendor(
    user: AuthenticatedOrgUser,
    dto: CreateVendorAccountDto,
  ) {
    const organizationId = this.assertOrgContext(user);
    this.accessService.assertOrgAdminOrVendorAdmin(user);

    const existing = await this.prisma.vendorAccount.findUnique({
      where: { organizationId },
    });
    if (existing) {
      throw new ConflictException(
        'A VendorAccount already exists for this organization.',
      );
    }

    try {
      return await this.prisma.$transaction(async (tx) => {
        const account = await tx.vendorAccount.create({
          data: {
            organizationId,
            status: VendorAccountStatus.PENDING_ONBOARDING,
            allowFirstOrderWithoutRelationship:
              dto.allowFirstOrderWithoutRelationship ?? true,
            showExternalContactDetails: dto.showExternalContactDetails ?? false,
          },
        });

        await tx.vendorAccountStatusHistory.create({
          data: {
            vendorAccountId: account.id,
            previousStatus: null,
            newStatus: VendorAccountStatus.PENDING_ONBOARDING,
            reason: 'Self-registered vendor account',
            actorUserId: user.id,
          },
        });

        await tx.auditLog.create({
          data: {
            actorId: user.id,
            actorType: ActorType.USER,
            action: 'vendor.account.self_register',
            resourceType: 'VendorAccount',
            resourceId: account.id,
            changes: { organizationId, status: account.status },
          },
        });

        return account;
      });
    } catch (err) {
      if (
        err instanceof Prisma.PrismaClientKnownRequestError &&
        err.code === 'P2002'
      ) {
        throw new ConflictException(
          'A VendorAccount already exists for this organization.',
        );
      }
      throw err;
    }
  }

  async adminCreateVendor(
    adminUser: AuthenticatedOrgUser,
    dto: AdminCreateVendorDto,
  ) {
    const org = await this.prisma.organization.findUnique({
      where: { id: dto.organizationId },
      select: { id: true, deletedAt: true },
    });
    if (!org || org.deletedAt) {
      throw new NotFoundException('Organization not found.');
    }

    const existing = await this.prisma.vendorAccount.findUnique({
      where: { organizationId: dto.organizationId },
    });
    if (existing) {
      throw new ConflictException(
        'A VendorAccount already exists for this organization.',
      );
    }

    const initialStatus = dto.autoApprove
      ? VendorAccountStatus.APPROVED
      : VendorAccountStatus.PENDING_ONBOARDING;

    try {
      return await this.prisma.$transaction(async (tx) => {
        const account = await tx.vendorAccount.create({
          data: {
            organizationId: dto.organizationId,
            status: initialStatus,
            allowFirstOrderWithoutRelationship:
              dto.allowFirstOrderWithoutRelationship ?? true,
            ...(dto.autoApprove ? { verifiedAt: new Date() } : {}),
          },
        });

        await tx.vendorAccountStatusHistory.create({
          data: {
            vendorAccountId: account.id,
            previousStatus: null,
            newStatus: initialStatus,
            reason: dto.reason || 'Admin-created vendor account',
            actorUserId: adminUser.id,
          },
        });

        await tx.auditLog.create({
          data: {
            actorId: adminUser.id,
            actorType: ActorType.USER,
            action: 'vendor.account.admin_create',
            resourceType: 'VendorAccount',
            resourceId: account.id,
            changes: {
              organizationId: dto.organizationId,
              status: initialStatus,
            },
          },
        });

        return account;
      });
    } catch (err) {
      if (
        err instanceof Prisma.PrismaClientKnownRequestError &&
        err.code === 'P2002'
      ) {
        throw new ConflictException(
          'A VendorAccount already exists for this organization.',
        );
      }
      throw err;
    }
  }

  async createInvitation(
    user: AuthenticatedOrgUser,
    dto: CreateVendorInvitationDto,
  ) {
    this.accessService.assertOrgAdminOrVendorAdmin(user);
    const normalizedEmail = dto.email.trim().toLowerCase();
    const invitedByOrgId = user.organizationId || null;

    const rawToken = randomBytes(32).toString('hex');
    const tokenHash = this.hashToken(rawToken);
    const expiresInDays = dto.expiresInDays ?? 7;
    const expiresAt = new Date(
      Date.now() + expiresInDays * 24 * 60 * 60 * 1000,
    );

    const invitation = await this.prisma.$transaction(async (tx) => {
      if (typeof (tx as any).$executeRaw === 'function') {
        const lockKey = `vendor_invite:${invitedByOrgId ?? 'platform'}:${normalizedEmail}`;
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${lockKey}))`;
      }

      const existingPending = await tx.vendorInvitation.findFirst({
        where: {
          email: normalizedEmail,
          invitedByOrgId,
          status: VendorInvitationStatus.PENDING,
          expiresAt: { gt: new Date() },
        },
      });
      if (existingPending) {
        throw new ConflictException(
          'An active pending invitation already exists for this email.',
        );
      }

      const created = await tx.vendorInvitation.create({
        data: {
          email: normalizedEmail,
          organizationName: dto.organizationName?.trim() || null,
          invitedByOrgId,
          invitedByUserId: user.id,
          tokenHash,
          status: VendorInvitationStatus.PENDING,
          expiresAt,
        },
      });

      await tx.auditLog.create({
        data: {
          actorId: user.id,
          actorType: ActorType.USER,
          action: 'vendor.invitation.create',
          resourceType: 'VendorInvitation',
          resourceId: created.id,
          changes: { email: normalizedEmail, invitedByOrgId },
        },
      });

      return created;
    });

    return {
      invitation: {
        id: invitation.id,
        email: invitation.email,
        organizationName: invitation.organizationName,
        status: invitation.status,
        expiresAt: invitation.expiresAt,
      },
      token: rawToken,
    };
  }

  async listInvitations(user: AuthenticatedOrgUser) {
    const invitedByOrgId = this.assertOrgContext(user);
    return this.prisma.vendorInvitation.findMany({
      where: { invitedByOrgId },
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        email: true,
        organizationName: true,
        status: true,
        expiresAt: true,
        acceptedAt: true,
        acceptedOrgId: true,
        createdAt: true,
      },
    });
  }

  async revokeInvitation(invitationId: string, user: AuthenticatedOrgUser) {
    const invitation = await this.prisma.vendorInvitation.findUnique({
      where: { id: invitationId },
    });
    if (!invitation) {
      throw new NotFoundException('Vendor invitation not found.');
    }

    const isPlatformAdmin = this.accessService.isPlatformAdmin(user);
    if (!isPlatformAdmin && invitation.invitedByOrgId !== user.organizationId) {
      throw new ForbiddenException(
        'You do not have permission to revoke this invitation.',
      );
    }
    this.accessService.assertOrgAdminOrVendorAdmin(user);

    if (invitation.status !== VendorInvitationStatus.PENDING) {
      throw new BadRequestException(
        `Cannot revoke invitation in ${invitation.status} status.`,
      );
    }

    const updated = await this.prisma.vendorInvitation.update({
      where: { id: invitationId },
      data: { status: VendorInvitationStatus.REVOKED },
    });

    await this.prisma.auditLog.create({
      data: {
        actorId: user.id,
        actorType: ActorType.USER,
        action: 'vendor.invitation.revoke',
        resourceType: 'VendorInvitation',
        resourceId: invitationId,
      },
    });

    return updated;
  }

  async acceptInvitation(
    user: AuthenticatedOrgUser,
    dto: AcceptVendorInvitationDto,
  ) {
    const organizationId = this.assertOrgContext(user);
    const tokenHash = this.hashToken(dto.token);

    const invitation = await this.prisma.vendorInvitation.findUnique({
      where: { tokenHash },
    });
    if (!invitation) {
      throw new NotFoundException('Invalid vendor invitation token.');
    }

    if (invitation.status !== VendorInvitationStatus.PENDING) {
      throw new BadRequestException(
        `Invitation has already been ${invitation.status.toLowerCase()}.`,
      );
    }

    if (invitation.expiresAt.getTime() <= Date.now()) {
      await this.prisma.vendorInvitation.update({
        where: { id: invitation.id },
        data: { status: VendorInvitationStatus.EXPIRED },
      });
      throw new BadRequestException('Vendor invitation has expired.');
    }

    if (
      !user.email ||
      invitation.email.toLowerCase() !== user.email.toLowerCase()
    ) {
      throw new ForbiddenException(
        'Invitation email does not match the authenticated account.',
      );
    }

    return this.prisma.$transaction(async (tx) => {
      // Atomic conditional claim prevents concurrent reuse
      const claimed = await tx.vendorInvitation.updateMany({
        where: {
          id: invitation.id,
          status: VendorInvitationStatus.PENDING,
          expiresAt: { gt: new Date() },
        },
        data: {
          status: VendorInvitationStatus.ACCEPTED,
          acceptedAt: new Date(),
          acceptedOrgId: organizationId,
        },
      });

      if (claimed.count !== 1) {
        throw new ConflictException(
          'Invitation could not be accepted because it is no longer pending.',
        );
      }

      let account = await tx.vendorAccount.findUnique({
        where: { organizationId },
      });

      if (!account) {
        account = await tx.vendorAccount.create({
          data: {
            organizationId,
            status: VendorAccountStatus.PENDING_ONBOARDING,
          },
        });

        await tx.vendorAccountStatusHistory.create({
          data: {
            vendorAccountId: account.id,
            previousStatus: null,
            newStatus: VendorAccountStatus.PENDING_ONBOARDING,
            reason: `Accepted vendor invitation ${invitation.id}`,
            actorUserId: user.id,
          },
        });
      }

      await tx.auditLog.create({
        data: {
          actorId: user.id,
          actorType: ActorType.USER,
          action: 'vendor.invitation.accept',
          resourceType: 'VendorInvitation',
          resourceId: invitation.id,
          changes: { organizationId, vendorAccountId: account.id },
        },
      });

      return { invitationId: invitation.id, vendorAccount: account };
    });
  }

  async getOnboardingStatus(user: AuthenticatedOrgUser) {
    const organizationId = this.assertOrgContext(user);

    const [account, organization, completion, credentials] = await Promise.all([
      this.prisma.vendorAccount.findUnique({
        where: { organizationId },
        include: {
          profiles: {
            where: { deletedAt: null },
            include: {
              categories: { include: { category: true } },
              locations: true,
            },
          },
          statusHistory: {
            orderBy: { createdAt: 'desc' },
            take: 10,
          },
        },
      }),
      this.prisma.organization.findUnique({
        where: { id: organizationId },
        select: { id: true, name: true, abn: true, status: true },
      }),
      this.prisma.businessProfileCompletion.findUnique({
        where: { organizationId },
      }),
      this.prisma.businessCredential?.findMany({
        where: { organizationId, deletedAt: null, isDraft: false },
        select: { id: true, status: true, expiresAt: true },
      }) ?? Promise.resolve([]),
    ]);

    if (!account) {
      throw new NotFoundException(
        'VendorAccount not found for this organization.',
      );
    }

    const activeProfiles = account.profiles.filter((p) => p.isActive);
    const hasProfileWithCategory = activeProfiles.some(
      (p) => p.categories.length > 0,
    );
    const hasActiveLocation = activeProfiles.some((p) =>
      p.locations.some((l) => l.isActive),
    );
    const hasAbnOrExemption = Boolean(
      organization?.abn ||
        (completion?.abnExempt &&
          completion.abnExemptionStatus !== 'NOT_REQUESTED' &&
          completion.abnExemptionStatus !== 'REJECTED'),
    );

    const vendorAccountStatusSummary =
      this.resolveVendorAccountStatusSummary(account);
    const businessVerificationSummary =
      this.resolveBusinessVerificationSummary(
        organization,
        completion,
        credentials ?? [],
      );

    return {
      vendorAccount: account,
      organization,
      abnExemption: completion
        ? {
            abnExempt: completion.abnExempt,
            abnExemptionStatus: completion.abnExemptionStatus,
            abnExemptionReason: completion.abnExemptionReason,
            abnExemptionReviewNotes: completion.abnExemptionReviewNotes,
            overallStatus: completion.overallStatus,
          }
        : null,
      statusSummary: {
        vendorAccount: vendorAccountStatusSummary,
        businessVerification: businessVerificationSummary,
      },
      checklist: {
        hasActiveProfile: activeProfiles.length > 0,
        hasProfileWithCategory,
        hasActiveLocation,
        hasAbnOrExemption,
        readyForVerification:
          activeProfiles.length > 0 &&
          hasProfileWithCategory &&
          hasActiveLocation &&
          hasAbnOrExemption,
      },
    };
  }

  /**
   * Maps the authoritative VendorAccount.status and latest status history
   * into a clear user-facing account status summary.
   */
  private resolveVendorAccountStatusSummary(account: {
    status?: VendorAccountStatus | null;
    rejectedReason?: string | null;
    suspendedReason?: string | null;
    deactivatedReason?: string | null;
    statusHistory?: Array<{ reason?: string | null }>;
  }) {
    const latestHistoryReason = account.statusHistory?.[0]?.reason ?? null;
    switch (account.status) {
      case VendorAccountStatus.APPROVED:
        return {
          code: 'APPROVED' as const,
          label: 'Approved',
          tone: 'green' as const,
          reason: null,
        };
      case VendorAccountStatus.PENDING_ONBOARDING:
      case VendorAccountStatus.PENDING_VERIFICATION:
        return {
          code: 'PENDING_APPROVAL' as const,
          label: 'Pending Approval',
          tone: 'amber' as const,
          reason: latestHistoryReason,
        };
      case VendorAccountStatus.REJECTED:
        return {
          code: 'MORE_INFO_REQUIRED' as const,
          label: 'More Info Required',
          tone: 'red' as const,
          reason: account.rejectedReason ?? latestHistoryReason,
        };
      case VendorAccountStatus.SUSPENDED:
        return {
          code: 'SUSPENDED' as const,
          label: 'Suspended',
          tone: 'red' as const,
          reason: account.suspendedReason ?? latestHistoryReason,
        };
      case VendorAccountStatus.DEACTIVATED:
        return {
          code: 'DEACTIVATED' as const,
          label: 'Deactivated',
          tone: 'red' as const,
          reason: account.deactivatedReason ?? latestHistoryReason,
        };
      default:
        return {
          code: 'UNAVAILABLE' as const,
          label: 'Status unavailable',
          tone: 'amber' as const,
          reason: 'Unable to determine vendor account status at this time.',
        };
    }
  }

  /**
   * Resolves business verification status solely from Organization.status,
   * BusinessProfileCompletion, and BusinessCredential records.
   */
  private resolveBusinessVerificationSummary(
    organization: { status?: OrgStatus | null } | null,
    completion: {
      overallStatus?: BusinessVerificationStatus | null;
      abnExemptionStatus?: AbnExemptionStatus | null;
    } | null,
    credentials: Array<{
      status: CredentialStatus;
      expiresAt?: Date | string | null;
    }>,
  ) {
    if (!organization) {
      return {
        code: 'UNAVAILABLE' as const,
        label: 'Status unavailable',
        tone: 'amber' as const,
        guidance: 'Unable to determine business verification status at this time.',
      };
    }

    const now = new Date();
    const hasExpiredCredential = credentials.some((cred) => {
      if (cred.status === CredentialStatus.EXPIRED) {
        return true;
      }
      if (cred.status === CredentialStatus.VERIFIED && cred.expiresAt) {
        const exp =
          cred.expiresAt instanceof Date
            ? cred.expiresAt
            : new Date(cred.expiresAt);
        return !Number.isNaN(exp.getTime()) && exp <= now;
      }
      return false;
    });

    if (hasExpiredCredential) {
      return {
        code: 'VERIFICATION_EXPIRED' as const,
        label: 'Verification Expired',
        tone: 'red' as const,
        guidance:
          'One or more business credentials have expired. Renew them on Verification & Licences.',
      };
    }

    const hasActionRequiredCredential = credentials.some(
      (cred) =>
        cred.status === CredentialStatus.REJECTED ||
        cred.status === CredentialStatus.NEEDS_INFORMATION ||
        cred.status === CredentialStatus.UNABLE_TO_VERIFY,
    );

    if (
      organization.status === OrgStatus.REJECTED ||
      organization.status === OrgStatus.SUSPENDED ||
      completion?.overallStatus === BusinessVerificationStatus.ACTION_REQUIRED ||
      completion?.overallStatus === BusinessVerificationStatus.REJECTED ||
      completion?.abnExemptionStatus === AbnExemptionStatus.REJECTED ||
      completion?.abnExemptionStatus === AbnExemptionStatus.MORE_INFO_REQUIRED ||
      hasActionRequiredCredential
    ) {
      return {
        code: 'ACTION_REQUIRED' as const,
        label: 'Action Required',
        tone: 'red' as const,
        guidance:
          'Action is required on your business verification or credentials. Review details on Verification & Licences.',
      };
    }

    if (
      organization.status === OrgStatus.VERIFIED ||
      completion?.overallStatus === BusinessVerificationStatus.VERIFIED
    ) {
      return {
        code: 'VERIFIED' as const,
        label: 'Verified',
        tone: 'green' as const,
        guidance: 'Your business verification and credentials are complete.',
      };
    }

    const hasPendingCredential = credentials.some(
      (cred) => cred.status === CredentialStatus.PENDING,
    );

    if (
      completion?.overallStatus === BusinessVerificationStatus.PENDING_REVIEW ||
      completion?.overallStatus ===
        BusinessVerificationStatus.PARTIALLY_VERIFIED ||
      completion?.abnExemptionStatus === AbnExemptionStatus.PENDING_REVIEW ||
      hasPendingCredential
    ) {
      return {
        code: 'UNDER_REVIEW' as const,
        label: 'Under Review',
        tone: 'amber' as const,
        guidance: 'Your business verification documents are currently under review.',
      };
    }

    return {
      code: 'NOT_VERIFIED' as const,
      label: 'Not Verified',
      tone: 'amber' as const,
      guidance:
        'Complete your business verification and ABN details on Verification & Licences.',
    };
  }

  async submitForVerification(user: AuthenticatedOrgUser) {
    const status = await this.getOnboardingStatus(user);
    const account = status.vendorAccount;

    if (
      account.status !== VendorAccountStatus.PENDING_ONBOARDING &&
      account.status !== VendorAccountStatus.REJECTED
    ) {
      throw new BadRequestException(
        `Cannot submit for verification from status ${account.status}.`,
      );
    }

    if (!status.checklist.hasActiveProfile) {
      throw new BadRequestException(
        'At least one active vendor business profile is required.',
      );
    }
    if (!status.checklist.hasProfileWithCategory) {
      throw new BadRequestException(
        'At least one active profile must have a category assigned.',
      );
    }
    if (!status.checklist.hasActiveLocation) {
      throw new BadRequestException(
        'At least one active operating location is required.',
      );
    }
    if (!status.checklist.hasAbnOrExemption) {
      throw new BadRequestException(
        'An ABN or an active ABN exemption request is required before verification.',
      );
    }

    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.vendorAccount.update({
        where: { id: account.id },
        data: { status: VendorAccountStatus.PENDING_VERIFICATION },
      });

      await tx.vendorAccountStatusHistory.create({
        data: {
          vendorAccountId: account.id,
          previousStatus: account.status,
          newStatus: VendorAccountStatus.PENDING_VERIFICATION,
          reason: 'Vendor submitted onboarding for verification',
          actorUserId: user.id,
        },
      });

      await tx.auditLog.create({
        data: {
          actorId: user.id,
          actorType: ActorType.USER,
          action: 'vendor.account.submit_verification',
          resourceType: 'VendorAccount',
          resourceId: account.id,
          changes: {
            previousStatus: account.status,
            newStatus: VendorAccountStatus.PENDING_VERIFICATION,
          },
        },
      });

      return updated;
    });
  }

  async voluntaryDeactivate(user: AuthenticatedOrgUser, reason?: string) {
    const organizationId = this.assertOrgContext(user);
    this.accessService.assertOrgAdminOrVendorAdmin(user);
    const account = await this.prisma.vendorAccount.findUnique({
      where: { organizationId },
    });
    if (!account) {
      throw new NotFoundException('VendorAccount not found.');
    }

    if (account.status !== VendorAccountStatus.APPROVED) {
      throw new BadRequestException(
        'Only APPROVED vendor accounts can be voluntarily deactivated.',
      );
    }

    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.vendorAccount.update({
        where: { id: account.id },
        data: {
          status: VendorAccountStatus.DEACTIVATED,
          deactivatedAt: new Date(),
          deactivatedReason: reason || 'Voluntarily deactivated by vendor',
        },
      });

      await tx.vendorAccountStatusHistory.create({
        data: {
          vendorAccountId: account.id,
          previousStatus: account.status,
          newStatus: VendorAccountStatus.DEACTIVATED,
          reason: reason || 'Voluntarily deactivated by vendor',
          actorUserId: user.id,
        },
      });

      await tx.auditLog.create({
        data: {
          actorId: user.id,
          actorType: ActorType.USER,
          action: 'vendor.account.deactivate',
          resourceType: 'VendorAccount',
          resourceId: account.id,
          changes: { reason },
        },
      });

      return updated;
    });
  }

  async vendorReactivate(user: AuthenticatedOrgUser, reason?: string) {
    const organizationId = this.assertOrgContext(user);
    this.accessService.assertOrgAdminOrVendorAdmin(user);
    const account = await this.prisma.vendorAccount.findUnique({
      where: { organizationId },
    });
    if (!account) {
      throw new NotFoundException('VendorAccount not found.');
    }

    if (account.status !== VendorAccountStatus.DEACTIVATED) {
      throw new ForbiddenException(
        'Only voluntarily DEACTIVATED vendor accounts can be reactivated by the vendor.',
      );
    }

    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.vendorAccount.update({
        where: { id: account.id },
        data: {
          status: VendorAccountStatus.APPROVED,
          reactivatedAt: new Date(),
        },
      });

      await tx.vendorAccountStatusHistory.create({
        data: {
          vendorAccountId: account.id,
          previousStatus: account.status,
          newStatus: VendorAccountStatus.APPROVED,
          reason: reason || 'Reactivated by vendor',
          actorUserId: user.id,
        },
      });

      await tx.auditLog.create({
        data: {
          actorId: user.id,
          actorType: ActorType.USER,
          action: 'vendor.account.reactivate',
          resourceType: 'VendorAccount',
          resourceId: account.id,
          changes: { reason },
        },
      });

      return updated;
    });
  }

  async adminTransitionStatus(
    vendorAccountId: string,
    targetStatus: VendorAccountStatus,
    adminUser: AuthenticatedOrgUser,
    reason?: string,
  ) {
    const account = await this.prisma.vendorAccount.findUnique({
      where: { id: vendorAccountId },
    });
    if (!account) {
      throw new NotFoundException('VendorAccount not found.');
    }

    const allowedTargets = VALID_ADMIN_TRANSITIONS[account.status] || [];
    if (!allowedTargets.includes(targetStatus)) {
      throw new BadRequestException(
        `Invalid status transition from ${account.status} to ${targetStatus}.`,
      );
    }

    const now = new Date();
    const updateData: Prisma.VendorAccountUpdateInput = {
      status: targetStatus,
    };
    if (targetStatus === VendorAccountStatus.APPROVED) {
      if (
        account.status === VendorAccountStatus.SUSPENDED ||
        account.status === VendorAccountStatus.DEACTIVATED
      ) {
        updateData.reactivatedAt = now;
      } else {
        updateData.verifiedAt = now;
      }
    } else if (targetStatus === VendorAccountStatus.REJECTED) {
      updateData.rejectedAt = now;
      updateData.rejectedReason = reason || null;
    } else if (targetStatus === VendorAccountStatus.SUSPENDED) {
      updateData.suspendedAt = now;
      updateData.suspendedReason = reason || null;
    }

    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.vendorAccount.update({
        where: { id: vendorAccountId },
        data: updateData,
      });

      await tx.vendorAccountStatusHistory.create({
        data: {
          vendorAccountId,
          previousStatus: account.status,
          newStatus: targetStatus,
          reason: reason || null,
          actorUserId: adminUser.id,
        },
      });

      await tx.auditLog.create({
        data: {
          actorId: adminUser.id,
          actorType: ActorType.USER,
          action: `vendor.account.admin_${targetStatus.toLowerCase()}`,
          resourceType: 'VendorAccount',
          resourceId: vendorAccountId,
          changes: {
            previousStatus: account.status,
            newStatus: targetStatus,
            reason,
          },
        },
      });

      return updated;
    });
  }

  async adminListVendors(
    status?: VendorAccountStatus,
    page = 1,
    limit = 20,
  ) {
    const safePage = Math.max(1, page);
    const safeLimit = Math.min(100, Math.max(1, limit));
    const where: Prisma.VendorAccountWhereInput = status ? { status } : {};

    const [items, total] = await Promise.all([
      this.prisma.vendorAccount.findMany({
        where,
        skip: (safePage - 1) * safeLimit,
        take: safeLimit,
        orderBy: { createdAt: 'desc' },
        include: {
          organization: {
            select: {
              id: true,
              name: true,
              abn: true,
              status: true,
              profileCompletion: true,
            },
          },
          _count: { select: { profiles: true } },
        },
      }),
      this.prisma.vendorAccount.count({ where }),
    ]);

    return {
      items,
      pagination: {
        page: safePage,
        limit: safeLimit,
        total,
        totalPages: Math.ceil(total / safeLimit),
      },
    };
  }

  async adminGetVendor(vendorAccountId: string) {
    const account = await this.prisma.vendorAccount.findUnique({
      where: { id: vendorAccountId },
      include: {
        organization: {
          select: {
            id: true,
            name: true,
            abn: true,
            status: true,
            profileCompletion: true,
          },
        },
        profiles: {
          where: { deletedAt: null },
          include: {
            categories: { include: { category: true } },
            locations: true,
          },
        },
        statusHistory: { orderBy: { createdAt: 'desc' } },
      },
    });
    if (!account) {
      throw new NotFoundException('VendorAccount not found.');
    }
    return account;
  }
}
