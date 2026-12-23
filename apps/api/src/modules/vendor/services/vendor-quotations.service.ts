import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import {
  ActorType,
  Prisma,
  VendorAccountStatus,
  VendorInventoryMode,
  VendorOfferingType,
  VendorPricingModel,
  VendorQuotationStatus,
  VendorRelationshipStatus,
  VendorRfqRecipientStatus,
  VendorRfqStatus,
} from '@prisma/client';
import { randomBytes } from 'crypto';
import { PrismaService } from '../../prisma/prisma.service';
import { BuyerAccessContext } from '../../buyer/services/buyer-access.service';
import { assertBuyerRfqBranchAccess } from '../guards/buyer-rfq-branch.guard';
import {
  isBusinessRestricted,
  VendorAccessContext,
} from '../guards/vendor-permission.guard';
import {
  AcceptAndCreateOrderDto,
  CreateOrSubmitQuotationDto,
  ListVendorQuotationsQueryDto,
  RejectQuotationDto,
  WithdrawQuotationDto,
} from '../dto/vendor-rfq.dto';
import { AuthenticatedOrgUser } from './vendor-onboarding.service';
import { VendorAccessService } from './vendor-access.service';
import { VendorOrdersService } from './vendor-orders.service';
import { VendorRfqService } from './vendor-rfq.service';
import { VendorNotificationsService } from './vendor-notifications.service';
import { VendorFirstOrderAllowanceService } from './vendor-first-order-allowance.service';
import { buildVendorQuotationPdfBuffer } from '../utils/quotation-pdf.util';

@Injectable()
export class VendorQuotationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly accessService: VendorAccessService,
    private readonly rfqService: VendorRfqService,
    private readonly ordersService: VendorOrdersService,
    private readonly vendorNotifications: VendorNotificationsService,
    @Optional()
    private readonly allowanceService?: VendorFirstOrderAllowanceService,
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

  private generateQuoteNumber(): string {
    const datePart = new Date().toISOString().slice(0, 10).replace(/-/g, '');
    const randPart = randomBytes(3).toString('hex').toUpperCase();
    return `QT-${datePart}-${randPart}`;
  }

  private async resolveQuotationItems(
    tx: Prisma.TransactionClient,
    params: {
      rfqId: string;
      rfqCurrency: string;
      vendorAccountId: string;
      profileId: string;
      items: CreateOrSubmitQuotationDto['items'];
    },
  ) {
    const rfqItems = await tx.vendorRfqItem.findMany({
      where: { rfqId: params.rfqId },
      select: { id: true },
    });
    const validRfqItemIds = new Set(rfqItems.map((i) => i.id));
    const seenRfqItems = new Set<string>();

    const resolvedItems: Array<{
      rfqItemId: string;
      offeringId: string | null;
      isCustomItem: boolean;
      itemName: string;
      description: string | null;
      unitOfMeasure: string;
      quantity: number;
      unitPriceMinor: number;
      currency: string;
      lineTotalMinor: number;
      notes: string | null;
    }> = [];

    let subtotalMinor = 0;

    for (const itemDto of params.items) {
      if (!validRfqItemIds.has(itemDto.rfqItemId)) {
        throw new BadRequestException(
          `rfqItemId ${itemDto.rfqItemId} does not belong to this RFQ.`,
        );
      }
      if (seenRfqItems.has(itemDto.rfqItemId)) {
        throw new BadRequestException(
          `Duplicate quotation line for rfqItemId ${itemDto.rfqItemId}.`,
        );
      }
      seenRfqItems.add(itemDto.rfqItemId);

      const isCustom = Boolean(itemDto.isCustomItem);
      let offeringId: string | null = null;
      let itemName = itemDto.itemName?.trim() || '';
      let description = itemDto.description?.trim() ?? null;
      let unitOfMeasure = itemDto.unitOfMeasure?.trim() || 'UNIT';

      if (isCustom) {
        if (itemDto.offeringId) {
          throw new BadRequestException(
            'Custom quotation items must not specify offeringId.',
          );
        }
        if (!itemName) {
          throw new BadRequestException(
            'itemName is required for custom quotation items.',
          );
        }
      } else {
        if (!itemDto.offeringId) {
          throw new BadRequestException(
            'offeringId is required unless isCustomItem is true.',
          );
        }
        const offering = await tx.vendorOffering.findFirst({
          where: {
            id: itemDto.offeringId,
            vendorAccountId: params.vendorAccountId,
            profileId: params.profileId,
            isActive: true,
            deletedAt: null,
          },
        });
        if (!offering) {
          throw new NotFoundException(
            `Active offering ${itemDto.offeringId} not found in this vendor profile.`,
          );
        }
        if (offering.currency !== params.rfqCurrency) {
          throw new BadRequestException(
            `Offering currency (${offering.currency}) must match RFQ currency (${params.rfqCurrency}).`,
          );
        }
        offeringId = offering.id;
        itemName = itemName || offering.name;
        description = description ?? offering.description;
        unitOfMeasure = itemDto.unitOfMeasure?.trim() || offering.unitOfMeasure;
      }

      const lineTotalMinor = itemDto.unitPriceMinor * itemDto.quantity;
      if (!Number.isSafeInteger(lineTotalMinor) || lineTotalMinor > 2147483647 || subtotalMinor + lineTotalMinor > 2147483647) {
        throw new BadRequestException('Quotation amount exceeds the supported limit.');
      }
      subtotalMinor += lineTotalMinor;

      resolvedItems.push({
        rfqItemId: itemDto.rfqItemId,
        offeringId,
        isCustomItem: isCustom,
        itemName,
        description,
        unitOfMeasure,
        quantity: itemDto.quantity,
        unitPriceMinor: itemDto.unitPriceMinor,
        currency: params.rfqCurrency,
        lineTotalMinor,
        notes: itemDto.notes?.trim() ?? null,
      });
    }

    return { resolvedItems, subtotalMinor };
  }

  async createOrReviseQuotation(
    user: AuthenticatedOrgUser,
    vendorAccountId: string,
    recipientId: string,
    dto: CreateOrSubmitQuotationDto,
    explicitParentQuotationId?: string,
  ) {
    const validUntil = new Date(dto.validUntil);
    if (Number.isNaN(validUntil.getTime()) || validUntil.getTime() <= Date.now()) {
      throw new BadRequestException('validUntil must be a valid future timestamp.');
    }

    const recipientMeta = await this.prisma.vendorRfqRecipient.findUnique({
      where: { id: recipientId },
      include: {
        rfq: { select: { id: true, rfqNumber: true, title: true, buyerOrganizationId: true } },
        vendorAccount: { select: { id: true, status: true, organizationId: true } },
      },
    });
    if (!recipientMeta || recipientMeta.vendorAccountId !== vendorAccountId) {
      throw new NotFoundException('RFQ recipient invitation not found.');
    }
    if (recipientMeta.vendorAccount.status !== VendorAccountStatus.APPROVED) {
      throw new ForbiddenException(
        'Vendor account must be APPROVED to submit quotations.',
      );
    }

    await this.accessService.assertStaffHasProfileAccess(
      recipientMeta.profileId,
      user,
      { locationId: recipientMeta.locationId ?? undefined },
    );

    await this.rfqService.syncLazyExpiry(recipientMeta.rfqId);

    const saveAsDraft = Boolean(dto.saveAsDraft);

    const { created, isRevision } = await this.prisma.$transaction(async (tx) => {
      // Lock order for all RFQ mutations: RFQ, recipient, quotation.
      if (typeof (tx as any).$queryRaw === 'function') {
        await tx.$queryRaw`SELECT id FROM "VendorRfq" WHERE id = ${recipientMeta.rfqId} FOR UPDATE`;
        await tx.$queryRaw`SELECT id FROM "VendorRfqRecipient" WHERE id = ${recipientId} FOR UPDATE`;
        await tx.$queryRaw`SELECT id FROM "VendorQuotation" WHERE "recipientId" = ${recipientId} ORDER BY id FOR UPDATE`;
      }

      const recipient = await tx.vendorRfqRecipient.findUnique({
        where: { id: recipientId },
        include: { rfq: true },
      });
      if (!recipient) {
        throw new NotFoundException('RFQ recipient not found.');
      }
      if (recipient.status === VendorRfqRecipientStatus.DECLINED || recipient.status === VendorRfqRecipientStatus.EXPIRED) {
        throw new BadRequestException(
          'Cannot submit quotation for a declined or expired RFQ invitation.',
        );
      }
      if (
        recipient.rfq.status !== VendorRfqStatus.OPEN &&
        recipient.rfq.status !== VendorRfqStatus.QUOTED
      ) {
        throw new BadRequestException(
          `RFQ is not open for quotations (status: ${recipient.rfq.status}).`,
        );
      }
      if (
        recipient.rfq.expiresAt &&
        recipient.rfq.expiresAt.getTime() <= Date.now()
      ) {
        throw new BadRequestException('RFQ has expired.');
      }

      if (recipient.rfq.currency !== 'AUD') throw new BadRequestException('Quotations support AUD only.');

      const { resolvedItems, subtotalMinor } = await this.resolveQuotationItems(
        tx,
        {
          rfqId: recipient.rfqId,
          rfqCurrency: recipient.rfq.currency,
          vendorAccountId,
          profileId: recipient.profileId,
          items: dto.items,
        },
      );

      const taxMinor = dto.taxMinor ?? 0;
      const totalMinor = subtotalMinor + taxMinor;
      if (!Number.isSafeInteger(totalMinor) || totalMinor > 2147483647) {
        throw new BadRequestException('Quotation amount exceeds the supported limit.');
      }

      if (typeof (tx as any).$queryRaw === 'function') {
        await (tx as any).$queryRaw`SELECT id FROM "VendorQuotation" WHERE "recipientId" = ${recipientId} FOR UPDATE`;
      }

      const latestQuote = await tx.vendorQuotation.findFirst({
        where: { recipientId },
        orderBy: { version: 'desc' },
        select: { version: true },
      });
      const nextVersion = latestQuote ? latestQuote.version + 1 : 1;

      const activePrior = await tx.vendorQuotation.findFirst({
        where: {
          recipientId,
          status: {
            in: [
              VendorQuotationStatus.SUBMITTED,
              VendorQuotationStatus.VIEWED,
            ],
          },
        },
        orderBy: { version: 'desc' },
      });

      if (explicitParentQuotationId) {
        const parent = await tx.vendorQuotation.findFirst({
          where: { id: explicitParentQuotationId, recipientId },
        });
        if (!parent) {
          throw new NotFoundException('Parent quotation not found for this recipient.');
        }
        if (
          parent.status !== VendorQuotationStatus.SUBMITTED &&
          parent.status !== VendorQuotationStatus.VIEWED
        ) {
          throw new BadRequestException(
            `Only SUBMITTED or VIEWED quotations can be revised (current status: ${parent.status}).`,
          );
        }
      }

      let parentQuotationId: string | null = explicitParentQuotationId ?? null;
      if (!saveAsDraft && activePrior) {
        parentQuotationId = activePrior.id;
        await tx.vendorQuotation.update({
          where: { id: activePrior.id },
          data: {
            status: VendorQuotationStatus.SUPERSEDED,
            supersededAt: new Date(),
          },
        });
        await tx.vendorQuotationStatusHistory.create({
          data: {
            quotationId: activePrior.id,
            previousStatus: activePrior.status,
            newStatus: VendorQuotationStatus.SUPERSEDED,
            reason: `Superseded by revision v${nextVersion}`,
            actorUserId: user.id,
          },
        });
      }

      const nextStatus = saveAsDraft
        ? VendorQuotationStatus.DRAFT
        : VendorQuotationStatus.SUBMITTED;
      const now = new Date();

      const quotation = await tx.vendorQuotation.create({
        data: {
          quoteNumber: this.generateQuoteNumber(),
          rfqId: recipient.rfqId,
          recipientId: recipient.id,
          buyerOrganizationId: recipient.rfq.buyerOrganizationId,
          vendorAccountId,
          profileId: recipient.profileId,
          locationId: recipient.locationId,
          version: nextVersion,
          parentQuotationId,
          status: nextStatus,
          currency: recipient.rfq.currency,
          subtotalMinor,
          taxMinor,
          totalMinor,
          validUntil,
          vendorNotes: dto.vendorNotes?.trim() ?? null,
          submittedAt: saveAsDraft ? null : now,
          createdByUserId: user.id,
          items: {
            create: resolvedItems,
          },
        },
        include: {
          items: true,
        },
      });

      await tx.vendorQuotationStatusHistory.create({
        data: {
          quotationId: quotation.id,
          previousStatus: null,
          newStatus: nextStatus,
          reason: saveAsDraft
            ? `Saved quotation draft v${nextVersion}`
            : activePrior
              ? `Submitted quotation revision v${nextVersion}`
              : `Submitted quotation v${nextVersion}`,
          actorUserId: user.id,
        },
      });

      if (!saveAsDraft) {
        await tx.vendorRfqRecipient.update({
          where: { id: recipient.id },
          data: {
            status: VendorRfqRecipientStatus.QUOTED,
            respondedAt: recipient.respondedAt ?? now,
          },
        });

        if (recipient.rfq.status === VendorRfqStatus.OPEN) {
          await tx.vendorRfq.update({
            where: { id: recipient.rfqId },
            data: { status: VendorRfqStatus.QUOTED },
          });
          await tx.vendorRfqStatusHistory.create({
            data: {
              rfqId: recipient.rfqId,
              previousStatus: VendorRfqStatus.OPEN,
              newStatus: VendorRfqStatus.QUOTED,
              reason: `Quotation ${quotation.quoteNumber} submitted`,
              actorUserId: user.id,
            },
          });
        }

        await tx.auditLog.create({
          data: {
            actorId: user.id,
            actorType: ActorType.USER,
            action: activePrior
              ? 'vendor.quotation.revised'
              : 'vendor.quotation.submitted',
            resourceType: 'VendorQuotation',
            resourceId: quotation.id,
            changes: {
              quoteNumber: quotation.quoteNumber,
              rfqId: recipient.rfqId,
              version: quotation.version,
              totalMinor: quotation.totalMinor,
            },
          },
        });
      }

      return { created: quotation, isRevision: Boolean(activePrior) };
    });

    if (!saveAsDraft) {
      await this.vendorNotifications.notifyOrganizationAdmins({
        organizationId: recipientMeta.rfq.buyerOrganizationId,
        type: isRevision
          ? 'VENDOR_QUOTATION_REVISED'
          : 'VENDOR_QUOTATION_SUBMITTED',
        title: isRevision
          ? `Quotation Revised: ${created.quoteNumber} (v${created.version})`
          : `New Quotation Received: ${created.quoteNumber}`,
        body: `A vendor submitted quotation ${created.quoteNumber} for RFQ ${recipientMeta.rfq.rfqNumber}.`,
        actionUrl: `/buyer/vendor/rfqs/${recipientMeta.rfqId}/quotations/${created.id}`,
        metadata: {
          rfqId: recipientMeta.rfqId,
          quotationId: created.id,
          version: created.version,
        },
        idempotencyPrefix: `vendor-quote-sub:${created.id}`,
      });
    }

    return created;
  }

  async submitDraftQuotation(
    user: AuthenticatedOrgUser,
    vendorAccountId: string,
    quotationId: string,
  ) {
    const existing = await this.prisma.vendorQuotation.findUnique({
      where: { id: quotationId },
      include: { items: true },
    });
    if (!existing || existing.vendorAccountId !== vendorAccountId) {
      throw new NotFoundException('Quotation not found.');
    }
    if (existing.status !== VendorQuotationStatus.DRAFT) {
      throw new BadRequestException('Only DRAFT quotations can be submitted.');
    }
    await this.accessService.assertStaffHasProfileAccess(
      existing.profileId,
      user,
      { locationId: existing.locationId ?? undefined },
    );

    const rfq = await this.prisma.vendorRfq.findUnique({
      where: { id: existing.rfqId },
      select: { id: true, rfqNumber: true, buyerOrganizationId: true, status: true, expiresAt: true },
    });
    if (!rfq) throw new NotFoundException('RFQ not found.');
    await this.rfqService.syncLazyExpiry(rfq.id);

    const updated = await this.prisma.$transaction(async (tx) => {
      if (typeof (tx as any).$queryRaw === 'function') {
        await tx.$queryRaw`SELECT id FROM "VendorRfq" WHERE id = ${existing.rfqId} FOR UPDATE`;
        await tx.$queryRaw`SELECT id FROM "VendorRfqRecipient" WHERE id = ${existing.recipientId} FOR UPDATE`;
        await tx.$queryRaw`SELECT id FROM "VendorQuotation" WHERE "recipientId" = ${existing.recipientId} ORDER BY id FOR UPDATE`;
      }

      const freshRfq = await tx.vendorRfq.findUnique({ where: { id: existing.rfqId } });
      const freshRecipient = await tx.vendorRfqRecipient.findUnique({ where: { id: existing.recipientId } });
      const freshDraft = await tx.vendorQuotation.findUnique({ where: { id: quotationId } });
      if (
        !freshDraft || freshDraft.status !== VendorQuotationStatus.DRAFT ||
        !freshRfq ||
        !freshRecipient ||
        freshRecipient.status === VendorRfqRecipientStatus.DECLINED ||
        freshRecipient.status === VendorRfqRecipientStatus.EXPIRED ||
        existing.validUntil.getTime() <= Date.now() ||
        (freshRfq.status !== VendorRfqStatus.OPEN &&
          freshRfq.status !== VendorRfqStatus.QUOTED) ||
        (freshRfq.expiresAt && freshRfq.expiresAt.getTime() <= Date.now())
      ) {
        throw new BadRequestException('RFQ is no longer open for quotation submission.');
      }

      if (freshRfq.currency !== 'AUD') throw new BadRequestException('Quotations support AUD only.');

      const activePrior = await tx.vendorQuotation.findFirst({
        where: {
          recipientId: existing.recipientId,
          id: { not: existing.id },
          status: {
            in: [VendorQuotationStatus.SUBMITTED, VendorQuotationStatus.VIEWED],
          },
        },
      });
      if (activePrior) {
        await tx.vendorQuotation.update({
          where: { id: activePrior.id },
          data: { status: VendorQuotationStatus.SUPERSEDED, supersededAt: new Date() },
        });
        await tx.vendorQuotationStatusHistory.create({
          data: {
            quotationId: activePrior.id,
            previousStatus: activePrior.status,
            newStatus: VendorQuotationStatus.SUPERSEDED,
            reason: `Superseded by ${existing.quoteNumber}`,
            actorUserId: user.id,
          },
        });
      }

      const now = new Date();
      const saved = await tx.vendorQuotation.update({
        where: { id: existing.id },
        data: { status: VendorQuotationStatus.SUBMITTED, submittedAt: now },
        include: { items: true },
      });

      await tx.vendorQuotationStatusHistory.create({
        data: {
          quotationId: saved.id,
          previousStatus: VendorQuotationStatus.DRAFT,
          newStatus: VendorQuotationStatus.SUBMITTED,
          reason: 'Vendor submitted draft quotation',
          actorUserId: user.id,
        },
      });

      await tx.vendorRfqRecipient.update({
        where: { id: existing.recipientId },
        data: { status: VendorRfqRecipientStatus.QUOTED, respondedAt: now },
      });

      if (freshRfq.status === VendorRfqStatus.OPEN) {
        await tx.vendorRfq.update({
          where: { id: freshRfq.id },
          data: { status: VendorRfqStatus.QUOTED },
        });
      }

      return saved;
    });

    await this.vendorNotifications.notifyOrganizationAdmins({
      organizationId: rfq.buyerOrganizationId,
      type: 'VENDOR_QUOTATION_SUBMITTED',
      title: `New Quotation Received: ${updated.quoteNumber}`,
      body: `A vendor submitted quotation ${updated.quoteNumber} for RFQ ${rfq.rfqNumber}.`,
      actionUrl: `/buyer/vendor/rfqs/${rfq.id}/quotations/${updated.id}`,
      metadata: { rfqId: rfq.id, quotationId: updated.id },
      idempotencyPrefix: `vendor-quote-sub:${updated.id}`,
    });

    return updated;
  }

  async reviseQuotation(
    user: AuthenticatedOrgUser,
    vendorAccountId: string,
    quotationId: string,
    dto: CreateOrSubmitQuotationDto,
  ) {
    const parent = await this.prisma.vendorQuotation.findUnique({
      where: { id: quotationId },
    });
    if (!parent || parent.vendorAccountId !== vendorAccountId) {
      throw new NotFoundException('Quotation not found.');
    }
    return this.createOrReviseQuotation(
      user,
      vendorAccountId,
      parent.recipientId,
      { ...dto, saveAsDraft: false },
      parent.id,
    );
  }

  async withdrawQuotation(
    user: AuthenticatedOrgUser,
    vendorAccountId: string,
    quotationId: string,
    dto: WithdrawQuotationDto,
  ) {
    const meta = await this.prisma.vendorQuotation.findUnique({ where: { id: quotationId } });
    if (!meta || meta.vendorAccountId !== vendorAccountId) throw new NotFoundException('Quotation not found.');
    const updated = await this.prisma.$transaction(async (tx) => {
      if (typeof (tx as any).$queryRaw === 'function') {
        await tx.$queryRaw`SELECT id FROM "VendorRfq" WHERE id = ${meta.rfqId} FOR UPDATE`;
        await tx.$queryRaw`SELECT id FROM "VendorRfqRecipient" WHERE id = ${meta.recipientId} FOR UPDATE`;
        await tx.$queryRaw`SELECT id FROM "VendorQuotation" WHERE id = ${quotationId} FOR UPDATE`;
      }
      const quote = await tx.vendorQuotation.findUnique({
        where: { id: quotationId },
      });
      if (!quote || quote.vendorAccountId !== vendorAccountId) {
        throw new NotFoundException('Quotation not found.');
      }

      await this.accessService.assertStaffHasProfileAccess(
        quote.profileId,
        user,
        { locationId: quote.locationId ?? undefined },
      );

      const withdrawable: VendorQuotationStatus[] = [
        VendorQuotationStatus.DRAFT,
        VendorQuotationStatus.SUBMITTED,
        VendorQuotationStatus.VIEWED,
      ];
      if (!withdrawable.includes(quote.status)) {
        throw new BadRequestException(
          `Quotation cannot be withdrawn in status ${quote.status}.`,
        );
      }

      const saved = await tx.vendorQuotation.update({
        where: { id: quote.id },
        data: {
          status: VendorQuotationStatus.WITHDRAWN,
          withdrawalReason: dto.reason?.trim() ?? null,
          withdrawnAt: new Date(),
        },
      });

      await tx.vendorQuotationStatusHistory.create({
        data: {
          quotationId: saved.id,
          previousStatus: quote.status,
          newStatus: VendorQuotationStatus.WITHDRAWN,
          reason: dto.reason?.trim() ?? 'Vendor withdrew quotation',
          actorUserId: user.id,
        },
      });

      await tx.auditLog.create({
        data: {
          actorId: user.id,
          actorType: ActorType.USER,
          action: 'vendor.quotation.withdrawn',
          resourceType: 'VendorQuotation',
          resourceId: saved.id,
          changes: {
            previousStatus: quote.status,
            newStatus: VendorQuotationStatus.WITHDRAWN,
          },
        },
      });

      return saved;
    });

    await this.vendorNotifications.notifyOrganizationAdmins({
      organizationId: updated.buyerOrganizationId,
      type: 'VENDOR_QUOTATION_WITHDRAWN',
      title: `Quotation Withdrawn: ${updated.quoteNumber}`,
      body: `Vendor withdrew quotation ${updated.quoteNumber}.`,
      actionUrl: `/buyer/vendor/rfqs/${updated.rfqId}`,
      metadata: { rfqId: updated.rfqId, quotationId: updated.id },
      idempotencyPrefix: `vendor-quote-withdrawn:${updated.id}`,
    });

    return updated;
  }

  async listVendorQuotations(
    user: AuthenticatedOrgUser,
    vendorAccountId: string,
    query: ListVendorQuotationsQueryDto,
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

    let locationFilter: Prisma.VendorQuotationWhereInput = {};
    if (accessCtx?.employeeId) {
      const andFilters: Prisma.VendorQuotationWhereInput[] = [];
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
            'You do not have access to any vendor profile quotations.',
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

    const where: Prisma.VendorQuotationWhereInput = {
      vendorAccountId,
      ...(query.status ? { status: query.status } : {}),
      ...(query.rfqId ? { rfqId: query.rfqId } : {}),
      ...locationFilter,
    };

    const [items, total] = await Promise.all([
      this.prisma.vendorQuotation.findMany({
        where,
        skip: (safePage - 1) * safeLimit,
        take: safeLimit,
        orderBy: [{ createdAt: 'desc' }, { version: 'desc' }],
        include: {
          rfq: { select: { id: true, rfqNumber: true, title: true, status: true } },
          items: true,
        },
      }),
      this.prisma.vendorQuotation.count({ where }),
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

  async getVendorQuotation(
    user: AuthenticatedOrgUser,
    vendorAccountId: string,
    quotationId: string,
  ) {
    const quote = await this.prisma.vendorQuotation.findUnique({
      where: { id: quotationId },
      include: {
        items: true,
        statusHistory: { orderBy: { createdAt: 'desc' } },
        rfq: { select: { id: true, rfqNumber: true, title: true, status: true } },
      },
    });
    if (!quote || quote.vendorAccountId !== vendorAccountId) {
      throw new NotFoundException('Quotation not found.');
    }
    await this.accessService.assertStaffHasProfileAccess(quote.profileId, user, {
      locationId: quote.locationId ?? undefined,
    });
    return quote;
  }

  private async buildQuotationPdfResult(quotationId: string) {
    const quote = await this.prisma.vendorQuotation.findUnique({
      where: { id: quotationId },
      include: {
        items: true,
        rfq: {
          select: {
            id: true,
            rfqNumber: true,
            title: true,
            buyerBranch: { select: { name: true } },
          },
        },
        profile: { select: { id: true, name: true } },
        location: {
          select: { name: true, address: true, postcode: true },
        },
        vendorAccount: {
          select: {
            id: true,
            organization: { select: { name: true, abn: true } },
          },
        },
        buyerOrganization: {
          select: { name: true, abn: true },
        },
      },
    });
    if (!quote) {
      throw new NotFoundException('Quotation not found.');
    }

    const buffer = buildVendorQuotationPdfBuffer({
      quoteNumber: quote.quoteNumber,
      version: quote.version,
      status: quote.status,
      createdAt: quote.createdAt,
      validUntil: quote.validUntil,
      currency: quote.currency,
      subtotalMinor: quote.subtotalMinor,
      taxMinor: quote.taxMinor,
      totalMinor: quote.totalMinor,
      vendorNotes: quote.vendorNotes,
      rfqNumber: quote.rfq.rfqNumber,
      rfqTitle: quote.rfq.title,
      vendorProfileName: quote.profile.name,
      vendorOrganizationName: quote.vendorAccount.organization.name,
      vendorAbn: quote.vendorAccount.organization.abn,
      vendorLocationName: quote.location?.name ?? null,
      vendorLocationAddress: quote.location?.address ?? null,
      vendorPostcode: quote.location?.postcode ?? null,
      buyerOrganizationName: quote.buyerOrganization.name,
      buyerAbn: quote.buyerOrganization.abn,
      buyerBranchName: quote.rfq.buyerBranch?.name ?? null,
      items: quote.items,
    });

    return {
      filename: `${quote.quoteNumber}-v${quote.version}.pdf`,
      buffer,
    };
  }

  async getVendorQuotationPdf(
    user: AuthenticatedOrgUser,
    vendorAccountId: string,
    quotationId: string,
  ) {
    await this.getVendorQuotation(user, vendorAccountId, quotationId);
    return this.buildQuotationPdfResult(quotationId);
  }

  async getBuyerQuotationPdf(
    user: AuthenticatedOrgUser,
    rfqId: string,
    quotationId: string,
    buyerContext: BuyerAccessContext,
  ) {
    if (!user?.organizationId) {
      throw new ForbiddenException('Organization context is required.');
    }
    if (!buyerContext) {
      throw new ForbiddenException('Buyer context is required.');
    }
    await assertBuyerRfqBranchAccess(
      this.prisma,
      {
        userId: user.id,
        organizationId: user.organizationId,
        orgRole: buyerContext.orgRole,
        permissions: buyerContext.permissions,
      },
      rfqId,
    );
    await this.rfqService.syncLazyExpiry(rfqId);

    const quote = await this.prisma.vendorQuotation.findUnique({
      where: { id: quotationId },
      select: {
        id: true,
        rfqId: true,
        buyerOrganizationId: true,
        status: true,
      },
    });
    if (
      !quote ||
      quote.rfqId !== rfqId ||
      quote.status === VendorQuotationStatus.DRAFT
    ) {
      throw new NotFoundException('Quotation not found.');
    }
    if (quote.buyerOrganizationId !== user.organizationId) {
      throw new ForbiddenException('You do not have access to this quotation.');
    }

    return this.buildQuotationPdfResult(quotationId);
  }

  async listBuyerQuotationsForRfq(
    user: AuthenticatedOrgUser,
    rfqId: string,
    buyerContext: BuyerAccessContext,
  ) {
    if (!user?.organizationId) {
      throw new ForbiddenException('Organization context is required.');
    }
    if (!buyerContext) {
      throw new ForbiddenException('Buyer context is required.');
    }
    await this.rfqService.getBuyerRfq(user, rfqId, buyerContext);

    return this.prisma.vendorQuotation.findMany({
      where: {
        rfqId,
        buyerOrganizationId: user.organizationId,
        status: { not: VendorQuotationStatus.DRAFT },
      },
      orderBy: [{ createdAt: 'desc' }, { version: 'desc' }],
      include: {
        vendorAccount: {
          select: {
            id: true,
            organization: { select: { id: true, name: true } },
          },
        },
        profile: { select: { id: true, name: true, slug: true } },
        items: true,
      },
    });
  }

  async getBuyerQuotationAndMarkViewed(
    user: AuthenticatedOrgUser,
    rfqId: string,
    quotationId: string,
    buyerContext: BuyerAccessContext,
  ) {
    if (!user?.organizationId) {
      throw new ForbiddenException('Organization context is required.');
    }
    if (!buyerContext) {
      throw new ForbiddenException('Buyer context is required.');
    }
    await assertBuyerRfqBranchAccess(
      this.prisma,
      {
        userId: user.id,
        organizationId: user.organizationId,
        orgRole: buyerContext.orgRole,
        permissions: buyerContext.permissions,
      },
      rfqId,
    );
    await this.rfqService.syncLazyExpiry(rfqId);

    const quote = await this.prisma.vendorQuotation.findUnique({
      where: { id: quotationId },
      include: {
        items: true,
        statusHistory: { orderBy: { createdAt: 'desc' } },
        vendorAccount: {
          select: {
            id: true,
            organization: { select: { id: true, name: true } },
          },
        },
        profile: { select: { id: true, name: true, slug: true } },
      },
    });
    if (
      !quote ||
      quote.rfqId !== rfqId ||
      quote.status === VendorQuotationStatus.DRAFT
    ) {
      throw new NotFoundException('Quotation not found.');
    }
    if (quote.buyerOrganizationId !== user.organizationId) {
      throw new ForbiddenException('You do not have access to this quotation.');
    }

    if (quote.status === VendorQuotationStatus.SUBMITTED) {
      const updated = await this.prisma.$transaction(async (tx) => {
        const res = await tx.vendorQuotation.updateMany({
          where: { id: quote.id, status: VendorQuotationStatus.SUBMITTED },
          data: { status: VendorQuotationStatus.VIEWED, viewedAt: new Date() },
        });
        if (res.count > 0) {
          await tx.vendorQuotationStatusHistory.create({
            data: {
              quotationId: quote.id,
              previousStatus: VendorQuotationStatus.SUBMITTED,
              newStatus: VendorQuotationStatus.VIEWED,
              reason: 'Buyer viewed quotation',
              actorUserId: user.id,
            },
          });
        }
        return tx.vendorQuotation.findUnique({
          where: { id: quote.id },
          include: {
            items: true,
            statusHistory: { orderBy: { createdAt: 'desc' } },
            vendorAccount: {
              select: {
                id: true,
                organization: { select: { id: true, name: true } },
              },
            },
            profile: { select: { id: true, name: true, slug: true } },
          },
        });
      });
      return updated!;
    }

    return quote;
  }

  async rejectQuotation(
    user: AuthenticatedOrgUser,
    rfqId: string,
    quotationId: string,
    dto: RejectQuotationDto,
    buyerContext: BuyerAccessContext,
  ) {
    if (!user?.organizationId) {
      throw new ForbiddenException('Organization context is required.');
    }
    if (!buyerContext) {
      throw new ForbiddenException('Buyer context is required.');
    }
    const buyerOrgId = user.organizationId;

    const updated = await this.prisma.$transaction(async (tx) => {
      if (typeof (tx as any).$queryRaw === 'function') {
        await tx.$queryRaw`SELECT id FROM "VendorRfq" WHERE id = ${rfqId} FOR UPDATE`;
        await tx.$queryRaw`SELECT id FROM "VendorRfqRecipient" WHERE id = (SELECT "recipientId" FROM "VendorQuotation" WHERE id = ${quotationId} AND "rfqId" = ${rfqId}) FOR UPDATE`;
        await tx.$queryRaw`SELECT id FROM "VendorQuotation" WHERE id = ${quotationId} FOR UPDATE`;
      }
      await assertBuyerRfqBranchAccess(
        tx as any,
        {
          userId: user.id,
          organizationId: buyerOrgId,
          orgRole: buyerContext.orgRole,
          permissions: buyerContext.permissions,
        },
        rfqId,
      );
      const quote = await tx.vendorQuotation.findUnique({
        where: { id: quotationId },
        include: { vendorAccount: { select: { organizationId: true } } },
      });
      if (
        !quote ||
        quote.rfqId !== rfqId ||
        quote.status === VendorQuotationStatus.DRAFT
      ) {
        throw new NotFoundException('Quotation not found.');
      }
      if (quote.buyerOrganizationId !== buyerOrgId) {
        throw new ForbiddenException(
          'You do not have access to reject this quotation.',
        );
      }
      if (
        quote.status !== VendorQuotationStatus.SUBMITTED &&
        quote.status !== VendorQuotationStatus.VIEWED
      ) {
        throw new BadRequestException(
          `Quotation cannot be rejected in status ${quote.status}.`,
        );
      }

      const saved = await tx.vendorQuotation.update({
        where: { id: quote.id },
        data: {
          status: VendorQuotationStatus.REJECTED,
          rejectionReason: dto.reason.trim(),
          rejectedAt: new Date(),
        },
      });

      await tx.vendorQuotationStatusHistory.create({
        data: {
          quotationId: saved.id,
          previousStatus: quote.status,
          newStatus: VendorQuotationStatus.REJECTED,
          reason: dto.reason.trim(),
          actorUserId: user.id,
        },
      });

      await tx.auditLog.create({
        data: {
          actorId: user.id,
          actorType: ActorType.USER,
          action: 'vendor.quotation.rejected',
          resourceType: 'VendorQuotation',
          resourceId: saved.id,
          changes: {
            previousStatus: quote.status,
            newStatus: VendorQuotationStatus.REJECTED,
            reason: dto.reason.trim(),
          },
        },
      });

      return { saved, vendorOrgId: quote.vendorAccount.organizationId };
    });

    await this.vendorNotifications.notifyOrganizationAdmins({
      organizationId: updated.vendorOrgId,
      type: 'VENDOR_QUOTATION_REJECTED',
      title: `Quotation Rejected: ${updated.saved.quoteNumber}`,
      body: `Buyer rejected quotation ${updated.saved.quoteNumber}: ${dto.reason.trim()}`,
      actionUrl: `/vendor/rfqs/${rfqId}`,
      metadata: { quotationId: updated.saved.id, rfqId },
      idempotencyPrefix: `vendor-quote-rejected:${updated.saved.id}`,
    });

    return updated.saved;
  }

  /**
   * Atomic "Accept & Create Order":
   * Locks RFQ and Quotation, validates non-expiry and ownership, marks Quotation ACCEPTED,
   * marks RFQ AWARDED, supersedes competing quotations, and creates VendorOrder in
   * PENDING_VENDOR_ACCEPTANCE. Does NOT consume First Order Allowance or reserve stock.
   */
  async acceptAndCreateOrder(
    user: AuthenticatedOrgUser,
    rfqId: string,
    quotationId: string,
    dto: AcceptAndCreateOrderDto,
    buyerContext: BuyerAccessContext,
  ) {
    if (!user?.organizationId) {
      throw new ForbiddenException('Organization context is required.');
    }
    if (!buyerContext) {
      throw new ForbiddenException('Buyer context is required.');
    }
    const buyerOrgId = user.organizationId;

    await this.rfqService.syncLazyExpiry(rfqId);

    const result = await this.prisma.$transaction(async (tx) => {
      if (typeof (tx as any).$queryRaw === 'function') {
        await tx.$queryRaw`SELECT id FROM "VendorRfq" WHERE id = ${rfqId} FOR UPDATE`;
        await tx.$queryRaw`SELECT id FROM "VendorRfqRecipient" WHERE id = (SELECT "recipientId" FROM "VendorQuotation" WHERE id = ${quotationId} AND "rfqId" = ${rfqId}) FOR UPDATE`;
        await tx.$queryRaw`SELECT id FROM "VendorQuotation" WHERE "rfqId" = ${rfqId} ORDER BY id FOR UPDATE`;
      }

      const rfq = await tx.vendorRfq.findUnique({ where: { id: rfqId } });
      if (!rfq) {
        throw new NotFoundException('RFQ not found.');
      }
      if (rfq.buyerOrganizationId !== buyerOrgId) {
        throw new ForbiddenException('You do not have access to this RFQ.');
      }
      await assertBuyerRfqBranchAccess(
        tx as any,
        {
          userId: user.id,
          organizationId: buyerOrgId,
          orgRole: buyerContext.orgRole,
          permissions: buyerContext.permissions,
        },
        rfqId,
      );
      if (
        rfq.status !== VendorRfqStatus.OPEN &&
        rfq.status !== VendorRfqStatus.QUOTED
      ) {
        throw new ConflictException(
          `RFQ cannot be awarded in status ${rfq.status}.`,
        );
      }
      if (rfq.expiresAt && rfq.expiresAt.getTime() <= Date.now()) {
        throw new BadRequestException('Cannot award an expired RFQ.');
      }

      const quote = await tx.vendorQuotation.findUnique({
        where: { id: quotationId },
        include: {
          vendorAccount: {
            select: {
              id: true,
              status: true,
              organizationId: true,
              allowFirstOrderWithoutRelationship: true,
            },
          },
          recipient: true,
          items: {
            include: {
              offering: {
                select: {
                  id: true,
                  type: true,
                  sku: true,
                  pricingModel: true,
                  inventoryMode: true,
                },
              },
            },
          },
        },
      });
      if (
        !quote ||
        quote.rfqId !== rfqId ||
        quote.buyerOrganizationId !== buyerOrgId
      ) {
        throw new NotFoundException('Quotation not found for this RFQ.');
      }
      if (
        quote.status !== VendorQuotationStatus.SUBMITTED &&
        quote.status !== VendorQuotationStatus.VIEWED
      ) {
        throw new ConflictException(
          `Quotation cannot be accepted in status ${quote.status}.`,
        );
      }
      if (quote.validUntil.getTime() <= Date.now()) {
        throw new BadRequestException('Cannot accept an expired quotation.');
      }
      if (quote.vendorAccount.status !== VendorAccountStatus.APPROVED) {
        throw new ForbiddenException(
          'Vendor account must be APPROVED to accept an award.',
        );
      }
      if (quote.currency !== 'AUD') throw new BadRequestException('Quotations support AUD only.');
      if (quote.items.length === 0) {
        throw new BadRequestException('Quotation has no line items.');
      }

      const recomputedSubtotal = quote.items.reduce(
        (sum, item) => sum + item.unitPriceMinor * item.quantity,
        0,
      );
      if (
        recomputedSubtotal !== quote.subtotalMinor ||
        quote.subtotalMinor + quote.taxMinor !== quote.totalMinor
      ) {
        throw new BadRequestException(
          'Quotation totals failed integrity verification.',
        );
      }

      const eligibilityChecker =
        this.allowanceService ??
        new VendorFirstOrderAllowanceService(this.prisma);
      const eligibility = await eligibilityChecker.checkEligibility(tx, {
        buyerOrganizationId: buyerOrgId,
        vendorAccount: quote.vendorAccount,
        profileId: quote.profileId,
        locationId: quote.locationId,
      });

      const now = new Date();
      const acceptedQuotation = await tx.vendorQuotation.update({
        where: { id: quote.id },
        data: {
          status: VendorQuotationStatus.ACCEPTED,
          acceptedAt: now,
        },
      });

      await tx.vendorQuotationStatusHistory.create({
        data: {
          quotationId: quote.id,
          previousStatus: quote.status,
          newStatus: VendorQuotationStatus.ACCEPTED,
          reason: 'Buyer accepted quotation and created procurement order',
          actorUserId: user.id,
        },
      });

      const competingQuotes = await tx.vendorQuotation.findMany({
        where: {
          rfqId,
          id: { not: quote.id },
          status: {
            in: [
              VendorQuotationStatus.DRAFT,
              VendorQuotationStatus.SUBMITTED,
              VendorQuotationStatus.VIEWED,
            ],
          },
        },
        include: {
          vendorAccount: { select: { organizationId: true } },
        },
      });

      if (competingQuotes.length > 0) {
        await tx.vendorQuotation.updateMany({
          where: { id: { in: competingQuotes.map((q) => q.id) } },
          data: {
            status: VendorQuotationStatus.SUPERSEDED,
            supersededAt: now,
          },
        });
        for (const comp of competingQuotes) {
          await tx.vendorQuotationStatusHistory.create({
            data: {
              quotationId: comp.id,
              previousStatus: comp.status,
              newStatus: VendorQuotationStatus.SUPERSEDED,
              reason: `RFQ awarded to quotation ${quote.quoteNumber}`,
              actorUserId: user.id,
            },
          });
        }
      }

      const awardedRfq = await tx.vendorRfq.update({
        where: { id: rfqId },
        data: {
          status: VendorRfqStatus.AWARDED,
          awardedAt: now,
        },
      });

      await tx.vendorRfqStatusHistory.create({
        data: {
          rfqId,
          previousStatus: rfq.status,
          newStatus: VendorRfqStatus.AWARDED,
          reason: `Awarded to quotation ${quote.quoteNumber}`,
          actorUserId: user.id,
        },
      });

      const orderItems = [];
      for (const item of quote.items) {
        let inventoryId: string | null = null;
        if (
          !item.isCustomItem &&
          item.offeringId &&
          item.offering &&
          item.offering.type === VendorOfferingType.PRODUCT &&
          item.offering.inventoryMode === VendorInventoryMode.FULL_INVENTORY
        ) {
          const inv =
            (quote.locationId
              ? await tx.vendorInventory.findFirst({
                  where: {
                    offeringId: item.offeringId,
                    locationId: quote.locationId,
                  },
                })
              : null) ||
            (await tx.vendorInventory.findFirst({
              where: { offeringId: item.offeringId, locationId: null },
            }));
          inventoryId = inv?.id ?? null;
        }

        orderItems.push({
          offeringId: item.isCustomItem ? null : item.offeringId,
          isCustomItem: item.isCustomItem,
          inventoryId,
          offeringName: item.itemName,
          description: item.description,
          offeringType: item.offering?.type ?? VendorOfferingType.PRODUCT,
          sku: item.offering?.sku ?? null,
          unitOfMeasure: item.unitOfMeasure,
          pricingModel:
            item.offering?.pricingModel ?? VendorPricingModel.QUOTE_REQUIRED,
          quantity: item.quantity,
          unitPriceMinor: item.unitPriceMinor,
          currency: item.currency,
          lineTotalMinor: item.lineTotalMinor,
          notes: item.notes,
        });
      }

      const order = await this.ordersService.createOrderFromAcceptedQuotation(
        tx,
        {
          quotationId: quote.id,
          buyerOrganizationId: buyerOrgId,
          buyerBranchId: rfq.buyerBranchId,
          vendorAccountId: quote.vendorAccountId,
          profileId: quote.profileId,
          locationId: quote.locationId,
          relationshipId: eligibility.relationship?.id ?? null,
          usedFirstOrderAllowance: eligibility.usedFirstOrderAllowance,
          currency: quote.currency,
          subtotalMinor: quote.subtotalMinor,
          totalMinor: quote.totalMinor,
          buyerNotes: dto.buyerNotes?.trim() ?? null,
          vendorNotes: quote.vendorNotes,
          actorUserId: user.id,
          items: orderItems,
        },
      );

      await tx.auditLog.create({
        data: {
          actorId: user.id,
          actorType: ActorType.USER,
          action: 'vendor.rfq.awarded_and_order_created',
          resourceType: 'VendorRfq',
          resourceId: rfqId,
          changes: {
            rfqNumber: rfq.rfqNumber,
            acceptedQuotationId: quote.id,
            quoteNumber: quote.quoteNumber,
            orderId: order.id,
            orderNumber: order.orderNumber,
          },
        },
      });

      return {
        rfq: awardedRfq,
        quotation: acceptedQuotation,
        order,
        winningVendorOrgId: quote.vendorAccount.organizationId,
        supersededOrgs: competingQuotes
          .filter((c) => c.status !== VendorQuotationStatus.DRAFT)
          .map((c) => ({
            quotationId: c.id,
            quoteNumber: c.quoteNumber,
            vendorOrgId: c.vendorAccount.organizationId,
          })),
      };
    });

    await this.vendorNotifications.notifyOrganizationAdmins({
      organizationId: result.winningVendorOrgId,
      type: 'VENDOR_QUOTATION_ACCEPTED',
      title: `Quotation Accepted & Order ${result.order.orderNumber} Created`,
      body: `Your quotation ${result.quotation.quoteNumber} was accepted. Please review and accept order ${result.order.orderNumber}.`,
      actionUrl: `/vendor/orders/${result.order.id}`,
      metadata: {
        rfqId,
        quotationId: result.quotation.id,
        orderId: result.order.id,
      },
      idempotencyPrefix: `vendor-quote-award:${result.quotation.id}`,
    });

    await Promise.allSettled(
      result.supersededOrgs.map((s) =>
        this.vendorNotifications.notifyOrganizationAdmins({
          organizationId: s.vendorOrgId,
          type: 'VENDOR_QUOTATION_SUPERSEDED',
          title: `Quotation Superseded: ${s.quoteNumber}`,
          body: `RFQ ${result.rfq.rfqNumber} was awarded to another supplier.`,
          actionUrl: `/vendor/rfqs/${rfqId}`,
          metadata: { rfqId, quotationId: s.quotationId },
          idempotencyPrefix: `vendor-quote-sup:${s.quotationId}`,
        }),
      ),
    );

    return {
      rfq: result.rfq,
      quotation: result.quotation,
      order: result.order,
    };
  }
}
