import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import * as bcrypt from 'bcrypt';
import { createHash, randomBytes, randomInt } from 'crypto';
import {
  AccountStatus,
  ActorType,
  OrgStatus,
  OrgType,
  Prisma,
  UserRole,
  VendorAccountStatus,
  VendorFulfilmentType,
  VendorInvitationStatus,
} from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { NodemailerProvider } from '../../email/providers/nodemailer.provider';
import {
  AdminCreateVendorWithInviteDto,
  PublicAcceptVendorInvitationDto,
  PublicVendorRegisterDto,
} from '../dto/vendor-onboarding.dto';
import { AuthenticatedOrgUser } from './vendor-onboarding.service';

@Injectable()
export class VendorRegistrationService {
  private readonly logger = new Logger(VendorRegistrationService.name);

  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly mailerProvider?: NodemailerProvider,
  ) {}

  private hashToken(rawToken: string): string {
    return createHash('sha256').update(rawToken).digest('hex');
  }

  private normalizeAbn(abn?: string): string | null {
    if (!abn) return null;
    const cleaned = abn.replace(/\s+/g, '').trim();
    return cleaned.length > 0 ? cleaned : null;
  }

  private slugify(value: string): string {
    const base = value
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 80);
    return `${base || 'vendor'}-${randomBytes(3).toString('hex')}`;
  }

  private splitFullName(fullName: string): { firstName: string; lastName: string } {
    const parts = fullName.trim().split(/\s+/).filter(Boolean);
    return {
      firstName: parts[0] || 'Vendor',
      lastName: parts.slice(1).join(' ') || 'Partner',
    };
  }

  private async verifyTurnstileTokenIfProvided(token?: string): Promise<void> {
    const secret = process.env.TURNSTILE_SECRET_KEY;
    if (!secret || !token || process.env.NODE_ENV === 'test') return;
    try {
      const res = await fetch(
        'https://challenges.cloudflare.com/turnstile/v0/siteverify',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({ secret, response: token }),
        },
      );
      const data = (await res.json().catch(() => ({}))) as { success?: boolean };
      if (!data.success) {
        throw new BadRequestException(
          'Security verification failed. Please complete the challenge and try again.',
        );
      }
    } catch (err) {
      if (err instanceof BadRequestException) throw err;
      this.logger.warn(`Turnstile check failed: ${(err as Error)?.message}`);
    }
  }

  private getBusinessPortalBaseUrl(): string {
    return (
      process.env.BUSINESS_PORTAL_URL ||
      process.env.FRONTEND_URL ||
      'http://localhost:3000'
    ).replace(/\/+$/, '');
  }

  async publicSelfRegister(dto: PublicVendorRegisterDto) {
    if (!dto.acceptedTerms) {
      throw new BadRequestException(
        'You must accept the Terms of Service and Privacy Policy to register.',
      );
    }

    await this.verifyTurnstileTokenIfProvided(dto.turnstileToken);

    const loginEmail = dto.email.trim().toLowerCase();
    const businessEmail = dto.businessEmail.trim().toLowerCase();
    const normalizedAbn = this.normalizeAbn(dto.abn);
    const displayName = (dto.tradingName?.trim() || dto.legalName.trim());

    const existingUser = await this.prisma.user.findUnique({
      where: { email: loginEmail },
      select: { id: true },
    });
    if (existingUser) {
      throw new ConflictException(
        'An account with this email address already exists. Please sign in instead.',
      );
    }

    if (normalizedAbn) {
      const existingOrg = await this.prisma.organization.findFirst({
        where: { abn: normalizedAbn, deletedAt: null },
        select: { id: true },
      });
      if (existingOrg) {
        throw new ConflictException(
          'An organization with this ABN is already registered on Jesmond. Contact support if you need access to an existing business.',
        );
      }
    }

    if (dto.categoryIds && dto.categoryIds.length > 0) {
      const foundCategories = await this.prisma.vendorCategory.findMany({
        where: { id: { in: dto.categoryIds }, isActive: true },
        select: { id: true },
      });
      if (foundCategories.length !== dto.categoryIds.length) {
        throw new BadRequestException(
          'One or more selected vendor categories are invalid or inactive.',
        );
      }
    }

    const hashedPassword = await bcrypt.hash(dto.password, 10);
    const otp = String(randomInt(100000, 999999));
    const otpHash = await bcrypt.hash(otp, 10);
    const otpExpiresAt = new Date(Date.now() + 10 * 60 * 1000);
    const { firstName, lastName } = this.splitFullName(dto.contactName);
    const profileSlug = this.slugify(displayName);
    const locationLine = [dto.address, dto.suburb, dto.city, dto.state, dto.postcode]
      .filter((v) => v && v.trim().length > 0)
      .join(', ');

    try {
      const result = await this.prisma.$transaction(async (tx) => {
        const organization = await tx.organization.create({
          data: {
            name: displayName,
            type: OrgType.RETAIL,
            businessCategory: dto.businessCategory,
            status: OrgStatus.PENDING,
            isPubliclyVisible: false,
            abn: normalizedAbn,
            settings: {
              registrationSource: 'VENDOR_SELF_REGISTER',
              legalName: dto.legalName.trim(),
              tradingName: dto.tradingName?.trim() || null,
              businessEmail,
              businessPhone: dto.businessPhone.trim(),
              website: dto.website?.trim() || null,
              primaryContact: {
                name: dto.contactName.trim(),
                email: (dto.contactEmail || loginEmail).trim().toLowerCase(),
                phone: (dto.contactPhone || dto.businessPhone).trim(),
                role: dto.contactRole?.trim() || 'Primary Contact',
              },
              location: {
                country: dto.country?.trim() || 'Australia',
                state: dto.state?.trim() || null,
                city: dto.city?.trim() || null,
                suburb: dto.suburb?.trim() || null,
                address: dto.address.trim(),
                postcode: dto.postcode?.trim() || null,
              },
            },
          },
        });

        const user = await tx.user.create({
          data: {
            email: loginEmail,
            password: hashedPassword,
            firstName,
            lastName,
            countryCode: dto.countryCode || '+61',
            phone: (dto.contactPhone || dto.businessPhone).trim(),
            role: UserRole.ORG_STAFF,
            accountStatus: AccountStatus.PENDING_VERIFICATION,
            emailVerified: false,
            emailVerificationToken: otpHash,
            emailVerificationExpiresAt: otpExpiresAt,
            emailOtpLastSentAt: new Date(),
            emailOtpAttempts: 0,
          },
        });

        await tx.orgStaff.create({
          data: {
            userId: user.id,
            organizationId: organization.id,
            role: UserRole.ADMIN,
            permissions: ['*'],
          },
        });

        const vendorAccount = await tx.vendorAccount.create({
          data: {
            organizationId: organization.id,
            status: VendorAccountStatus.PENDING_ONBOARDING,
            allowFirstOrderWithoutRelationship: true,
            showExternalContactDetails: false,
          },
        });

        await tx.vendorAccountStatusHistory.create({
          data: {
            vendorAccountId: vendorAccount.id,
            previousStatus: null,
            newStatus: VendorAccountStatus.PENDING_ONBOARDING,
            reason: 'Public vendor self-registration',
            actorUserId: user.id,
          },
        });

        const profile = await tx.vendorBusinessProfile.create({
          data: {
            vendorAccountId: vendorAccount.id,
            name: displayName,
            slug: profileSlug,
            description: dto.description?.trim() || null,
            fulfilmentOptions:
              dto.fulfilmentOptions && dto.fulfilmentOptions.length > 0
                ? dto.fulfilmentOptions
                : [VendorFulfilmentType.VENDOR_DELIVERY],
            isActive: true,
          },
        });

        if (dto.categoryIds && dto.categoryIds.length > 0) {
          await tx.vendorProfileCategory.createMany({
            data: dto.categoryIds.map((categoryId) => ({
              profileId: profile.id,
              categoryId,
            })),
            skipDuplicates: true,
          });
        }

        await tx.vendorLocation.create({
          data: {
            profileId: profile.id,
            name: 'Primary Location',
            address: locationLine || dto.address.trim(),
            postcode: dto.postcode?.trim() || null,
            isPrimary: true,
            isActive: true,
          },
        });

        await tx.auditLog.create({
          data: {
            actorId: user.id,
            actorType: ActorType.USER,
            action: 'vendor.public.self_register',
            resourceType: 'VendorAccount',
            resourceId: vendorAccount.id,
            changes: {
              organizationId: organization.id,
              profileId: profile.id,
              businessCategory: dto.businessCategory,
              status: vendorAccount.status,
              orgStatus: organization.status,
            },
          },
        });

        return {
          organization: {
            id: organization.id,
            name: organization.name,
            status: organization.status,
            businessCategory: organization.businessCategory,
          },
          user: {
            id: user.id,
            email: user.email,
            emailVerified: user.emailVerified,
          },
          vendorAccount: {
            id: vendorAccount.id,
            status: vendorAccount.status,
          },
          profile: {
            id: profile.id,
            name: profile.name,
            slug: profile.slug,
          },
        };
      });

      if (this.mailerProvider) {
        await this.mailerProvider
          .sendMail({
            to: loginEmail,
            subject: 'Verify your Jesmond Vendor account',
            text: `Welcome to Jesmond Business. Thanks for registering ${displayName}. Your verification code is ${otp}. It expires in 10 minutes.`,
            html: `<div style="font-family:sans-serif;max-width:560px;margin:auto">
              <h2>Welcome to Jesmond Business</h2>
              <p>Thanks for registering <strong>${displayName}</strong> as a Vendor.</p>
              <p>Your verification code is:</p>
              <p style="font-size:28px;font-weight:bold;letter-spacing:4px">${otp}</p>
              <p>This code expires in 10 minutes. Once verified, sign in to complete your verification documents and submit your business for review.</p>
            </div>`,
          })
          .catch((err) => {
            this.logger.warn(
              `Failed to send vendor verification OTP email: ${(err as Error)?.message}`,
            );
          });
      }

      return {
        ...result,
        verificationRequired: true,
        message:
          'Vendor account registered. Please verify your email address and sign in to complete onboarding and verification.',
      };
    } catch (err) {
      if (
        err instanceof Prisma.PrismaClientKnownRequestError &&
        err.code === 'P2002'
      ) {
        throw new ConflictException(
          'An account or organization with this email or ABN already exists.',
        );
      }
      throw err;
    }
  }

  async adminCreateVendorWithInvite(
    adminUser: AuthenticatedOrgUser,
    dto: AdminCreateVendorWithInviteDto,
  ) {
    const inviteEmail = dto.businessEmail.trim().toLowerCase();
    const normalizedAbn = this.normalizeAbn(dto.abn);
    const displayName = dto.tradingName?.trim() || dto.legalName.trim();

    const existingUser = await this.prisma.user.findUnique({
      where: { email: inviteEmail },
      select: { id: true },
    });
    if (existingUser) {
      throw new ConflictException(
        'A user account with this email already exists.',
      );
    }

    if (normalizedAbn) {
      const existingOrg = await this.prisma.organization.findFirst({
        where: { abn: normalizedAbn, deletedAt: null },
        select: { id: true },
      });
      if (existingOrg) {
        throw new ConflictException(
          'An organization with this ABN is already registered.',
        );
      }
    }

    const rawToken = randomBytes(32).toString('hex');
    const tokenHash = this.hashToken(rawToken);
    const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
    const profileSlug = this.slugify(displayName);
    const locationLine = [dto.address, dto.city, dto.state, dto.postcode]
      .filter((v) => v && v.trim().length > 0)
      .join(', ');

    try {
      const result = await this.prisma.$transaction(async (tx) => {
        const organization = await tx.organization.create({
          data: {
            name: displayName,
            type: OrgType.RETAIL,
            businessCategory: dto.businessCategory,
            status: OrgStatus.PENDING,
            isPubliclyVisible: false,
            abn: normalizedAbn,
            settings: {
              registrationSource: 'ADMIN_INVITE',
              legalName: dto.legalName.trim(),
              tradingName: dto.tradingName?.trim() || null,
              businessEmail: inviteEmail,
              businessPhone: dto.phone?.trim() || null,
              website: dto.website?.trim() || null,
              primaryContact: {
                name: dto.contactName.trim(),
                email: inviteEmail,
                phone: dto.phone?.trim() || null,
              },
              location: {
                country: dto.country?.trim() || 'Australia',
                state: dto.state?.trim() || null,
                city: dto.city?.trim() || null,
                address: dto.address?.trim() || null,
                postcode: dto.postcode?.trim() || null,
              },
            },
          },
        });

        const vendorAccount = await tx.vendorAccount.create({
          data: {
            organizationId: organization.id,
            status: VendorAccountStatus.PENDING_ONBOARDING,
            allowFirstOrderWithoutRelationship: true,
            showExternalContactDetails: false,
          },
        });

        await tx.vendorAccountStatusHistory.create({
          data: {
            vendorAccountId: vendorAccount.id,
            previousStatus: null,
            newStatus: VendorAccountStatus.PENDING_ONBOARDING,
            reason: `Admin-created vendor account with invitation (${adminUser.email})`,
            actorUserId: adminUser.id,
          },
        });

        const profile = await tx.vendorBusinessProfile.create({
          data: {
            vendorAccountId: vendorAccount.id,
            name: displayName,
            slug: profileSlug,
            description: dto.description?.trim() || null,
            fulfilmentOptions: [VendorFulfilmentType.VENDOR_DELIVERY],
            isActive: true,
          },
        });

        if (locationLine) {
          await tx.vendorLocation.create({
            data: {
              profileId: profile.id,
              name: 'Primary Location',
              address: locationLine,
              postcode: dto.postcode?.trim() || null,
              isPrimary: true,
              isActive: true,
            },
          });
        }

        const invitation = await tx.vendorInvitation.create({
          data: {
            email: inviteEmail,
            organizationName: displayName,
            invitedByOrgId: adminUser.organizationId || null,
            invitedByUserId: adminUser.id,
            tokenHash,
            status: VendorInvitationStatus.PENDING,
            expiresAt,
            acceptedOrgId: organization.id,
          },
        });

        await tx.auditLog.create({
          data: {
            actorId: adminUser.id,
            actorType: ActorType.USER,
            action: 'vendor.admin.create_with_invite',
            resourceType: 'VendorAccount',
            resourceId: vendorAccount.id,
            changes: {
              organizationId: organization.id,
              profileId: profile.id,
              invitationId: invitation.id,
              inviteEmail,
              businessCategory: dto.businessCategory,
              status: vendorAccount.status,
              orgStatus: organization.status,
            },
          },
        });

        return { organization, vendorAccount, profile, invitation };
      });

      const inviteUrl = `${this.getBusinessPortalBaseUrl()}/register/vendor/invite?token=${rawToken}`;

      let emailSent = false;
      if (this.mailerProvider) {
        const mailRes = await this.mailerProvider
          .sendMail({
            to: inviteEmail,
            subject: `You're invited to join Jesmond as a Vendor — ${displayName}`,
            text: `Hello ${dto.contactName.trim()}, an administrator has created a Vendor account for ${displayName} on Jesmond. Complete your setup here: ${inviteUrl} (expires ${expiresAt.toUTCString()}).`,
            html: `<div style="font-family:sans-serif;max-width:560px;margin:auto">
              <h2>Welcome to Jesmond Business</h2>
              <p>Hello ${dto.contactName.trim()},</p>
              <p>An administrator has created a Vendor account for <strong>${displayName}</strong> on Jesmond.</p>
              <p>Click the secure link below to set your password and complete onboarding:</p>
              <p><a href="${inviteUrl}" style="display:inline-block;padding:12px 20px;background:#4F46E5;color:#fff;text-decoration:none;border-radius:8px;font-weight:bold">Complete Vendor Setup</a></p>
              <p style="font-size:12px;color:#666">This link expires on ${expiresAt.toUTCString()}. Your account will remain pending until verification is completed.</p>
            </div>`,
          })
          .catch((err) => {
            this.logger.warn(
              `Failed to send vendor invitation email: ${(err as Error)?.message}`,
            );
            return null;
          });
        emailSent = Boolean(mailRes?.success);
      }

      return {
        organization: {
          id: result.organization.id,
          name: result.organization.name,
          status: result.organization.status,
          businessCategory: result.organization.businessCategory,
        },
        vendorAccount: {
          id: result.vendorAccount.id,
          status: result.vendorAccount.status,
        },
        profile: {
          id: result.profile.id,
          name: result.profile.name,
          slug: result.profile.slug,
        },
        invitation: {
          id: result.invitation.id,
          email: result.invitation.email,
          status: result.invitation.status,
          expiresAt: result.invitation.expiresAt,
          emailSent,
        },
        inviteUrl,
      };
    } catch (err) {
      if (
        err instanceof Prisma.PrismaClientKnownRequestError &&
        err.code === 'P2002'
      ) {
        throw new ConflictException(
          'An organization or invitation with this email or ABN already exists.',
        );
      }
      throw err;
    }
  }

  async inspectPublicInvitation(rawToken: string) {
    if (!rawToken || rawToken.trim().length < 16) {
      throw new BadRequestException('Invalid invitation token.');
    }
    const tokenHash = this.hashToken(rawToken.trim());
    const invitation = await this.prisma.vendorInvitation.findUnique({
      where: { tokenHash },
      select: {
        id: true,
        email: true,
        organizationName: true,
        status: true,
        expiresAt: true,
      },
    });
    if (!invitation) {
      throw new NotFoundException('Invitation not found.');
    }
    if (invitation.status !== VendorInvitationStatus.PENDING) {
      throw new BadRequestException(
        `This invitation has already been ${invitation.status.toLowerCase()}.`,
      );
    }
    if (invitation.expiresAt < new Date()) {
      throw new BadRequestException('This invitation link has expired.');
    }
    return invitation;
  }

  async acceptPublicInvitation(dto: PublicAcceptVendorInvitationDto) {
    if (!dto.acceptedTerms) {
      throw new BadRequestException(
        'You must accept the Terms of Service and Privacy Policy.',
      );
    }

    const tokenHash = this.hashToken(dto.token.trim());
    const invitation = await this.prisma.vendorInvitation.findUnique({
      where: { tokenHash },
    });
    if (!invitation) {
      throw new NotFoundException('Invitation not found.');
    }
    if (invitation.status !== VendorInvitationStatus.PENDING) {
      throw new BadRequestException(
        `This invitation has already been ${invitation.status.toLowerCase()}.`,
      );
    }
    if (invitation.expiresAt < new Date()) {
      throw new BadRequestException('This invitation link has expired.');
    }
    if (!invitation.acceptedOrgId) {
      throw new BadRequestException(
        'This invitation is not linked to a pre-created vendor organization.',
      );
    }

    const existingUser = await this.prisma.user.findUnique({
      where: { email: invitation.email.toLowerCase() },
      select: { id: true },
    });
    if (existingUser) {
      throw new ConflictException(
        'An account with this email already exists. Please sign in.',
      );
    }

    const hashedPassword = await bcrypt.hash(dto.password, 10);
    const { firstName, lastName } = this.splitFullName(dto.fullName);

    const accepted = await this.prisma.$transaction(async (tx) => {
      const user = await tx.user.create({
        data: {
          email: invitation.email.toLowerCase(),
          password: hashedPassword,
          firstName,
          lastName,
          countryCode: '+61',
          phone: dto.phone?.trim() || null,
          role: UserRole.ORG_STAFF,
          accountStatus: AccountStatus.ACTIVE,
          emailVerified: true,
        },
      });

      await tx.orgStaff.create({
        data: {
          userId: user.id,
          organizationId: invitation.acceptedOrgId!,
          role: UserRole.ADMIN,
          permissions: ['*'],
        },
      });

      await tx.vendorInvitation.update({
        where: { id: invitation.id },
        data: {
          status: VendorInvitationStatus.ACCEPTED,
          acceptedAt: new Date(),
        },
      });

      await tx.auditLog.create({
        data: {
          actorId: user.id,
          actorType: ActorType.USER,
          action: 'vendor.invitation.accept_setup',
          resourceType: 'VendorInvitation',
          resourceId: invitation.id,
          changes: {
            organizationId: invitation.acceptedOrgId,
            email: user.email,
          },
        },
      });

      return {
        userId: user.id,
        email: user.email,
        organizationId: invitation.acceptedOrgId,
        organizationName: invitation.organizationName,
      };
    });

    return {
      ...accepted,
      message:
        'Your Vendor account is ready. Please sign in to complete verification documents and submit your business for review.',
    };
  }
}
