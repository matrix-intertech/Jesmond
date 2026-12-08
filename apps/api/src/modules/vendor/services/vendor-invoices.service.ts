import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  ActorType,
  Prisma,
  VendorInvoiceStatus,
  VendorOrderPaymentStatus,
  VendorOrderRefundStatus,
  VendorOrderStatus,
} from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { AuthenticatedOrgUser } from './vendor-onboarding.service';
import { VendorAccessService } from './vendor-access.service';
import {
  CreateVendorInvoiceDto,
  ListVendorCreditSalesQueryDto,
  ListVendorInvoicesQueryDto,
  UpdateVendorInvoiceDto,
} from '../dto/vendor-invoice.dto';
import { buildVendorInvoicePdfBuffer } from '../utils/invoice-pdf.util';

const INVOICE_ELIGIBLE_ORDER_STATUSES: VendorOrderStatus[] = [
  VendorOrderStatus.ACCEPTED,
  VendorOrderStatus.IN_FULFILMENT,
  VendorOrderStatus.COMPLETED,
];

@Injectable()
export class VendorInvoicesService {
  constructor(private readonly prisma: PrismaService) {}

  private assertOrgContext(user: AuthenticatedOrgUser): string {
    if (!user?.organizationId) {
      throw new ForbiddenException('Organization context is required.');
    }
    return user.organizationId;
  }

  private async assertVendorOrgContext(user: AuthenticatedOrgUser) {
    const organizationId = this.assertOrgContext(user);
    const account = await this.prisma.vendorAccount.findUnique({
      where: { organizationId },
      select: { id: true },
    });
    if (!account) {
      throw new ForbiddenException('VendorAccount not found for organization.');
    }
    return { organizationId, vendorAccountId: account.id };
  }

  private computePaymentAndEffectiveStatus(invoice: {
    status: VendorInvoiceStatus;
    currency?: string;
    totalMinor: number;
    dueDate: Date | string;
    order?: {
      payments?: Array<{
        amountMinor: number;
        currency?: string;
        status: VendorOrderPaymentStatus;
      }>;
      refunds?: Array<{
        amountMinor: number;
        currency?: string;
        status: VendorOrderRefundStatus;
      }>;
    } | null;
  }) {
    const payments = invoice.order?.payments ?? [];
    const refunds = invoice.order?.refunds ?? [];
    const invoiceCurrency = invoice.currency?.toUpperCase();

    let confirmedPaidMinor = 0;
    let pendingVerificationMinor = 0;
    let disputedMinor = 0;

    for (const p of payments) {
      if (invoiceCurrency && p.currency && p.currency.toUpperCase() !== invoiceCurrency) {
        continue;
      }
      if (p.status === VendorOrderPaymentStatus.CONFIRMED) {
        confirmedPaidMinor += p.amountMinor;
      } else if (p.status === VendorOrderPaymentStatus.PENDING_VERIFICATION) {
        pendingVerificationMinor += p.amountMinor;
      } else if (p.status === VendorOrderPaymentStatus.DISPUTED) {
        disputedMinor += p.amountMinor;
      }
    }

    let refundedMinor = 0;
    for (const r of refunds) {
      if (invoiceCurrency && r.currency && r.currency.toUpperCase() !== invoiceCurrency) {
        continue;
      }
      if (r.status === VendorOrderRefundStatus.CONFIRMED_BY_BUYER) {
        refundedMinor += r.amountMinor;
      }
    }

    const isCancelled = invoice.status === VendorInvoiceStatus.CANCELLED;
    const balanceDueMinor = isCancelled
      ? 0
      : Math.max(0, invoice.totalMinor - confirmedPaidMinor);

    let effectiveStatus: VendorInvoiceStatus = invoice.status;
    let isOverdue = false;
    if (
      invoice.status !== VendorInvoiceStatus.DRAFT &&
      invoice.status !== VendorInvoiceStatus.CANCELLED
    ) {
      const due =
        invoice.dueDate instanceof Date
          ? invoice.dueDate
          : new Date(invoice.dueDate);
      const pastDue = !Number.isNaN(due.getTime()) && due.getTime() < Date.now();
      if (confirmedPaidMinor >= invoice.totalMinor && invoice.totalMinor > 0) {
        effectiveStatus = VendorInvoiceStatus.PAID;
      } else if (confirmedPaidMinor > 0) {
        effectiveStatus = VendorInvoiceStatus.PARTIALLY_PAID;
        isOverdue = pastDue;
      } else if (pastDue) {
        effectiveStatus = VendorInvoiceStatus.OVERDUE;
        isOverdue = true;
      } else {
        effectiveStatus = VendorInvoiceStatus.SUBMITTED;
      }
    }

    return {
      effectiveStatus,
      isOverdue,
      amountPaidMinor: confirmedPaidMinor,
      pendingVerificationMinor,
      disputedMinor,
      refundedMinor,
      netConfirmedPaidMinor: confirmedPaidMinor - refundedMinor,
      balanceDueMinor,
    };
  }

  private formatInvoiceSummary<
    T extends {
      status: VendorInvoiceStatus;
      currency?: string;
      totalMinor: number;
      dueDate: Date | string;
      order?: {
        payments?: Array<any>;
        refunds?: Array<any>;
      } | null;
    },
  >(invoice: T) {
    const computed = this.computePaymentAndEffectiveStatus(invoice);
    return {
      ...invoice,
      effectiveStatus: computed.effectiveStatus,
      isOverdue: computed.isOverdue,
      amountPaidMinor: computed.amountPaidMinor,
      pendingVerificationMinor: computed.pendingVerificationMinor,
      disputedMinor: computed.disputedMinor,
      refundedMinor: computed.refundedMinor,
      netConfirmedPaidMinor: computed.netConfirmedPaidMinor,
      balanceDueMinor: computed.balanceDueMinor,
    };
  }

  private async generateInvoiceNumber(tx: Prisma.TransactionClient): Promise<string> {
    const count = await tx.vendorInvoice.count();
    const seq = String(count + 1).padStart(5, '0');
    const year = new Date().getUTCFullYear();
    const suffix = Math.random().toString(36).slice(2, 6).toUpperCase();
    return `INV-${year}-${seq}-${suffix}`;
  }

  async createInvoice(user: AuthenticatedOrgUser, dto: CreateVendorInvoiceDto) {
    const { vendorAccountId } = await this.assertVendorOrgContext(user);

    const dueDate = new Date(dto.dueDate);
    if (Number.isNaN(dueDate.getTime())) {
      throw new BadRequestException('Invalid dueDate');
    }

    const created = await this.prisma.$transaction(async (tx) => {
      const order = await tx.vendorOrder.findUnique({
        where: { id: dto.orderId },
        select: {
          id: true,
          orderNumber: true,
          vendorAccountId: true,
          buyerOrganizationId: true,
          profileId: true,
          status: true,
          currency: true,
          subtotalMinor: true,
          totalMinor: true,
        },
      });

      if (!order || order.vendorAccountId !== vendorAccountId) {
        throw new NotFoundException('Procurement order not found.');
      }

      if (!INVOICE_ELIGIBLE_ORDER_STATUSES.includes(order.status)) {
        throw new BadRequestException(
          `Invoices can only be created for ACCEPTED, IN_FULFILMENT, or COMPLETED orders (current: ${order.status}).`,
        );
      }

      const existingActive = await tx.vendorInvoice.findFirst({
        where: {
          orderId: order.id,
          status: { not: VendorInvoiceStatus.CANCELLED },
        },
        select: { id: true, invoiceNumber: true },
      });
      if (existingActive) {
        throw new ConflictException({
          message: `An active invoice (${existingActive.invoiceNumber}) already exists for this procurement order.`,
          existingInvoiceId: existingActive.id,
          existingInvoiceNumber: existingActive.invoiceNumber,
        });
      }

      const invoiceNumber = await this.generateInvoiceNumber(tx);
      const initialStatus = dto.submitImmediately
        ? VendorInvoiceStatus.SUBMITTED
        : VendorInvoiceStatus.DRAFT;

      const invoice = await tx.vendorInvoice.create({
        data: {
          invoiceNumber,
          orderId: order.id,
          vendorAccountId: order.vendorAccountId,
          buyerOrganizationId: order.buyerOrganizationId,
          profileId: order.profileId,
          status: initialStatus,
          currency: order.currency,
          subtotalMinor: order.subtotalMinor,
          totalMinor: order.totalMinor,
          dueDate,
          notes: dto.notes?.trim() || null,
          createdByUserId: user.id,
          ...(dto.submitImmediately
            ? { submittedAt: new Date(), submittedByUserId: user.id }
            : {}),
        },
        include: {
          buyerOrganization: { select: { id: true, name: true, abn: true } },
          profile: { select: { id: true, name: true } },
          order: {
            select: {
              id: true,
              orderNumber: true,
              status: true,
              payments: {
                select: {
                  id: true,
                  amountMinor: true,
                  status: true,
                  paymentMethod: true,
                  externalReference: true,
                  paidAt: true,
                },
              },
              refunds: { select: { amountMinor: true, status: true } },
            },
          },
        },
      });

      await tx.auditLog.create({
        data: {
          actorId: user.id,
          actorType: ActorType.USER,
          action: 'vendor.invoice.create',
          resourceType: 'VendorInvoice',
          resourceId: invoice.id,
          changes: {
            invoiceNumber: invoice.invoiceNumber,
            orderId: order.id,
            status: invoice.status,
            totalMinor: invoice.totalMinor,
          },
        },
      });

      return invoice;
    });

    return this.formatInvoiceSummary(created);
  }

  async listVendorInvoices(
    user: AuthenticatedOrgUser,
    query: ListVendorInvoicesQueryDto,
  ) {
    const { vendorAccountId } = await this.assertVendorOrgContext(user);

    const where: Prisma.VendorInvoiceWhereInput = {
      vendorAccountId,
      ...(query.orderId ? { orderId: query.orderId } : {}),
    };

    if (query.fromDate || query.toDate) {
      where.invoiceDate = {};
      if (query.fromDate) {
        const from = new Date(query.fromDate);
        if (!Number.isNaN(from.getTime())) where.invoiceDate.gte = from;
      }
      if (query.toDate) {
        const to = new Date(query.toDate);
        if (!Number.isNaN(to.getTime())) {
          to.setUTCHours(23, 59, 59, 999);
          where.invoiceDate.lte = to;
        }
      }
    }

    if (query.search?.trim()) {
      const q = query.search.trim();
      where.OR = [
        { invoiceNumber: { contains: q, mode: 'insensitive' } },
        { buyerOrganization: { name: { contains: q, mode: 'insensitive' } } },
        { order: { orderNumber: { contains: q, mode: 'insensitive' } } },
      ];
    }

    const rawInvoices = await this.prisma.vendorInvoice.findMany({
      where,
      orderBy: { invoiceDate: 'desc' },
      include: {
        buyerOrganization: { select: { id: true, name: true, abn: true } },
        profile: { select: { id: true, name: true } },
        order: {
          select: {
            id: true,
            orderNumber: true,
            status: true,
            payments: {
              orderBy: { paidAt: 'desc' },
              select: {
                id: true,
                amountMinor: true,
                currency: true,
                status: true,
                paymentMethod: true,
                externalReference: true,
                paidAt: true,
              },
            },
            refunds: { select: { amountMinor: true, status: true } },
          },
        },
      },
    });

    const formatted = rawInvoices.map((inv) => this.formatInvoiceSummary(inv));

    const summary = {
      total: formatted.length,
      draft: 0,
      submitted: 0,
      partiallyPaid: 0,
      paid: 0,
      overdue: 0,
      cancelled: 0,
    };

    for (const inv of formatted) {
      if (inv.effectiveStatus === VendorInvoiceStatus.DRAFT) summary.draft += 1;
      else if (inv.effectiveStatus === VendorInvoiceStatus.SUBMITTED)
        summary.submitted += 1;
      else if (inv.effectiveStatus === VendorInvoiceStatus.PARTIALLY_PAID)
        summary.partiallyPaid += 1;
      else if (inv.effectiveStatus === VendorInvoiceStatus.PAID)
        summary.paid += 1;
      else if (inv.effectiveStatus === VendorInvoiceStatus.OVERDUE)
        summary.overdue += 1;
      else if (inv.effectiveStatus === VendorInvoiceStatus.CANCELLED)
        summary.cancelled += 1;
    }

    const items = query.status
      ? formatted.filter((inv) => inv.effectiveStatus === query.status)
      : formatted;

    return { items, total: items.length, summary };
  }

  async listVendorCreditSales(
    user: AuthenticatedOrgUser,
    query: ListVendorCreditSalesQueryDto,
  ) {
    const { vendorAccountId } = await this.assertVendorOrgContext(user);

    const where: Prisma.VendorInvoiceWhereInput = {
      vendorAccountId,
      status: {
        notIn: [VendorInvoiceStatus.DRAFT, VendorInvoiceStatus.CANCELLED],
      },
    };

    if (query.dueFrom || query.dueTo) {
      where.dueDate = {};
      if (query.dueFrom) {
        const from = new Date(query.dueFrom);
        if (!Number.isNaN(from.getTime())) where.dueDate.gte = from;
      }
      if (query.dueTo) {
        const to = new Date(query.dueTo);
        if (!Number.isNaN(to.getTime())) {
          to.setUTCHours(23, 59, 59, 999);
          where.dueDate.lte = to;
        }
      }
    }

    if (query.search?.trim()) {
      const q = query.search.trim();
      where.OR = [
        { invoiceNumber: { contains: q, mode: 'insensitive' } },
        { buyerOrganization: { name: { contains: q, mode: 'insensitive' } } },
        { order: { orderNumber: { contains: q, mode: 'insensitive' } } },
      ];
    }

    const rawInvoices = await this.prisma.vendorInvoice.findMany({
      where,
      orderBy: [{ dueDate: 'asc' }, { invoiceDate: 'desc' }],
      include: {
        buyerOrganization: { select: { id: true, name: true, abn: true } },
        profile: { select: { id: true, name: true } },
        order: {
          select: {
            id: true,
            orderNumber: true,
            status: true,
            payments: {
              orderBy: { paidAt: 'desc' },
              select: {
                id: true,
                amountMinor: true,
                currency: true,
                status: true,
                paymentMethod: true,
                externalReference: true,
                paidAt: true,
              },
            },
            refunds: { select: { amountMinor: true, currency: true, status: true } },
          },
        },
      },
    });

    const formatted = rawInvoices.map((inv) => this.formatInvoiceSummary(inv));
    const currency = formatted[0]?.currency || 'AUD';

    const summary = {
      totalCreditSalesMinor: 0,
      totalOutstandingMinor: 0,
      partiallyPaidCount: 0,
      partiallyPaidBalanceMinor: 0,
      overdueAmountMinor: 0,
      overdueCount: 0,
      fullyPaidCount: 0,
      fullyPaidAmountMinor: 0,
    };

    for (const inv of formatted) {
      summary.totalCreditSalesMinor += inv.totalMinor;
      if (inv.effectiveStatus === VendorInvoiceStatus.PAID) {
        summary.fullyPaidCount += 1;
        summary.fullyPaidAmountMinor += inv.totalMinor;
      } else {
        summary.totalOutstandingMinor += inv.balanceDueMinor;
      }
      if (inv.effectiveStatus === VendorInvoiceStatus.PARTIALLY_PAID) {
        summary.partiallyPaidCount += 1;
        summary.partiallyPaidBalanceMinor += inv.balanceDueMinor;
      }
      if (inv.isOverdue && inv.balanceDueMinor > 0) {
        summary.overdueCount += 1;
        summary.overdueAmountMinor += inv.balanceDueMinor;
      }
    }

    let items = formatted;
    if (query.status) {
      items = items.filter((inv) => inv.effectiveStatus === query.status);
    }
    if (query.overdueOnly === 'true') {
      items = items.filter((inv) => inv.isOverdue && inv.balanceDueMinor > 0);
    }

    return { items, total: items.length, currency, summary };
  }

  async listEligibleOrders(
    user: AuthenticatedOrgUser,
    allowedLocationIds?: string[],
  ) {
    const { vendorAccountId } = await this.assertVendorOrgContext(user);

    const where: Prisma.VendorOrderWhereInput = {
      vendorAccountId,
      status: { in: INVOICE_ELIGIBLE_ORDER_STATUSES },
      invoices: {
        none: {
          status: { not: VendorInvoiceStatus.CANCELLED },
        },
      },
      ...(allowedLocationIds
        ? {
            OR: [
              { locationId: null },
              { locationId: { in: allowedLocationIds } },
            ],
          }
        : {}),
    };

    const orders = await this.prisma.vendorOrder.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        orderNumber: true,
        status: true,
        currency: true,
        subtotalMinor: true,
        totalMinor: true,
        createdAt: true,
        buyerOrganization: { select: { id: true, name: true } },
      },
    });

    return { items: orders, total: orders.length };
  }

  async getVendorInvoice(user: AuthenticatedOrgUser, invoiceId: string) {
    const { vendorAccountId } = await this.assertVendorOrgContext(user);

    const invoice = await this.prisma.vendorInvoice.findUnique({
      where: { id: invoiceId },
      include: {
        vendorAccount: {
          select: {
            id: true,
            organization: { select: { id: true, name: true, abn: true } },
          },
        },
        buyerOrganization: { select: { id: true, name: true, abn: true } },
        profile: { select: { id: true, name: true } },
        order: {
          include: {
            location: {
              select: { name: true, address: true, postcode: true },
            },
            items: {
              select: {
                id: true,
                offeringName: true,
                description: true,
                sku: true,
                unitOfMeasure: true,
                quantity: true,
                unitPriceMinor: true,
                lineTotalMinor: true,
              },
            },
            payments: {
              orderBy: { paidAt: 'desc' },
              select: {
                id: true,
                amountMinor: true,
                currency: true,
                paymentMethod: true,
                status: true,
                externalReference: true,
                paidAt: true,
                notes: true,
                disputeReason: true,
              },
            },
            refunds: {
              orderBy: { refundedAt: 'desc' },
              select: {
                id: true,
                amountMinor: true,
                status: true,
                refundMethod: true,
                refundedAt: true,
              },
            },
          },
        },
      },
    });

    if (!invoice || invoice.vendorAccountId !== vendorAccountId) {
      throw new NotFoundException('Invoice not found.');
    }

    return this.formatInvoiceSummary(invoice);
  }

  async updateDraftInvoice(
    user: AuthenticatedOrgUser,
    invoiceId: string,
    dto: UpdateVendorInvoiceDto,
  ) {
    const { vendorAccountId } = await this.assertVendorOrgContext(user);

    const existing = await this.prisma.vendorInvoice.findUnique({
      where: { id: invoiceId },
    });
    if (!existing || existing.vendorAccountId !== vendorAccountId) {
      throw new NotFoundException('Invoice not found.');
    }
    if (existing.status !== VendorInvoiceStatus.DRAFT) {
      throw new BadRequestException(
        'Only DRAFT invoices can be edited.',
      );
    }

    let dueDate: Date | undefined;
    if (dto.dueDate !== undefined) {
      dueDate = new Date(dto.dueDate);
      if (Number.isNaN(dueDate.getTime())) {
        throw new BadRequestException('Invalid dueDate');
      }
    }

    const updated = await this.prisma.vendorInvoice.update({
      where: { id: invoiceId },
      data: {
        ...(dueDate ? { dueDate } : {}),
        ...(dto.notes !== undefined ? { notes: dto.notes.trim() || null } : {}),
      },
      include: {
        buyerOrganization: { select: { id: true, name: true, abn: true } },
        profile: { select: { id: true, name: true } },
        order: {
          select: {
            id: true,
            orderNumber: true,
            status: true,
            payments: { select: { amountMinor: true, status: true } },
            refunds: { select: { amountMinor: true, status: true } },
          },
        },
      },
    });

    return this.formatInvoiceSummary(updated);
  }

  async submitInvoice(user: AuthenticatedOrgUser, invoiceId: string) {
    const { vendorAccountId } = await this.assertVendorOrgContext(user);

    const updated = await this.prisma.$transaction(async (tx) => {
      const existing = await tx.vendorInvoice.findUnique({
        where: { id: invoiceId },
      });
      if (!existing || existing.vendorAccountId !== vendorAccountId) {
        throw new NotFoundException('Invoice not found.');
      }
      if (existing.status !== VendorInvoiceStatus.DRAFT) {
        throw new BadRequestException(
          `Cannot submit invoice in status ${existing.status}.`,
        );
      }

      const saved = await tx.vendorInvoice.update({
        where: { id: invoiceId },
        data: {
          status: VendorInvoiceStatus.SUBMITTED,
          submittedAt: new Date(),
          submittedByUserId: user.id,
        },
        include: {
          buyerOrganization: { select: { id: true, name: true, abn: true } },
          profile: { select: { id: true, name: true } },
          order: {
            select: {
              id: true,
              orderNumber: true,
              status: true,
              payments: { select: { amountMinor: true, status: true } },
              refunds: { select: { amountMinor: true, status: true } },
            },
          },
        },
      });

      await tx.auditLog.create({
        data: {
          actorId: user.id,
          actorType: ActorType.USER,
          action: 'vendor.invoice.submit',
          resourceType: 'VendorInvoice',
          resourceId: saved.id,
          changes: {
            previousStatus: VendorInvoiceStatus.DRAFT,
            newStatus: VendorInvoiceStatus.SUBMITTED,
          },
        },
      });

      return saved;
    });

    return this.formatInvoiceSummary(updated);
  }

  async cancelInvoice(
    user: AuthenticatedOrgUser,
    invoiceId: string,
    reason?: string,
  ) {
    const { vendorAccountId } = await this.assertVendorOrgContext(user);

    const updated = await this.prisma.$transaction(async (tx) => {
      const existing = await tx.vendorInvoice.findUnique({
        where: { id: invoiceId },
        include: {
          order: {
            select: {
              id: true,
              orderNumber: true,
              status: true,
              payments: { select: { amountMinor: true, status: true } },
              refunds: { select: { amountMinor: true, status: true } },
            },
          },
        },
      });

      if (!existing || existing.vendorAccountId !== vendorAccountId) {
        throw new NotFoundException('Invoice not found.');
      }
      if (existing.status === VendorInvoiceStatus.CANCELLED) {
        throw new BadRequestException('Invoice is already cancelled.');
      }

      const computed = this.computePaymentAndEffectiveStatus(existing);
      if (computed.amountPaidMinor > 0) {
        throw new BadRequestException(
          'Cannot cancel an invoice that already has confirmed offline payments.',
        );
      }

      const saved = await tx.vendorInvoice.update({
        where: { id: invoiceId },
        data: {
          status: VendorInvoiceStatus.CANCELLED,
          cancelledAt: new Date(),
          cancellationReason: reason?.trim() || null,
        },
        include: {
          buyerOrganization: { select: { id: true, name: true, abn: true } },
          profile: { select: { id: true, name: true } },
          order: {
            select: {
              id: true,
              orderNumber: true,
              status: true,
              payments: { select: { amountMinor: true, status: true } },
              refunds: { select: { amountMinor: true, status: true } },
            },
          },
        },
      });

      await tx.auditLog.create({
        data: {
          actorId: user.id,
          actorType: ActorType.USER,
          action: 'vendor.invoice.cancel',
          resourceType: 'VendorInvoice',
          resourceId: saved.id,
          changes: {
            previousStatus: existing.status,
            newStatus: VendorInvoiceStatus.CANCELLED,
            reason: reason?.trim() || null,
          },
        },
      });

      return saved;
    });

    return this.formatInvoiceSummary(updated);
  }

  async getVendorInvoicePdf(user: AuthenticatedOrgUser, invoiceId: string) {
    const invoice = await this.getVendorInvoice(user, invoiceId);
    const buffer = buildVendorInvoicePdfBuffer({
      invoiceNumber: invoice.invoiceNumber,
      effectiveStatus: invoice.effectiveStatus,
      invoiceDate: invoice.invoiceDate,
      dueDate: invoice.dueDate,
      currency: invoice.currency,
      subtotalMinor: invoice.subtotalMinor,
      totalMinor: invoice.totalMinor,
      amountPaidMinor: invoice.amountPaidMinor,
      pendingVerificationMinor: invoice.pendingVerificationMinor,
      balanceDueMinor: invoice.balanceDueMinor,
      notes: invoice.notes,
      orderNumber: invoice.order.orderNumber,
      vendorProfileName: invoice.profile.name,
      vendorOrganizationName: invoice.vendorAccount.organization.name,
      vendorAbn: invoice.vendorAccount.organization.abn,
      vendorLocationName: (invoice.order as any)?.location?.name ?? null,
      vendorLocationAddress: (invoice.order as any)?.location?.address ?? null,
      vendorPostcode: (invoice.order as any)?.location?.postcode ?? null,
      buyerOrganizationName: invoice.buyerOrganization.name,
      buyerAbn: invoice.buyerOrganization.abn,
      items: invoice.order.items,
      payments: (invoice.order.payments ?? []).filter(
        (p: any) => p.status !== 'CANCELLED',
      ),
    });
    return {
      filename: `${invoice.invoiceNumber}.pdf`,
      buffer,
    };
  }

  // Buyer read-only endpoints (non-draft invoices for buyerOrganizationId only)
  async listBuyerInvoices(user: AuthenticatedOrgUser) {
    const buyerOrganizationId = this.assertOrgContext(user);

    const invoices = await this.prisma.vendorInvoice.findMany({
      where: {
        buyerOrganizationId,
        status: { not: VendorInvoiceStatus.DRAFT },
      },
      orderBy: { invoiceDate: 'desc' },
      include: {
        profile: { select: { id: true, name: true } },
        vendorAccount: {
          select: {
            id: true,
            organization: { select: { id: true, name: true, abn: true } },
          },
        },
        order: {
          select: {
            id: true,
            orderNumber: true,
            status: true,
            payments: { select: { amountMinor: true, status: true } },
            refunds: { select: { amountMinor: true, status: true } },
          },
        },
      },
    });

    const items = invoices.map((inv) => this.formatInvoiceSummary(inv));
    return { items, total: items.length };
  }

  async getBuyerInvoice(user: AuthenticatedOrgUser, invoiceId: string) {
    const buyerOrganizationId = this.assertOrgContext(user);

    const invoice = await this.prisma.vendorInvoice.findUnique({
      where: { id: invoiceId },
      include: {
        vendorAccount: {
          select: {
            id: true,
            organization: { select: { id: true, name: true, abn: true } },
          },
        },
        buyerOrganization: { select: { id: true, name: true, abn: true } },
        profile: { select: { id: true, name: true } },
        order: {
          include: {
            location: {
              select: { name: true, address: true, postcode: true },
            },
            items: {
              select: {
                id: true,
                offeringName: true,
                description: true,
                sku: true,
                unitOfMeasure: true,
                quantity: true,
                unitPriceMinor: true,
                lineTotalMinor: true,
              },
            },
            payments: {
              orderBy: { paidAt: 'desc' },
              select: {
                id: true,
                amountMinor: true,
                currency: true,
                paymentMethod: true,
                status: true,
                externalReference: true,
                paidAt: true,
                notes: true,
              },
            },
            refunds: {
              select: { amountMinor: true, status: true },
            },
          },
        },
      },
    });

    if (
      !invoice ||
      invoice.buyerOrganizationId !== buyerOrganizationId ||
      invoice.status === VendorInvoiceStatus.DRAFT
    ) {
      throw new ForbiddenException('Invoice not accessible for this buyer organization.');
    }

    return this.formatInvoiceSummary(invoice);
  }

  async getBuyerInvoicePdf(user: AuthenticatedOrgUser, invoiceId: string) {
    const invoice = await this.getBuyerInvoice(user, invoiceId);
    const buffer = buildVendorInvoicePdfBuffer({
      invoiceNumber: invoice.invoiceNumber,
      effectiveStatus: invoice.effectiveStatus,
      invoiceDate: invoice.invoiceDate,
      dueDate: invoice.dueDate,
      currency: invoice.currency,
      subtotalMinor: invoice.subtotalMinor,
      totalMinor: invoice.totalMinor,
      amountPaidMinor: invoice.amountPaidMinor,
      pendingVerificationMinor: invoice.pendingVerificationMinor,
      balanceDueMinor: invoice.balanceDueMinor,
      notes: invoice.notes,
      orderNumber: invoice.order.orderNumber,
      vendorProfileName: invoice.profile.name,
      vendorOrganizationName: invoice.vendorAccount.organization.name,
      vendorAbn: invoice.vendorAccount.organization.abn,
      vendorLocationName: (invoice.order as any)?.location?.name ?? null,
      vendorLocationAddress: (invoice.order as any)?.location?.address ?? null,
      vendorPostcode: (invoice.order as any)?.location?.postcode ?? null,
      buyerOrganizationName: invoice.buyerOrganization.name,
      buyerAbn: invoice.buyerOrganization.abn,
      items: invoice.order.items,
      payments: (invoice.order.payments ?? []).filter(
        (p: any) => p.status !== 'CANCELLED',
      ),
    });
    return {
      filename: `${invoice.invoiceNumber}.pdf`,
      buffer,
    };
  }
}
