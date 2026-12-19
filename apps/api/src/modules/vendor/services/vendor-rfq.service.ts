import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import {
  ActorType,
  BusinessCategory,
  Prisma,
  VendorAccountStatus,
  VendorQuotationStatus,
  VendorRfqRecipientStatus,
  VendorRfqStatus,
} from '@prisma/client';
import { randomBytes } from 'crypto';
import { BuyerAccessContext } from '../../buyer/services/buyer-access.service';
import { assertBuyerRfqBranchAccess } from '../guards/buyer-rfq-branch.guard';
import {
  isBusinessRestricted,
  VendorAccessContext,
} from '../guards/vendor-permission.guard';
import { PrismaService } from '../../prisma/prisma.service';
import { StorageService } from '../../properties/core/storage.service';
import {
  AddRfqRecipientsDto,
  CancelVendorRfqDto,
  CreateRfqItemDto,
  CreateRfqRecipientDto,
  CreateVendorRfqDto,
  DeclineRfqInvitationDto,
  ListVendorRfqsQueryDto,
  UpdateRfqItemDto,
  UpdateVendorRfqDto,
} from '../dto/vendor-rfq.dto';
import { AuthenticatedOrgUser } from './vendor-onboarding.service';
import { VendorAccessService } from './vendor-access.service';
import { VendorEntitlementService } from './vendor-entitlement.service';
import { VendorNotificationsService } from './vendor-notifications.service';

@Injectable()
export class VendorRfqService {
  private readonly logger = new Logger(VendorRfqService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly accessService: VendorAccessService,
    private readonly vendorNotifications: VendorNotificationsService,
    @Optional() private readonly entitlementService?: VendorEntitlementService,
  ) {}

  private parsePagination(page?: string, limit?: string) {
    const parsedPage = page ? Number.parseInt(page, 10) : 1;
    const parsedLimit = limit ? Number.parseInt(limit, 10) : 20;
    const safePage =
      Number.isFinite(parsedPage) && parsedPage >= 1 ? parsedPage : 1;
    const safeLimit =
      Number.isFinite(parsedLimit) && parsedLimit >= 1
        ? Math.min(100, parsedLimit)
        : 20;
    return { safePage, safeLimit };
  }

  private generateRfqNumber(): string {
    const datePart = new Date().toISOString().slice(0, 10).replace(/-/g, '');
    const randPart = randomBytes(3).toString('hex').toUpperCase();
    return `RFQ-${datePart}-${randPart}`;
  }

  private async assertBuyerOrgEligible(buyerOrgId: string) {
    const buyerOrg = await this.prisma.organization.findUnique({
      where: { id: buyerOrgId },
      select: { id: true, name: true, businessCategory: true, deletedAt: true },
    });
    if (!buyerOrg || buyerOrg.deletedAt) {
      throw new NotFoundException('Buyer organization not found.');
    }
    if (buyerOrg.businessCategory === BusinessCategory.RENTALS) {
      throw new ForbiddenException(
        'Property/accommodation listing providers are excluded from vendor procurement.',
      );
    }
    return buyerOrg;
  }

  private async validateRecipientsForTx(
    tx: Prisma.TransactionClient,
    buyerOrgId: string,
    recipients: CreateRfqRecipientDto[],
  ) {
    const validated: Array<{
      vendorAccountId: string;
      vendorOrgId: string;
      profileId: string;
      locationId: string | null;
    }> = [];

    for (const r of recipients) {
      const va = await tx.vendorAccount.findUnique({
        where: { id: r.vendorAccountId },
        include: {
          organization: {
            select: { id: true, businessCategory: true, deletedAt: true },
          },
        },
      });
      if (!va || va.organization.deletedAt) {
        throw new NotFoundException(
          `Vendor account ${r.vendorAccountId} not found.`,
        );
      }
      if (va.organization.businessCategory === BusinessCategory.RENTALS) {
        throw new ForbiddenException(
          'Property/accommodation listing providers cannot be invited to RFQs.',
        );
      }
      if (va.organizationId === buyerOrgId) {
        throw new BadRequestException(
          'An organization cannot invite itself to an RFQ.',
        );
      }
      if (va.status !== VendorAccountStatus.APPROVED) {
        throw new ForbiddenException(
          `Vendor account ${r.vendorAccountId} must be APPROVED to receive RFQs.`,
        );
      }
      if (this.entitlementService) {
        await this.entitlementService.assertVendorCanAcceptNewBuyerRequests(
          va.organizationId,
        );
      }

      const profile = await tx.vendorBusinessProfile.findFirst({
        where: {
          id: r.profileId,
          vendorAccountId: va.id,
          isActive: true,
          deletedAt: null,
        },
      });
      if (!profile) {
        throw new NotFoundException(
          `Active vendor business profile ${r.profileId} not found for vendor ${r.vendorAccountId}.`,
        );
      }

      if (r.locationId) {
        const loc = await tx.vendorLocation.findFirst({
          where: { id: r.locationId, profileId: profile.id, isActive: true },
        });
        if (!loc) {
          throw new BadRequestException(
            `Active location ${r.locationId} not found for profile ${r.profileId}.`,
          );
        }
      }

      validated.push({
        vendorAccountId: va.id,
        vendorOrgId: va.organizationId,
        profileId: profile.id,
        locationId: r.locationId ?? null,
      });
    }

    return validated;
  }

  async syncLazyExpiry(rfqId: string): Promise<void> {
    const rfq = await this.prisma.vendorRfq.findUnique({
      where: { id: rfqId },
      select: { id: true, status: true, expiresAt: true },
    });
    if (
      rfq &&
      rfq.expiresAt &&
      rfq.expiresAt.getTime() <= Date.now() &&
      (rfq.status === VendorRfqStatus.OPEN ||
        rfq.status === VendorRfqStatus.QUOTED)
    ) {
      await this.prisma.$transaction(async (tx) => {
        await tx.vendorRfq.updateMany({
          where: {
            id: rfqId,
            status: { in: [VendorRfqStatus.OPEN, VendorRfqStatus.QUOTED] },
          },
          data: { status: VendorRfqStatus.EXPIRED },
        });
        await tx.vendorRfqRecipient.updateMany({
          where: {
            rfqId,
            status: {
              in: [
                VendorRfqRecipientStatus.INVITED,
                VendorRfqRecipientStatus.VIEWED,
                VendorRfqRecipientStatus.ACCEPTED_TO_QUOTE,
              ],
            },
          },
          data: { status: VendorRfqRecipientStatus.EXPIRED },
        });
        await tx.vendorQuotation.updateMany({
          where: {
            rfqId,
            status: {
              in: [
                VendorQuotationStatus.DRAFT,
                VendorQuotationStatus.SUBMITTED,
                VendorQuotationStatus.VIEWED,
              ],
            },
          },
          data: { status: VendorQuotationStatus.EXPIRED },
        });
      });
    }
  }

  async createRfq(user: AuthenticatedOrgUser, dto: CreateVendorRfqDto) {
    if (dto.currency && dto.currency.trim().toUpperCase() !== 'AUD') throw new BadRequestException('RFQs support AUD only.');
    if (!user?.organizationId) {
      throw new ForbiddenException('Organization context is required.');
    }
    const buyerOrg = await this.assertBuyerOrgEligible(user.organizationId);

    const expiresAt = dto.expiresAt ? new Date(dto.expiresAt) : null;
    if (expiresAt && expiresAt.getTime() <= Date.now()) {
      throw new BadRequestException('expiresAt must be in the future.');
    }
    const requiredByDate = dto.requiredByDate
      ? new Date(dto.requiredByDate)
      : null;

    const publish = Boolean(dto.publishImmediately);
    if (publish) {
      if (!dto.items || dto.items.length === 0) {
        throw new BadRequestException(
          'Cannot publish an RFQ without at least one item.',
        );
      }
      if (!dto.recipients || dto.recipients.length === 0) {
        throw new BadRequestException(
          'Cannot publish an RFQ without at least one vendor recipient.',
        );
      }
    }

    const { created, vendorOrgIds } = await this.prisma.$transaction(
      async (tx) => {
        if (dto.buyerBranchId) {
          const branch = await tx.retailBranch.findFirst({ where: { id: dto.buyerBranchId, organizationId: buyerOrg.id, isActive: true }, select: { id: true } });
          if (!branch) throw new ForbiddenException('Active buyer branch not found in this organization.');
        }
        const recipientsData = dto.recipients?.length
          ? await this.validateRecipientsForTx(
              tx,
              buyerOrg.id,
              dto.recipients,
            )
          : [];

        const initialStatus = publish
          ? VendorRfqStatus.OPEN
          : VendorRfqStatus.DRAFT;

        const rfq = await tx.vendorRfq.create({
          data: {
            rfqNumber: this.generateRfqNumber(),
            buyerOrganizationId: buyerOrg.id,
            buyerBranchId: dto.buyerBranchId ?? null,
            title: dto.title.trim(),
            description: dto.description?.trim() ?? null,
            deliveryNotes: dto.deliveryNotes?.trim() ?? null,
            deliveryPostcode: dto.deliveryPostcode?.trim() ?? null,
            requiredByDate,
            currency: (dto.currency || 'AUD').trim().toUpperCase(),
            status: initialStatus,
            expiresAt,
            publishedAt: publish ? new Date() : null,
            createdByUserId: user.id,
            ...(dto.items?.length
              ? {
                  items: {
                    create: dto.items.map((it, idx) => ({
                      title: it.title.trim(),
                      description: it.description?.trim() ?? null,
                      specifications: it.specifications?.trim() ?? null,
                      quantity: it.quantity,
                      unitOfMeasure: it.unitOfMeasure?.trim() || 'UNIT',
                      referenceOfferingId: it.referenceOfferingId ?? null,
                      displayOrder: it.displayOrder ?? idx + 1,
                    })),
                  },
                }
              : {}),
            ...(recipientsData.length
              ? {
                  recipients: {
                    create: recipientsData.map((r) => ({
                      vendorAccountId: r.vendorAccountId,
                      profileId: r.profileId,
                      locationId: r.locationId,
                      status: VendorRfqRecipientStatus.INVITED,
                    })),
                  },
                }
              : {}),
          },
          include: {
            items: { orderBy: { displayOrder: 'asc' } },
            recipients: true,
          },
        });

        await tx.vendorRfqStatusHistory.create({
          data: {
            rfqId: rfq.id,
            previousStatus: null,
            newStatus: initialStatus,
            reason: publish
              ? 'Buyer created and published RFQ'
              : 'Buyer created draft RFQ',
            actorUserId: user.id,
          },
        });

        await tx.auditLog.create({
          data: {
            actorId: user.id,
            actorType: ActorType.USER,
            action: publish ? 'vendor.rfq.published' : 'vendor.rfq.created',
            resourceType: 'VendorRfq',
            resourceId: rfq.id,
            changes: {
              rfqNumber: rfq.rfqNumber,
              status: initialStatus,
              recipientCount: recipientsData.length,
            },
          },
        });

        return {
          created: rfq,
          vendorOrgIds: Array.from(
            new Set(recipientsData.map((r) => r.vendorOrgId)),
          ),
        };
      },
    );

    if (publish && vendorOrgIds.length > 0) {
      await Promise.allSettled(
        vendorOrgIds.map((vendorOrgId) =>
          this.vendorNotifications.notifyOrganizationAdmins({
            organizationId: vendorOrgId,
            type: 'VENDOR_RFQ_INVITATION',
            title: `New RFQ Invitation: ${created.rfqNumber}`,
            body: `${buyerOrg.name} invited your vendor profile to quote on "${created.title}".`,
            actionUrl: `/vendor/rfqs/${created.id}`,
            metadata: { rfqId: created.id, rfqNumber: created.rfqNumber },
            idempotencyPrefix: `vendor-rfq-invite:${created.id}:${vendorOrgId}`,
          }),
        ),
      );
    }

    return created;
  }

  private async assertBuyerOwnsRfq(buyerOrgId: string, rfqId: string) {
    await this.syncLazyExpiry(rfqId);
    const rfq = await this.prisma.vendorRfq.findUnique({
      where: { id: rfqId },
      include: {
        items: { orderBy: { displayOrder: 'asc' } },
        buyerBranch: { select: { id: true, name: true } },
        attachments: { orderBy: { createdAt: 'asc' } },
        recipients: {
          include: {
            vendorAccount: {
              select: {
                id: true,
                organization: { select: { id: true, name: true } },
              },
            },
            profile: { select: { id: true, name: true, slug: true } },
            location: { select: { id: true, name: true } },
          },
        },
        statusHistory: { orderBy: { createdAt: 'desc' } },
      },
    });
    if (!rfq) {
      throw new NotFoundException('RFQ not found.');
    }
    if (rfq.buyerOrganizationId !== buyerOrgId) {
      throw new ForbiddenException('You do not have access to this RFQ.');
    }
    return rfq;
  }

  async updateDraftRfq(
    user: AuthenticatedOrgUser,
    rfqId: string,
    dto: UpdateVendorRfqDto,
  ) {
    if (dto.currency && dto.currency.trim().toUpperCase() !== 'AUD') throw new BadRequestException('RFQs support AUD only.');
    if (!user?.organizationId) {
      throw new ForbiddenException('Organization context is required.');
    }
    const rfq = await this.assertBuyerOwnsRfq(user.organizationId, rfqId);
    if (rfq.status !== VendorRfqStatus.DRAFT) {
      throw new BadRequestException('Only DRAFT RFQs can be edited.');
    }
    const expiresAt =
      dto.expiresAt === null
        ? null
        : dto.expiresAt
          ? new Date(dto.expiresAt)
          : undefined;
    if (expiresAt && expiresAt.getTime() <= Date.now()) {
      throw new BadRequestException('expiresAt must be in the future.');
    }

    return this.prisma.vendorRfq.update({
      where: { id: rfqId },
      data: {
        ...(dto.title !== undefined && { title: dto.title.trim() }),
        ...(dto.description !== undefined && {
          description: dto.description?.trim() ?? null,
        }),
        ...(dto.deliveryNotes !== undefined && {
          deliveryNotes: dto.deliveryNotes?.trim() ?? null,
        }),
        ...(dto.deliveryPostcode !== undefined && {
          deliveryPostcode: dto.deliveryPostcode?.trim() ?? null,
        }),
        ...(dto.requiredByDate !== undefined && {
          requiredByDate: dto.requiredByDate
            ? new Date(dto.requiredByDate)
            : null,
        }),
        ...(dto.currency !== undefined && {
          currency: dto.currency.trim().toUpperCase(),
        }),
        ...(expiresAt !== undefined && { expiresAt }),
      },
    });
  }

  async addRfqItem(
    user: AuthenticatedOrgUser,
    rfqId: string,
    dto: CreateRfqItemDto,
  ) {
    if (!user?.organizationId) {
      throw new ForbiddenException('Organization context is required.');
    }
    const rfq = await this.assertBuyerOwnsRfq(user.organizationId, rfqId);
    if (rfq.status !== VendorRfqStatus.DRAFT) {
      throw new BadRequestException(
        'RFQ items can only be added while RFQ is in DRAFT.',
      );
    }

    const nextOrder =
      dto.displayOrder ??
      (rfq.items.length > 0
        ? Math.max(...rfq.items.map((i) => i.displayOrder)) + 1
        : 1);

    return this.prisma.vendorRfqItem.create({
      data: {
        rfqId,
        title: dto.title.trim(),
        description: dto.description?.trim() ?? null,
        specifications: dto.specifications?.trim() ?? null,
        quantity: dto.quantity,
        unitOfMeasure: dto.unitOfMeasure?.trim() || 'UNIT',
        referenceOfferingId: dto.referenceOfferingId ?? null,
        displayOrder: nextOrder,
      },
    });
  }

  async updateRfqItem(
    user: AuthenticatedOrgUser,
    rfqId: string,
    itemId: string,
    dto: UpdateRfqItemDto,
  ) {
    if (!user?.organizationId) {
      throw new ForbiddenException('Organization context is required.');
    }
    const rfq = await this.assertBuyerOwnsRfq(user.organizationId, rfqId);
    if (rfq.status !== VendorRfqStatus.DRAFT) {
      throw new BadRequestException(
        'RFQ items can only be updated while RFQ is in DRAFT.',
      );
    }
    const item = rfq.items.find((i) => i.id === itemId);
    if (!item) {
      throw new NotFoundException('RFQ item not found.');
    }

    return this.prisma.vendorRfqItem.update({
      where: { id: itemId },
      data: {
        ...(dto.title !== undefined && { title: dto.title.trim() }),
        ...(dto.description !== undefined && {
          description: dto.description?.trim() ?? null,
        }),
        ...(dto.specifications !== undefined && {
          specifications: dto.specifications?.trim() ?? null,
        }),
        ...(dto.quantity !== undefined && { quantity: dto.quantity }),
        ...(dto.unitOfMeasure !== undefined && {
          unitOfMeasure: dto.unitOfMeasure.trim(),
        }),
        ...(dto.referenceOfferingId !== undefined && {
          referenceOfferingId: dto.referenceOfferingId,
        }),
      },
    });
  }

  async removeRfqItem(
    user: AuthenticatedOrgUser,
    rfqId: string,
    itemId: string,
  ) {
    if (!user?.organizationId) {
      throw new ForbiddenException('Organization context is required.');
    }
    const rfq = await this.assertBuyerOwnsRfq(user.organizationId, rfqId);
    if (rfq.status !== VendorRfqStatus.DRAFT) {
      throw new BadRequestException(
        'RFQ items can only be removed while RFQ is in DRAFT.',
      );
    }
    const item = rfq.items.find((i) => i.id === itemId);
    if (!item) {
      throw new NotFoundException('RFQ item not found.');
    }
    await this.prisma.vendorRfqItem.delete({ where: { id: itemId } });
    return { success: true };
  }

  async inviteRecipients(
    user: AuthenticatedOrgUser,
    rfqId: string,
    dto: AddRfqRecipientsDto,
  ) {
    if (!user?.organizationId) {
      throw new ForbiddenException('Organization context is required.');
    }
    const buyerOrg = await this.assertBuyerOrgEligible(user.organizationId);
    const rfq = await this.assertBuyerOwnsRfq(user.organizationId, rfqId);

    if (
      rfq.status !== VendorRfqStatus.DRAFT &&
      rfq.status !== VendorRfqStatus.OPEN &&
      rfq.status !== VendorRfqStatus.QUOTED
    ) {
      throw new BadRequestException(
        `Cannot invite vendors when RFQ status is ${rfq.status}.`,
      );
    }

    let createdRecipients;
    let vendorOrgIds: string[] = [];
    try {
      const res = await this.prisma.$transaction(async (tx) => {
        const validated = await this.validateRecipientsForTx(
          tx,
          buyerOrg.id,
          dto.recipients,
        );
        const createdList = [];
        for (const r of validated) {
          createdList.push(
            await tx.vendorRfqRecipient.create({
              data: {
                rfqId,
                vendorAccountId: r.vendorAccountId,
                profileId: r.profileId,
                locationId: r.locationId,
                status: VendorRfqRecipientStatus.INVITED,
              },
            }),
          );
        }
        return {
          createdList,
          orgIds: Array.from(new Set(validated.map((v) => v.vendorOrgId))),
        };
      });
      createdRecipients = res.createdList;
      vendorOrgIds = res.orgIds;
    } catch (err) {
      if (
        err instanceof Prisma.PrismaClientKnownRequestError &&
        err.code === 'P2002'
      ) {
        throw new ConflictException(
          'One or more vendor profiles are already invited to this RFQ.',
        );
      }
      throw err;
    }

    if (rfq.status !== VendorRfqStatus.DRAFT && vendorOrgIds.length > 0) {
      await Promise.allSettled(
        vendorOrgIds.map((vendorOrgId) =>
          this.vendorNotifications.notifyOrganizationAdmins({
            organizationId: vendorOrgId,
            type: 'VENDOR_RFQ_INVITATION',
            title: `New RFQ Invitation: ${rfq.rfqNumber}`,
            body: `${buyerOrg.name} invited your vendor profile to quote on "${rfq.title}".`,
            actionUrl: `/vendor/rfqs/${rfq.id}`,
            metadata: { rfqId: rfq.id, rfqNumber: rfq.rfqNumber },
            idempotencyPrefix: `vendor-rfq-invite:${rfq.id}:${vendorOrgId}`,
          }),
        ),
      );
    }

    return createdRecipients;
  }

  async publishRfq(user: AuthenticatedOrgUser, rfqId: string) {
    if (!user?.organizationId) {
      throw new ForbiddenException('Organization context is required.');
    }
    const buyerOrg = await this.assertBuyerOrgEligible(user.organizationId);
    const rfq = await this.assertBuyerOwnsRfq(user.organizationId, rfqId);

    if (rfq.status !== VendorRfqStatus.DRAFT) {
      throw new BadRequestException('Only DRAFT RFQs can be published.');
    }
    if (rfq.items.length === 0) {
      throw new BadRequestException(
        'RFQ must contain at least one item before publishing.',
      );
    }
    if (rfq.recipients.length === 0) {
      throw new BadRequestException(
        'RFQ must invite at least one vendor before publishing.',
      );
    }
    if (rfq.expiresAt && rfq.expiresAt.getTime() <= Date.now()) {
      throw new BadRequestException('RFQ expiresAt must be in the future.');
    }

    const updated = await this.prisma.$transaction(async (tx) => {
      const saved = await tx.vendorRfq.update({
        where: { id: rfqId },
        data: {
          status: VendorRfqStatus.OPEN,
          publishedAt: new Date(),
        },
      });
      await tx.vendorRfqStatusHistory.create({
        data: {
          rfqId,
          previousStatus: VendorRfqStatus.DRAFT,
          newStatus: VendorRfqStatus.OPEN,
          reason: 'Buyer published RFQ',
          actorUserId: user.id,
        },
      });
      await tx.auditLog.create({
        data: {
          actorId: user.id,
          actorType: ActorType.USER,
          action: 'vendor.rfq.published',
          resourceType: 'VendorRfq',
          resourceId: rfqId,
          changes: {
            previousStatus: VendorRfqStatus.DRAFT,
            newStatus: VendorRfqStatus.OPEN,
          },
        },
      });
      return saved;
    });

    const vendorOrgIds = Array.from(
      new Set(rfq.recipients.map((r) => r.vendorAccount.organization.id)),
    );
    await Promise.allSettled(
      vendorOrgIds.map((vendorOrgId) =>
        this.vendorNotifications.notifyOrganizationAdmins({
          organizationId: vendorOrgId,
          type: 'VENDOR_RFQ_INVITATION',
          title: `New RFQ Invitation: ${rfq.rfqNumber}`,
          body: `${buyerOrg.name} published RFQ "${rfq.title}" for quotation.`,
          actionUrl: `/vendor/rfqs/${rfq.id}`,
          metadata: { rfqId: rfq.id, rfqNumber: rfq.rfqNumber },
          idempotencyPrefix: `vendor-rfq-invite:${rfq.id}:${vendorOrgId}`,
        }),
      ),
    );

    return updated;
  }

  async cancelRfq(
    user: AuthenticatedOrgUser,
    rfqId: string,
    dto: CancelVendorRfqDto,
  ) {
    if (!user?.organizationId) {
      throw new ForbiddenException('Organization context is required.');
    }
    const rfq = await this.assertBuyerOwnsRfq(user.organizationId, rfqId);

    const updated = await this.prisma.$transaction(async (tx) => {
      if (typeof (tx as any).$queryRaw === 'function') {
        await tx.$queryRaw`SELECT id FROM "VendorRfq" WHERE id = ${rfqId} FOR UPDATE`;
      }
      const locked = await tx.vendorRfq.findUnique({ where: { id: rfqId } });
      if (!locked) throw new NotFoundException('RFQ not found.');
      if (
        locked.status === VendorRfqStatus.AWARDED ||
        locked.status === VendorRfqStatus.CANCELLED ||
        locked.status === VendorRfqStatus.EXPIRED
      ) {
        throw new BadRequestException(
          `RFQ cannot be cancelled in status ${locked.status}.`,
        );
      }

      const saved = await tx.vendorRfq.update({
        where: { id: rfqId },
        data: {
          status: VendorRfqStatus.CANCELLED,
          cancelledAt: new Date(),
          cancellationReason: dto.reason.trim(),
        },
      });

      await tx.vendorQuotation.updateMany({
        where: {
          rfqId,
          status: {
            in: [
              VendorQuotationStatus.DRAFT,
              VendorQuotationStatus.SUBMITTED,
              VendorQuotationStatus.VIEWED,
            ],
          },
        },
        data: {
          status: VendorQuotationStatus.REJECTED,
          rejectionReason: `RFQ cancelled: ${dto.reason.trim()}`,
          rejectedAt: new Date(),
        },
      });

      await tx.vendorRfqStatusHistory.create({
        data: {
          rfqId,
          previousStatus: locked.status,
          newStatus: VendorRfqStatus.CANCELLED,
          reason: dto.reason.trim(),
          actorUserId: user.id,
        },
      });

      await tx.auditLog.create({
        data: {
          actorId: user.id,
          actorType: ActorType.USER,
          action: 'vendor.rfq.cancelled',
          resourceType: 'VendorRfq',
          resourceId: rfqId,
          changes: {
            previousStatus: locked.status,
            newStatus: VendorRfqStatus.CANCELLED,
            reason: dto.reason.trim(),
          },
        },
      });

      return saved;
    });

    const vendorOrgIds = Array.from(
      new Set(rfq.recipients.map((r) => r.vendorAccount.organization.id)),
    );
    await Promise.allSettled(
      vendorOrgIds.map((vendorOrgId) =>
        this.vendorNotifications.notifyOrganizationAdmins({
          organizationId: vendorOrgId,
          type: 'VENDOR_RFQ_CANCELLED',
          title: `RFQ Cancelled: ${rfq.rfqNumber}`,
          body: `RFQ "${rfq.title}" was cancelled: ${dto.reason.trim()}`,
          actionUrl: `/vendor/rfqs/${rfq.id}`,
          metadata: { rfqId: rfq.id },
          idempotencyPrefix: `vendor-rfq-cancel:${rfq.id}:${vendorOrgId}`,
        }),
      ),
    );

    return updated;
  }

  async listBuyerBranches(context: BuyerAccessContext) {
    const admin = context.orgRole === 'ADMIN' || context.permissions.includes('*');
    return this.prisma.retailBranch.findMany({ where: { organizationId: context.organizationId, isActive: true, ...(admin ? {} : { id: { in: context.branchIds } }) }, select: { id: true, name: true }, orderBy: { name: 'asc' } });
  }

  async listBuyerRfqs(
    user: AuthenticatedOrgUser,
    query: ListVendorRfqsQueryDto,
    context: BuyerAccessContext,
  ) {
    if (!user?.organizationId) {
      throw new ForbiddenException('Organization context is required.');
    }
    if (!context) {
      throw new ForbiddenException('Buyer context is required.');
    }
    const { safePage, safeLimit } = this.parsePagination(
      query.page,
      query.limit,
    );
    const isAdmin =
      context.orgRole === 'ADMIN' || context.permissions.includes('*');
    const where: Prisma.VendorRfqWhereInput = {
      buyerOrganizationId: user.organizationId,
      ...(!isAdmin ? { buyerBranchId: { in: context.branchIds } } : {}),
      ...(query.status ? { status: query.status } : {}),
    };

    const [items, total] = await Promise.all([
      this.prisma.vendorRfq.findMany({
        where,
        skip: (safePage - 1) * safeLimit,
        take: safeLimit,
        orderBy: { createdAt: 'desc' },
        include: {
          buyerBranch: { select: { id: true, name: true } },
          _count: { select: { items: true, recipients: true, quotations: true } },
        },
      }),
      this.prisma.vendorRfq.count({ where }),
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

  async getBuyerRfq(
    user: AuthenticatedOrgUser,
    rfqId: string,
    context: BuyerAccessContext,
  ) {
    if (!user?.organizationId) {
      throw new ForbiddenException('Organization context is required.');
    }
    if (!context) {
      throw new ForbiddenException('Buyer context is required.');
    }
    await assertBuyerRfqBranchAccess(
      this.prisma,
      {
        userId: user.id,
        organizationId: user.organizationId,
        orgRole: context.orgRole,
        permissions: context.permissions,
      },
      rfqId,
    );
    return this.assertBuyerOwnsRfq(user.organizationId, rfqId);
  }

  async assignBuyerBranch(user: AuthenticatedOrgUser, rfqId: string, branchId: string) {
    if (!user.organizationId) throw new ForbiddenException('Organization context required.');
    const organizationId = user.organizationId;
    return this.prisma.$transaction(async tx => {
      await tx.$queryRaw`SELECT id FROM "VendorRfq" WHERE id = ${rfqId} FOR UPDATE`;
      const rfq = await tx.vendorRfq.findFirst({ where: { id: rfqId, buyerOrganizationId: organizationId } });
      if (!rfq) throw new NotFoundException('RFQ not found.');
      if (rfq.buyerBranchId || rfq.status === VendorRfqStatus.AWARDED || rfq.status === VendorRfqStatus.CANCELLED || rfq.status === VendorRfqStatus.EXPIRED) throw new BadRequestException('Only unawarded branchless RFQs can be assigned.');
      const branch = await tx.retailBranch.findFirst({ where: { id: branchId, organizationId, isActive: true }, select: { id: true } });
      if (!branch) throw new BadRequestException('Active buyer branch not found in this organization.');
      const saved = await tx.vendorRfq.update({ where: { id: rfqId }, data: { buyerBranchId: branch.id } });
      await tx.auditLog.create({ data: { actorId: user.id, actorType: ActorType.USER, action: 'vendor.rfq.buyer_branch_assigned', resourceType: 'VendorRfq', resourceId: rfqId, changes: { buyerBranchId: branch.id } } });
      return saved;
    });
  }

  async uploadAttachment(
    user: AuthenticatedOrgUser,
    rfqId: string,
    file: Express.Multer.File,
  ) {
    if (!user?.organizationId) {
      throw new ForbiddenException('Organization context is required.');
    }
    const rfq = await this.assertBuyerOwnsRfq(user.organizationId, rfqId);
    if (
      rfq.status !== VendorRfqStatus.DRAFT &&
      rfq.status !== VendorRfqStatus.OPEN
    ) {
      throw new BadRequestException(
        `Attachments cannot be added when RFQ is in status ${rfq.status}.`,
      );
    }

    const uploaded = await this.storage.uploadVendorRfqAttachment(
      user.organizationId,
      rfqId,
      file,
    );

    try {
      return await this.prisma.vendorRfqAttachment.create({
        data: {
          rfqId,
          fileName: file.originalname,
          key: uploaded.key,
          url: uploaded.url,
          mimeType: uploaded.mimeType,
          sizeBytes: uploaded.sizeBytes,
          uploadedByUserId: user.id,
        },
      });
    } catch (err) {
      await this.storage.deleteObjectByKey(uploaded.key).catch((cleanupErr) => {
        this.logger.error(
          `Failed to clean up orphaned RFQ attachment ${uploaded.key}: ${cleanupErr?.message}`,
        );
      });
      throw err;
    }
  }

  async deleteAttachment(
    user: AuthenticatedOrgUser,
    rfqId: string,
    attachmentId: string,
  ) {
    if (!user?.organizationId) {
      throw new ForbiddenException('Organization context is required.');
    }
    const rfq = await this.assertBuyerOwnsRfq(user.organizationId, rfqId);
    if (rfq.status !== VendorRfqStatus.DRAFT) {
      throw new BadRequestException(
        'Attachments can only be deleted while RFQ is in DRAFT.',
      );
    }
    const att = rfq.attachments.find((a) => a.id === attachmentId);
    if (!att) {
      throw new NotFoundException('RFQ attachment not found.');
    }

    await this.storage.deleteObjectByKey(att.key).catch((err) => {
      this.logger.warn(
        `Failed to delete R2 attachment ${att.key}: ${err?.message}`,
      );
    });
    await this.prisma.vendorRfqAttachment.delete({ where: { id: att.id } });
    return { success: true };
  }

  async getBuyerAttachmentDownloadUrl(
    user: AuthenticatedOrgUser,
    rfqId: string,
    attachmentId: string,
  ) {
    if (!user?.organizationId) {
      throw new ForbiddenException('Organization context is required.');
    }
    const rfq = await this.assertBuyerOwnsRfq(user.organizationId, rfqId);
    const att = rfq.attachments.find((a) => a.id === attachmentId);
    if (!att) {
      throw new NotFoundException('RFQ attachment not found.');
    }
    const downloadUrl = await this.storage.getSignedDownloadUrl(att.key, 900);
    return { id: att.id, fileName: att.fileName, downloadUrl };
  }

  async listVendorInvitations(
    user: AuthenticatedOrgUser,
    vendorAccountId: string,
    query: ListVendorRfqsQueryDto,
    accessCtx?: VendorAccessContext,
  ) {
    const { safePage, safeLimit } = this.parsePagination(
      query.page,
      query.limit,
    );

    const businessRestricted = isBusinessRestricted(accessCtx);
    const branchRestricted = Boolean(
      accessCtx &&
        !accessCtx.isOwner &&
        accessCtx.branchScope === 'ASSIGNED_BRANCHES',
    );
    if (
      (businessRestricted && accessCtx!.assignedProfileIds.length === 0) ||
      (branchRestricted && accessCtx!.assignedLocationIds.length === 0)
    ) {
      return {
        items: [],
        pagination: {
          page: safePage,
          limit: safeLimit,
          total: 0,
          totalPages: 0,
        },
      };
    }

    let locationFilter: Prisma.VendorRfqRecipientWhereInput = {};
    if (accessCtx?.employeeId) {
      const andFilters: Prisma.VendorRfqRecipientWhereInput[] = [];
      if (businessRestricted) {
        andFilters.push({ profileId: { in: accessCtx.assignedProfileIds } });
      }
      if (branchRestricted) {
        andFilters.push({
          OR: [
            { locationId: null },
            { locationId: { in: accessCtx.assignedLocationIds } },
          ],
        });
      }
      if (andFilters.length > 0) {
        locationFilter = { AND: andFilters };
      }
    } else if (!this.accessService.isOrgAdminOrVendorAdmin(user)) {
      const orgStaff = await this.prisma.orgStaff.findUnique({
        where: {
          userId_organizationId: {
            userId: user.id,
            organizationId: user.organizationId!,
          },
        },
        select: { id: true, deletedAt: true, permissions: true },
      });
      if (!orgStaff || orgStaff.deletedAt) {
        throw new ForbiddenException('Active staff membership required.');
      }
      if (
        !orgStaff.permissions.includes('*') &&
        !orgStaff.permissions.includes('vendor.*') &&
        !orgStaff.permissions.includes('vendor.admin')
      ) {
        const assignments = await this.prisma.vendorProfileStaff.findMany({
          where: {
            orgStaffId: orgStaff.id,
            profile: { vendorAccountId },
          },
        });
        if (assignments.length === 0) {
          throw new ForbiddenException(
            'You do not have access to any vendor profile RFQs.',
          );
        }
        const globalProfileIds = assignments
          .filter((a) => a.locationId === null)
          .map((a) => a.profileId);
        const scopedPairs = assignments.filter((a) => a.locationId !== null);
        locationFilter = {
          OR: [
            ...(globalProfileIds.length > 0
              ? [{ profileId: { in: globalProfileIds } }]
              : []),
            ...scopedPairs.map((a) => ({
              profileId: a.profileId,
              locationId: a.locationId!,
            })),
          ],
        };
      }
    }

    const where: Prisma.VendorRfqRecipientWhereInput = {
      vendorAccountId,
      rfq: { status: { not: VendorRfqStatus.DRAFT } },
      ...(query.recipientStatus ? { status: query.recipientStatus } : {}),
      ...locationFilter,
    };

    const [items, total] = await Promise.all([
      this.prisma.vendorRfqRecipient.findMany({
        where,
        skip: (safePage - 1) * safeLimit,
        take: safeLimit,
        orderBy: { invitedAt: 'desc' },
        include: {
          rfq: {
            select: {
              id: true,
              rfqNumber: true,
              title: true,
              status: true,
              currency: true,
              expiresAt: true,
              publishedAt: true,
              buyerOrganization: { select: { id: true, name: true } },
              _count: { select: { items: true } },
            },
          },
          profile: { select: { id: true, name: true } },
          location: { select: { id: true, name: true } },
        },
      }),
      this.prisma.vendorRfqRecipient.count({ where }),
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

  async getVendorRfqDetail(
    user: AuthenticatedOrgUser,
    vendorAccountId: string,
    rfqId: string,
    recipientId?: string,
  ) {
    await this.syncLazyExpiry(rfqId);
    const recipients = await this.prisma.vendorRfqRecipient.findMany({
      where: {
        rfqId,
        vendorAccountId,
        ...(recipientId ? { id: recipientId } : {}),
        rfq: { status: { not: VendorRfqStatus.DRAFT } },
      },
      include: {
        rfq: {
          include: {
            buyerOrganization: { select: { id: true, name: true } },
            items: { orderBy: { displayOrder: 'asc' } },
            attachments: {
              select: {
                id: true,
                fileName: true,
                mimeType: true,
                sizeBytes: true,
                createdAt: true,
              },
            },
          },
        },
        profile: { select: { id: true, name: true } },
        location: { select: { id: true, name: true } },
      },
    });
    if (recipients.length === 0) {
      throw new NotFoundException('RFQ invitation not found for this vendor.');
    }

    const authorized: typeof recipients = [];
    for (const r of recipients) {
      try {
        await this.accessService.assertStaffHasProfileAccess(r.profileId, user, {
          locationId: r.locationId ?? undefined,
        });
        authorized.push(r);
      } catch {
        // Skip recipients outside this staff member's scope
      }
    }
    if (authorized.length === 0) {
      throw new ForbiddenException(
        'You do not have access to this vendor RFQ invitation.',
      );
    }

    if (authorized.length > 1) {
      throw new BadRequestException('Select a specific RFQ invitation.');
    }
    const selected = authorized[0];
    if (selected.status === VendorRfqRecipientStatus.INVITED) {
      const result = await this.prisma.vendorRfqRecipient.updateMany({
        where: { id: selected.id, status: VendorRfqRecipientStatus.INVITED },
        data: { status: VendorRfqRecipientStatus.VIEWED, viewedAt: new Date() },
      });
      if (result.count > 0) {
        return { ...selected, status: VendorRfqRecipientStatus.VIEWED };
      }
      const current = await this.prisma.vendorRfqRecipient.findUnique({
        where: { id: selected.id },
        select: { status: true },
      });
      if (!current) throw new NotFoundException('RFQ invitation not found.');
      return { ...selected, status: current.status };
    }
    return selected;
  }

  async getVendorAttachmentDownloadUrl(
    user: AuthenticatedOrgUser,
    vendorAccountId: string,
    rfqId: string,
    attachmentId: string,
    recipientId?: string,
  ) {
    await this.getVendorRfqDetail(user, vendorAccountId, rfqId, recipientId);
    const att = await this.prisma.vendorRfqAttachment.findFirst({
      where: { id: attachmentId, rfqId },
    });
    if (!att) {
      throw new NotFoundException('RFQ attachment not found.');
    }
    const downloadUrl = await this.storage.getSignedDownloadUrl(att.key, 900);
    return { id: att.id, fileName: att.fileName, downloadUrl };
  }

  async acceptInvitation(
    user: AuthenticatedOrgUser,
    vendorAccountId: string,
    recipientId: string,
  ) {
    const recipient = await this.prisma.vendorRfqRecipient.findUnique({
      where: { id: recipientId },
      include: { rfq: true },
    });
    if (!recipient || recipient.vendorAccountId !== vendorAccountId) {
      throw new NotFoundException('RFQ invitation not found.');
    }
    await this.accessService.assertStaffHasProfileAccess(
      recipient.profileId,
      user,
      { locationId: recipient.locationId ?? undefined },
    );
    await this.syncLazyExpiry(recipient.rfqId);

    const { updated, freshRfq } = await this.prisma.$transaction(async (tx) => {
      // All RFQ state transitions acquire RFQ before recipient and quotation locks.
      if (typeof (tx as any).$queryRaw === 'function') {
        await tx.$queryRaw`SELECT id FROM "VendorRfq" WHERE id = ${recipient.rfqId} FOR UPDATE`;
        await tx.$queryRaw`SELECT id FROM "VendorRfqRecipient" WHERE id = ${recipientId} FOR UPDATE`;
      }
      const freshRfq = await tx.vendorRfq.findUnique({ where: { id: recipient.rfqId }, select: { id: true, rfqNumber: true, status: true, buyerOrganizationId: true, expiresAt: true } });
      const current = await tx.vendorRfqRecipient.findUnique({ where: { id: recipientId } });
      if (!freshRfq || !current || (freshRfq.status !== VendorRfqStatus.OPEN && freshRfq.status !== VendorRfqStatus.QUOTED) || (freshRfq.expiresAt && freshRfq.expiresAt.getTime() <= Date.now())) throw new BadRequestException('RFQ is no longer open for participation.');
      if (current.status !== VendorRfqRecipientStatus.INVITED && current.status !== VendorRfqRecipientStatus.VIEWED) throw new BadRequestException(`Invitation cannot be accepted in status ${current.status}.`);
      const updated = await tx.vendorRfqRecipient.update({ where: { id: recipientId }, data: { status: VendorRfqRecipientStatus.ACCEPTED_TO_QUOTE, respondedAt: new Date() } });
      return { updated, freshRfq };
    });

    await this.vendorNotifications.notifyOrganizationAdmins({
      organizationId: freshRfq.buyerOrganizationId,
      type: 'VENDOR_RFQ_PARTICIPATION_ACCEPTED',
      title: `Vendor Accepted RFQ ${freshRfq.rfqNumber}`,
      body: `An invited vendor accepted participation for RFQ ${freshRfq.rfqNumber}.`,
      actionUrl: `/buyer/vendor/rfqs/${freshRfq.id}`,
      metadata: { rfqId: freshRfq.id, recipientId: recipient.id },
      idempotencyPrefix: `vendor-rfq-part-acc:${recipient.id}`,
    });

    return updated;
  }

  async declineInvitation(
    user: AuthenticatedOrgUser,
    vendorAccountId: string,
    recipientId: string,
    dto: DeclineRfqInvitationDto,
  ) {
    const recipient = await this.prisma.vendorRfqRecipient.findUnique({
      where: { id: recipientId },
      include: { rfq: true },
    });
    if (!recipient || recipient.vendorAccountId !== vendorAccountId) {
      throw new NotFoundException('RFQ invitation not found.');
    }
    await this.accessService.assertStaffHasProfileAccess(
      recipient.profileId,
      user,
      { locationId: recipient.locationId ?? undefined },
    );

    const updated = await this.prisma.$transaction(async (tx) => {
      if (typeof (tx as any).$queryRaw === 'function') {
        await tx.$queryRaw`SELECT id FROM "VendorRfq" WHERE id = ${recipient.rfqId} FOR UPDATE`;
        await tx.$queryRaw`SELECT id FROM "VendorRfqRecipient" WHERE id = ${recipientId} FOR UPDATE`;
      }
      const rfq = await tx.vendorRfq.findUnique({ where: { id: recipient.rfqId } });
      const current = await tx.vendorRfqRecipient.findUnique({ where: { id: recipientId } });
      if (!rfq || !current || (rfq.status !== VendorRfqStatus.OPEN && rfq.status !== VendorRfqStatus.QUOTED) || (rfq.expiresAt && rfq.expiresAt.getTime() <= Date.now())) throw new BadRequestException('RFQ is no longer open for participation.');
      if (current.status !== VendorRfqRecipientStatus.INVITED && current.status !== VendorRfqRecipientStatus.VIEWED && current.status !== VendorRfqRecipientStatus.ACCEPTED_TO_QUOTE) throw new BadRequestException(`Invitation cannot be declined in status ${current.status}.`);
      return tx.vendorRfqRecipient.update({ where: { id: recipientId }, data: { status: VendorRfqRecipientStatus.DECLINED, declineReason: dto.reason.trim(), respondedAt: new Date() } });
    });

    await this.vendorNotifications.notifyOrganizationAdmins({
      organizationId: recipient.rfq.buyerOrganizationId,
      type: 'VENDOR_RFQ_PARTICIPATION_DECLINED',
      title: `Vendor Declined RFQ ${recipient.rfq.rfqNumber}`,
      body: `An invited vendor declined RFQ ${recipient.rfq.rfqNumber}: ${dto.reason.trim()}`,
      actionUrl: `/buyer/vendor/rfqs/${recipient.rfq.id}`,
      metadata: { rfqId: recipient.rfq.id, recipientId: recipient.id },
      idempotencyPrefix: `vendor-rfq-part-dec:${recipient.id}`,
    });

    return updated;
  }
}
