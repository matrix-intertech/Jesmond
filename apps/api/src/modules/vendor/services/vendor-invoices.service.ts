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
  VendorDisputeWorkflowStatus,
  VendorInvoiceDisputeCategory,
  VendorInvoiceStatus,
  VendorOfflinePaymentMethod,
  VendorOrderPaymentStatus,
  VendorOrderRefundStatus,
  VendorOrderStatus,
  VendorPaymentSource,
  VendorProcurementPaymentStatus,
} from '@prisma/client';
import { BuyerBranchScope } from '../guards/buyer-adjacent-branch.guard';
import { PrismaService } from '../../prisma/prisma.service';
import { StorageService } from '../../properties/core/storage.service';
import { AuthenticatedOrgUser } from './vendor-onboarding.service';
import { VendorAccessService } from './vendor-access.service';
import { VendorNotificationsService } from './vendor-notifications.service';
import {
  VendorAccessContext,
  hasVendorPermission,
} from '../guards/vendor-permission.guard';
import {
  CreateVendorInvoiceDto,
  ListVendorCreditSalesQueryDto,
  ListVendorInvoicesQueryDto,
  RaiseInvoiceDisputeDto,
  RecordInvoiceDirectPaymentDto,
  UpdateVendorInvoiceDto,
} from '../dto/vendor-invoice.dto';
import {
  ResolveDisputeDto,
  RespondToDisputeDto,
  UpdateDisputeReviewDto,
} from '../dto/vendor-phase5.dto';
import { buildVendorInvoicePdfBuffer } from '../utils/invoice-pdf.util';

const INVOICE_ELIGIBLE_ORDER_STATUSES: VendorOrderStatus[] = [
  VendorOrderStatus.ACCEPTED,
  VendorOrderStatus.IN_FULFILMENT,
  VendorOrderStatus.COMPLETED,
];

@Injectable()
export class VendorInvoicesService {
  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly accessService?: VendorAccessService,
    @Optional() private readonly vendorNotifications?: VendorNotificationsService,
    @Optional() private readonly storage?: StorageService,
  ) {}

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
      select: { id: true, status: true },
    });
    if (!account) {
      throw new ForbiddenException('VendorAccount not found for organization.');
    }
    return {
      organizationId,
      vendorAccountId: account.id,
      vendorAccountStatus: account.status,
    };
  }

  private computePaymentAndEffectiveStatus(invoice: {
    id?: string;
    status: VendorInvoiceStatus;
    currency?: string;
    totalMinor: number;
    dueDate: Date | string;
    order?: {
      isCreditOrder?: boolean;
      paymentStatus?: VendorProcurementPaymentStatus;
      invoices?: Array<{ id: string; status: VendorInvoiceStatus }>;
      payments?: Array<{
        id?: string;
        invoiceId?: string | null;
        amountMinor: number;
        currency?: string;
        status: VendorOrderPaymentStatus;
        externalReference?: string | null;
        paidAt?: Date | string;
      }>;
      refunds?: Array<{
        invoiceId?: string | null;
        amountMinor: number;
        currency?: string;
        status: VendorOrderRefundStatus;
      }>;
    } | null;
  }) {
    const allPayments = invoice.order?.payments ?? [];
    const refunds = invoice.order?.refunds ?? [];
    const invoiceCurrency = invoice.currency?.toUpperCase();
    const activeInvoices = (invoice.order?.invoices ?? []).filter(
      (i) => i.status !== VendorInvoiceStatus.CANCELLED,
    );
    const allowUnlinkedPayments = activeInvoices.length <= 1;
    const payments = allPayments.filter((p) => {
      if (p.invoiceId && invoice.id) {
        return p.invoiceId === invoice.id;
      }
      return !p.invoiceId && allowUnlinkedPayments;
    });

    let confirmedPaidMinor = 0;
    let pendingVerificationMinor = 0;
    let disputedMinor = 0;
    let latestConfirmedPayment: {
      externalReference?: string | null;
      paidAt?: Date | string;
    } | null = null;

    for (const p of payments) {
      if (invoiceCurrency && p.currency && p.currency.toUpperCase() !== invoiceCurrency) {
        continue;
      }
      if (p.status === VendorOrderPaymentStatus.CONFIRMED) {
        confirmedPaidMinor += p.amountMinor;
        if (
          !latestConfirmedPayment ||
          (p.paidAt &&
            latestConfirmedPayment.paidAt &&
            new Date(p.paidAt).getTime() >
              new Date(latestConfirmedPayment.paidAt).getTime())
        ) {
          latestConfirmedPayment = p;
        }
      } else if (p.status === VendorOrderPaymentStatus.PENDING_VERIFICATION) {
        pendingVerificationMinor += p.amountMinor;
      } else if (p.status === VendorOrderPaymentStatus.DISPUTED) {
        disputedMinor += p.amountMinor;
      }
    }

    let refundedMinor = 0;
    for (const r of refunds) {
      if (!r.invoiceId || !invoice.id || r.invoiceId !== invoice.id) {
        continue;
      }
      if (invoiceCurrency && r.currency && r.currency.toUpperCase() !== invoiceCurrency) {
        continue;
      }
      if (r.status === VendorOrderRefundStatus.CONFIRMED_BY_BUYER) {
        refundedMinor += r.amountMinor;
      }
    }

    const isCancelled = invoice.status === VendorInvoiceStatus.CANCELLED;
    const effectivePaidMinor = Math.max(0, confirmedPaidMinor - refundedMinor);
    const balanceDueMinor = isCancelled
      ? 0
      : Math.max(0, invoice.totalMinor - effectivePaidMinor);

    const due =
      invoice.dueDate instanceof Date
        ? invoice.dueDate
        : new Date(invoice.dueDate);
    const pastDue = !Number.isNaN(due.getTime()) && due.getTime() < Date.now();

    let effectiveStatus: VendorInvoiceStatus = invoice.status;
    let isOverdue = false;
    if (
      invoice.status !== VendorInvoiceStatus.DRAFT &&
      invoice.status !== VendorInvoiceStatus.CANCELLED
    ) {
      if (effectivePaidMinor >= invoice.totalMinor && invoice.totalMinor > 0) {
        effectiveStatus = VendorInvoiceStatus.PAID;
      } else if (effectivePaidMinor > 0) {
        effectiveStatus = VendorInvoiceStatus.PARTIALLY_PAID;
        isOverdue = pastDue;
      } else if (pastDue) {
        effectiveStatus = VendorInvoiceStatus.OVERDUE;
        isOverdue = true;
      } else {
        effectiveStatus = VendorInvoiceStatus.SUBMITTED;
      }
    }

    let paymentStatus: VendorProcurementPaymentStatus =
      VendorProcurementPaymentStatus.UNPAID;
    if (effectivePaidMinor >= invoice.totalMinor && invoice.totalMinor > 0) {
      paymentStatus = VendorProcurementPaymentStatus.PAID;
    } else if (isOverdue) {
      paymentStatus = VendorProcurementPaymentStatus.OVERDUE;
    } else if (effectivePaidMinor > 0) {
      paymentStatus = VendorProcurementPaymentStatus.PARTIALLY_PAID;
    }

    const isCreditInvoice = !isCancelled && balanceDueMinor > 0;

    return {
      effectiveStatus,
      paymentStatus,
      isCreditInvoice,
      isOverdue,
      amountPaidMinor: confirmedPaidMinor,
      pendingVerificationMinor,
      disputedMinor,
      refundedMinor,
      netConfirmedPaidMinor: confirmedPaidMinor - refundedMinor,
      balanceDueMinor,
      latestPaymentReference: latestConfirmedPayment?.externalReference ?? null,
      latestPaymentDate: latestConfirmedPayment?.paidAt ?? null,
    };
  }

  private async recalculateOrderPaymentAndCredit(
    tx: Prisma.TransactionClient,
    orderId: string,
    actorUserId: string,
    reason: string,
  ) {
    if (typeof (tx.vendorOrder as any)?.update !== 'function') {
      return;
    }

    const order = await tx.vendorOrder.findUnique({
      where: { id: orderId },
      select: {
        id: true,
        status: true,
        currency: true,
        totalMinor: true,
        paymentStatus: true,
        isCreditOrder: true,
        payments: {
          where: { status: VendorOrderPaymentStatus.CONFIRMED },
          select: { id: true, amountMinor: true, currency: true },
        },
        refunds: {
          where: { status: VendorOrderRefundStatus.CONFIRMED_BY_BUYER },
          select: { amountMinor: true, currency: true },
        },
        invoices: {
          where: { status: { not: VendorInvoiceStatus.CANCELLED } },
          select: { id: true, status: true, totalMinor: true, dueDate: true },
        },
      },
    });
    if (!order) return;

    const orderCurrency = order.currency?.toUpperCase();
    const confirmedOrderPaymentsMinor = (order.payments ?? []).reduce(
      (sum, p) => {
        if (orderCurrency && p.currency && p.currency.toUpperCase() !== orderCurrency) {
          return sum;
        }
        return sum + p.amountMinor;
      },
      0,
    );
    const refundedOrderMinor = (order.refunds ?? []).reduce((sum, r) => {
      if (orderCurrency && r.currency && r.currency.toUpperCase() !== orderCurrency) {
        return sum;
      }
      return sum + r.amountMinor;
    }, 0);
    const netConfirmedOrderPaymentsMinor = Math.max(
      0,
      confirmedOrderPaymentsMinor - refundedOrderMinor,
    );

    const activeInvoices = order.invoices ?? [];
    const activeInvoicesTotalMinor = activeInvoices.reduce(
      (sum, inv) => sum + inv.totalMinor,
      0,
    );
    const totalObligationMinor = Math.max(
      order.totalMinor ?? 0,
      activeInvoicesTotalMinor,
    );
    const isCancelledOrRejected =
      order.status === VendorOrderStatus.CANCELLED ||
      order.status === VendorOrderStatus.REJECTED;
    const aggregateOutstandingMinor = isCancelledOrRejected
      ? 0
      : Math.max(0, totalObligationMinor - netConfirmedOrderPaymentsMinor);

    const nextIsCreditOrder =
      !isCancelledOrRejected && aggregateOutstandingMinor > 0;

    const nowMs = Date.now();
    const hasOverdueActiveInvoice = activeInvoices.some((inv) => {
      if (inv.status === VendorInvoiceStatus.DRAFT) return false;
      const due = inv.dueDate instanceof Date ? inv.dueDate : new Date(inv.dueDate);
      return !Number.isNaN(due.getTime()) && due.getTime() < nowMs;
    });

    let nextPaymentStatus: VendorProcurementPaymentStatus =
      VendorProcurementPaymentStatus.UNPAID;
    if (
      netConfirmedOrderPaymentsMinor >= totalObligationMinor &&
      totalObligationMinor > 0
    ) {
      nextPaymentStatus = VendorProcurementPaymentStatus.PAID;
    } else if (hasOverdueActiveInvoice && aggregateOutstandingMinor > 0) {
      nextPaymentStatus = VendorProcurementPaymentStatus.OVERDUE;
    } else if (netConfirmedOrderPaymentsMinor > 0) {
      nextPaymentStatus = VendorProcurementPaymentStatus.PARTIALLY_PAID;
    }

    const prevPaymentStatus =
      order.paymentStatus ?? VendorProcurementPaymentStatus.UNPAID;
    const prevIsCreditOrder = Boolean(order.isCreditOrder);

    if (
      prevPaymentStatus !== nextPaymentStatus ||
      prevIsCreditOrder !== nextIsCreditOrder
    ) {
      const now = new Date();
      await tx.vendorOrder.update({
        where: { id: order.id },
        data: {
          paymentStatus: nextPaymentStatus,
          isCreditOrder: nextIsCreditOrder,
          paymentUpdatedByUserId: actorUserId,
          paymentUpdatedAt: now,
        },
      });

      if (typeof (tx as any).vendorOrderPaymentAudit?.create === 'function') {
        await (tx as any).vendorOrderPaymentAudit.create({
          data: {
            orderId: order.id,
            previousPaymentStatus: prevPaymentStatus,
            newPaymentStatus: nextPaymentStatus,
            previousIsCreditOrder: prevIsCreditOrder,
            newIsCreditOrder: nextIsCreditOrder,
            reason,
            actorUserId,
          },
        });
      }
    }
  }

  private formatInvoiceSummary<
    T extends {
      status: VendorInvoiceStatus;
      currency?: string;
      totalMinor: number;
      dueDate: Date | string;
      createdByUser?: {
        id: string;
        firstName?: string | null;
        lastName?: string | null;
        email?: string | null;
      } | null;
      order?: {
        payments?: Array<any>;
        refunds?: Array<any>;
      } | null;
    },
  >(invoice: T) {
    const computed = this.computePaymentAndEffectiveStatus(invoice);
    const creator = invoice.createdByUser;
    const createdByName = creator
      ? [creator.firstName, creator.lastName].filter(Boolean).join(' ').trim() ||
        creator.email ||
        null
      : null;
    return {
      ...invoice,
      createdByName,
      effectiveStatus: computed.effectiveStatus,
      paymentStatus: computed.paymentStatus,
      isCreditInvoice: computed.isCreditInvoice,
      isOverdue: computed.isOverdue,
      amountPaidMinor: computed.amountPaidMinor,
      pendingVerificationMinor: computed.pendingVerificationMinor,
      disputedMinor: computed.disputedMinor,
      refundedMinor: computed.refundedMinor,
      netConfirmedPaidMinor: computed.netConfirmedPaidMinor,
      balanceDueMinor: computed.balanceDueMinor,
      latestPaymentReference: computed.latestPaymentReference,
      latestPaymentDate: computed.latestPaymentDate,
      ...(Array.isArray((invoice as any).disputes)
        ? { activeDispute: (invoice as any).disputes[0] ?? null }
        : {}),
    };
  }

  private async generateInvoiceNumber(tx: Prisma.TransactionClient): Promise<string> {
    const count = await tx.vendorInvoice.count();
    const seq = String(count + 1).padStart(5, '0');
    const year = new Date().getUTCFullYear();
    const suffix = Math.random().toString(36).slice(2, 6).toUpperCase();
    return `INV-${year}-${seq}-${suffix}`;
  }

  async createInvoice(
    user: AuthenticatedOrgUser,
    dto: CreateVendorInvoiceDto,
    vendorAccessContext?: VendorAccessContext,
  ) {
    const { vendorAccountId, vendorAccountStatus } =
      await this.assertVendorOrgContext(user);

    const dueDate = new Date(dto.dueDate);
    if (Number.isNaN(dueDate.getTime())) {
      throw new BadRequestException('Invalid dueDate');
    }

    const amountReceivedMinor = dto.amountReceivedMinor ?? 0;
    if (!Number.isInteger(amountReceivedMinor) || amountReceivedMinor < 0) {
      throw new BadRequestException(
        'amountReceivedMinor must be a non-negative integer.',
      );
    }

    if (amountReceivedMinor > 0) {
      if (vendorAccountStatus !== VendorAccountStatus.APPROVED) {
        throw new ForbiddenException(
          'Vendor account must be APPROVED to record confirmed payments.',
        );
      }
      if (dto.confirmDirectPayment === false) {
        throw new BadRequestException(
          'Explicit confirmation is required to record a direct vendor-received payment.',
        );
      }
      if (
        vendorAccessContext &&
        !vendorAccessContext.isOwner &&
        !hasVendorPermission(vendorAccessContext.permissions, 'vendor.payments.confirm')
      ) {
        throw new ForbiddenException(
          'Missing required vendor permission: vendor.payments.confirm',
        );
      }
    }

    let paidAt = new Date();
    if (dto.paymentDate !== undefined) {
      const parsedPaidAt = new Date(dto.paymentDate);
      if (Number.isNaN(parsedPaidAt.getTime())) {
        throw new BadRequestException('Invalid paymentDate');
      }
      paidAt = parsedPaidAt;
    }

    const created = await this.prisma.$transaction(async (tx) => {
      if (typeof (tx as any).$queryRaw === 'function') {
        await (tx as any).$queryRaw`SELECT id FROM "VendorOrder" WHERE id = ${dto.orderId} FOR UPDATE`;
      }

      const order = await tx.vendorOrder.findUnique({
        where: { id: dto.orderId },
        select: {
          id: true,
          orderNumber: true,
          vendorAccountId: true,
          buyerOrganizationId: true,
          profileId: true,
          locationId: true,
          status: true,
          currency: true,
          subtotalMinor: true,
          totalMinor: true,
        },
      });

      if (!order || order.vendorAccountId !== vendorAccountId) {
        throw new NotFoundException('Procurement order not found.');
      }

      if (this.accessService) {
        await this.accessService.assertStaffHasProfileAccess(
          order.profileId,
          user,
          { locationId: order.locationId ?? undefined },
        );
      }

      if (!INVOICE_ELIGIBLE_ORDER_STATUSES.includes(order.status)) {
        throw new BadRequestException(
          `Invoices can only be created for ACCEPTED, IN_FULFILMENT, or COMPLETED orders (current: ${order.status}).`,
        );
      }

      const activeOrderInvoices = await tx.vendorInvoice.findMany({
        where: {
          orderId: order.id,
          status: { not: VendorInvoiceStatus.CANCELLED },
        },
        select: { id: true, invoiceNumber: true, totalMinor: true },
      });
      const invoicedMinor = activeOrderInvoices.reduce(
        (sum, inv) => sum + inv.totalMinor,
        0,
      );
      const remainingInvoicableMinor = Math.max(
        0,
        order.totalMinor - invoicedMinor,
      );

      if (remainingInvoicableMinor <= 0) {
        const latestInv = activeOrderInvoices[0];
        const invoiceNumbers = activeOrderInvoices.map((inv) => inv.invoiceNumber);
        const message =
          invoiceNumbers.length === 1
            ? `An active invoice (${invoiceNumbers[0]}) already covers the full procurement order amount (${order.totalMinor}). Remaining invoiceable balance: 0.`
            : invoiceNumbers.length > 1
              ? `Active invoices (${invoiceNumbers.join(', ')}) already cover the full procurement order amount (${order.totalMinor}). Remaining invoiceable balance: 0.`
              : `Procurement order (${order.totalMinor}) is already fully invoiced. Remaining invoiceable balance: 0.`;
        throw new ConflictException({
          message,
          existingInvoiceId: latestInv?.id,
          existingInvoiceNumber: latestInv?.invoiceNumber,
          existingInvoiceNumbers: invoiceNumbers,
          orderTotalMinor: order.totalMinor,
          invoicedMinor,
          remainingInvoicableMinor: 0,
        });
      }

      const invoiceTotalMinor =
        dto.invoiceAmountMinor ?? remainingInvoicableMinor;
      if (!Number.isInteger(invoiceTotalMinor) || invoiceTotalMinor < 1) {
        throw new BadRequestException(
          'invoiceAmountMinor must be a positive integer.',
        );
      }
      if (invoiceTotalMinor > remainingInvoicableMinor) {
        throw new BadRequestException(
          `Invoice amount (${invoiceTotalMinor}) exceeds remaining uninvoiced order balance (${remainingInvoicableMinor}).`,
        );
      }

      if (amountReceivedMinor > invoiceTotalMinor) {
        throw new BadRequestException(
          `Amount received (${amountReceivedMinor}) cannot exceed invoice total (${invoiceTotalMinor}).`,
        );
      }

      if (
        amountReceivedMinor > 0 &&
        typeof (tx as any).vendorOrderPayment?.findMany === 'function'
      ) {
        const existingPayments = await tx.vendorOrderPayment.findMany({
          where: {
            orderId: order.id,
            status: {
              in: [
                VendorOrderPaymentStatus.CONFIRMED,
                VendorOrderPaymentStatus.PENDING_VERIFICATION,
                VendorOrderPaymentStatus.DISPUTED,
              ],
            },
          },
          select: { amountMinor: true },
        });
        const allocatedMinor = existingPayments.reduce(
          (sum, p) => sum + p.amountMinor,
          0,
        );
        if (allocatedMinor + amountReceivedMinor > order.totalMinor) {
          throw new ConflictException(
            `Payment of ${amountReceivedMinor} exceeds remaining allocatable order balance (${Math.max(0, order.totalMinor - allocatedMinor)}).`,
          );
        }
      }

      const invoiceNumber = await this.generateInvoiceNumber(tx);
      const initialStatus = dto.submitImmediately
        ? VendorInvoiceStatus.SUBMITTED
        : VendorInvoiceStatus.DRAFT;

      const createdInvoice = await tx.vendorInvoice.create({
        data: {
          invoiceNumber,
          orderId: order.id,
          vendorAccountId: order.vendorAccountId,
          buyerOrganizationId: order.buyerOrganizationId,
          profileId: order.profileId,
          status: initialStatus,
          currency: order.currency,
          subtotalMinor: invoiceTotalMinor,
          totalMinor: invoiceTotalMinor,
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
              isCreditOrder: true,
              paymentStatus: true,
              invoices: {
                where: { status: { not: VendorInvoiceStatus.CANCELLED } },
                select: { id: true, status: true },
              },
              payments: {
                select: {
                  id: true,
                  invoiceId: true,
                  amountMinor: true,
                  currency: true,
                  status: true,
                  paymentMethod: true,
                  paymentSource: true,
                  externalReference: true,
                  paidAt: true,
                },
              },
              refunds: { select: { invoiceId: true, amountMinor: true, currency: true, status: true } },
            },
          },
        },
      });

      let recordedPayment: any = null;
      if (amountReceivedMinor > 0) {
        recordedPayment = await tx.vendorOrderPayment.create({
          data: {
            orderId: order.id,
            invoiceId: createdInvoice.id,
            buyerOrganizationId: order.buyerOrganizationId,
            vendorAccountId: order.vendorAccountId,
            amountMinor: amountReceivedMinor,
            currency: order.currency,
            paymentMethod:
              dto.paymentMethod ?? VendorOfflinePaymentMethod.BANK_TRANSFER,
            paymentSource: VendorPaymentSource.VENDOR_DIRECT,
            status: VendorOrderPaymentStatus.CONFIRMED,
            externalReference: dto.paymentReference?.trim() || null,
            paidAt,
            notes: `Direct payment confirmed during invoice ${createdInvoice.invoiceNumber} creation`,
            recordedByUserId: user.id,
            verifiedByUserId: user.id,
            verifiedAt: new Date(),
          },
        });

        if (
          typeof (tx as any).vendorOrderPaymentStatusHistory?.create ===
          'function'
        ) {
          await tx.vendorOrderPaymentStatusHistory.create({
            data: {
              paymentId: recordedPayment.id,
              previousStatus: null,
              newStatus: VendorOrderPaymentStatus.CONFIRMED,
              reason: `Recorded during invoice ${createdInvoice.invoiceNumber} creation`,
              actorUserId: user.id,
            },
          });
        }
      }

      await this.recalculateOrderPaymentAndCredit(
        tx,
        order.id,
        user.id,
        `Invoice ${createdInvoice.invoiceNumber} created${
          amountReceivedMinor > 0
            ? ` with confirmed payment (${order.currency} ${(amountReceivedMinor / 100).toFixed(2)})`
            : ''
        }`,
      );

      await tx.auditLog.create({
        data: {
          actorId: user.id,
          actorType: ActorType.USER,
          action: 'vendor.invoice.create',
          resourceType: 'VendorInvoice',
          resourceId: createdInvoice.id,
          changes: {
            invoiceNumber: createdInvoice.invoiceNumber,
            orderId: order.id,
            status: createdInvoice.status,
            totalMinor: createdInvoice.totalMinor,
            amountReceivedMinor,
            paymentId: recordedPayment?.id ?? null,
          },
        },
      });

      if (recordedPayment && createdInvoice.order?.payments) {
        createdInvoice.order.payments = [
          recordedPayment,
          ...createdInvoice.order.payments,
        ];
      }

      return createdInvoice;
    });

    if (
      this.vendorNotifications &&
      (amountReceivedMinor > 0 || dto.submitImmediately)
    ) {
      const formattedSummary = this.formatInvoiceSummary(created);
      const isDirectPaid = amountReceivedMinor > 0;
      const isFullySettled = formattedSummary.balanceDueMinor === 0;
      await this.vendorNotifications.notifyOrganizationAdmins({
        organizationId: created.buyerOrganizationId,
        type: isDirectPaid
          ? 'VENDOR_DIRECT_PAYMENT_RECORDED'
          : 'VENDOR_INVOICE_SUBMITTED',
        title: isDirectPaid
          ? `Invoice ${created.invoiceNumber} Created with Confirmed Payment`
          : `New Invoice ${created.invoiceNumber} Submitted`,
        body: isDirectPaid
          ? `Vendor created invoice ${created.invoiceNumber} (${created.currency} ${(created.totalMinor / 100).toFixed(2)}) and confirmed direct receipt of ${created.currency} ${(amountReceivedMinor / 100).toFixed(2)}${isFullySettled ? ' (Fully Paid).' : '.'}`
          : `Vendor submitted invoice ${created.invoiceNumber} for ${created.currency} ${(created.totalMinor / 100).toFixed(2)}.`,
        actionUrl: `/portal/buyer/orders`,
        metadata: {
          invoiceId: created.id,
          orderId: created.orderId,
          amountReceivedMinor,
          balanceDueMinor: formattedSummary.balanceDueMinor,
        },
        idempotencyPrefix: `vendor-inv-create:${created.id}`,
      });
    }

    return this.formatInvoiceSummary(created);
  }

  async listVendorInvoices(
    user: AuthenticatedOrgUser,
    query: ListVendorInvoicesQueryDto,
    vendorAccessContext?: VendorAccessContext,
  ) {
    const { vendorAccountId } = await this.assertVendorOrgContext(user);

    const where: Prisma.VendorInvoiceWhereInput = {
      vendorAccountId,
      ...(query.orderId ? { orderId: query.orderId } : {}),
      ...(vendorAccessContext &&
      !vendorAccessContext.isOwner &&
      vendorAccessContext.businessScope === 'ASSIGNED_BUSINESSES'
        ? { profileId: { in: vendorAccessContext.assignedProfileIds } }
        : {}),
      ...(vendorAccessContext &&
      !vendorAccessContext.isOwner &&
      vendorAccessContext.branchScope === 'ASSIGNED_BRANCHES'
        ? {
            order: {
              OR: [
                { locationId: null },
                { locationId: { in: vendorAccessContext.assignedLocationIds } },
              ],
            },
          }
        : {}),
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
        createdByUser: {
          select: { id: true, firstName: true, lastName: true, email: true },
        },
        order: {
          select: {
            id: true,
            orderNumber: true,
            status: true,
            isCreditOrder: true,
            paymentStatus: true,
            invoices: {
              where: { status: { not: VendorInvoiceStatus.CANCELLED } },
              select: { id: true, status: true },
            },
            payments: {
              orderBy: { paidAt: 'desc' },
              select: {
                id: true,
                invoiceId: true,
                amountMinor: true,
                currency: true,
                status: true,
                paymentMethod: true,
                paymentSource: true,
                externalReference: true,
                paidAt: true,
              },
            },
            refunds: { select: { invoiceId: true, amountMinor: true, currency: true, status: true } },
          },
        },
        disputes: {
          orderBy: { createdAt: 'desc' },
          take: 1,
          select: {
            id: true,
            status: true,
            category: true,
            reason: true,
            description: true,
            disputedAmountMinor: true,
            evidenceFileName: true,
            vendorResponse: true,
            respondedAt: true,
            resolutionReason: true,
            resolvedAt: true,
            closedReason: true,
            closedAt: true,
            createdAt: true,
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
    vendorAccessContext?: VendorAccessContext,
  ) {
    const { vendorAccountId } = await this.assertVendorOrgContext(user);

    const where: Prisma.VendorInvoiceWhereInput = {
      vendorAccountId,
      status: {
        notIn: [VendorInvoiceStatus.DRAFT, VendorInvoiceStatus.CANCELLED],
      },
      ...(vendorAccessContext &&
      !vendorAccessContext.isOwner &&
      vendorAccessContext.businessScope === 'ASSIGNED_BUSINESSES'
        ? { profileId: { in: vendorAccessContext.assignedProfileIds } }
        : {}),
      ...(vendorAccessContext &&
      !vendorAccessContext.isOwner &&
      vendorAccessContext.branchScope === 'ASSIGNED_BRANCHES'
        ? {
            order: {
              OR: [
                { locationId: null },
                { locationId: { in: vendorAccessContext.assignedLocationIds } },
              ],
            },
          }
        : {}),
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
        createdByUser: {
          select: { id: true, firstName: true, lastName: true, email: true },
        },
        order: {
          select: {
            id: true,
            orderNumber: true,
            status: true,
            isCreditOrder: true,
            paymentStatus: true,
            invoices: {
              where: { status: { not: VendorInvoiceStatus.CANCELLED } },
              select: { id: true, status: true },
            },
            payments: {
              orderBy: { paidAt: 'desc' },
              select: {
                id: true,
                invoiceId: true,
                amountMinor: true,
                currency: true,
                status: true,
                paymentMethod: true,
                paymentSource: true,
                externalReference: true,
                paidAt: true,
              },
            },
            refunds: { select: { invoiceId: true, amountMinor: true, currency: true, status: true } },
          },
        },
        disputes: {
          orderBy: { createdAt: 'desc' },
          take: 1,
          select: {
            id: true,
            status: true,
            category: true,
            reason: true,
            description: true,
            disputedAmountMinor: true,
            evidenceFileName: true,
            vendorResponse: true,
            respondedAt: true,
            resolutionReason: true,
            resolvedAt: true,
            closedReason: true,
            closedAt: true,
            createdAt: true,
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
    allowedProfileIds?: string[],
  ) {
    const { vendorAccountId } = await this.assertVendorOrgContext(user);

    const where: Prisma.VendorOrderWhereInput = {
      vendorAccountId,
      status: { in: INVOICE_ELIGIBLE_ORDER_STATUSES },
      ...(allowedProfileIds
        ? { profileId: { in: allowedProfileIds } }
        : {}),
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
        invoices: {
          where: { status: { not: VendorInvoiceStatus.CANCELLED } },
          select: { id: true, totalMinor: true },
        },
        payments: {
          where: { status: VendorOrderPaymentStatus.CONFIRMED },
          select: { amountMinor: true, currency: true },
        },
        refunds: {
          where: { status: VendorOrderRefundStatus.CONFIRMED_BY_BUYER },
          select: { amountMinor: true, currency: true },
        },
      },
    });

    const eligible = orders
      .map((order) => {
        const invoicedMinor = (order.invoices ?? []).reduce(
          (sum, inv) => sum + inv.totalMinor,
          0,
        );
        const remainingInvoicableMinor = Math.max(
          0,
          order.totalMinor - invoicedMinor,
        );
        const confirmedMinor = (order.payments ?? []).reduce(
          (sum, p) => sum + p.amountMinor,
          0,
        );
        const refundedMinor = (order.refunds ?? []).reduce(
          (sum, r) => sum + r.amountMinor,
          0,
        );
        const netConfirmedMinor = Math.max(0, confirmedMinor - refundedMinor);
        const remainingPayableMinor = Math.max(
          0,
          order.totalMinor - netConfirmedMinor,
        );

        return {
          id: order.id,
          orderNumber: order.orderNumber,
          status: order.status,
          currency: order.currency,
          subtotalMinor: order.subtotalMinor,
          totalMinor: order.totalMinor,
          invoicedMinor,
          remainingInvoicableMinor,
          confirmedPaidMinor: netConfirmedMinor,
          remainingPayableMinor,
          createdAt: order.createdAt,
          buyerOrganization: order.buyerOrganization,
        };
      })
      .filter((o) => o.remainingInvoicableMinor > 0);

    return { items: eligible, total: eligible.length };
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
        createdByUser: {
          select: { id: true, firstName: true, lastName: true, email: true },
        },
        order: {
          include: {
            location: {
              select: { id: true, name: true, address: true, postcode: true },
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
                invoiceId: true,
                amountMinor: true,
                currency: true,
                paymentMethod: true,
                paymentSource: true,
                status: true,
                externalReference: true,
                paidAt: true,
                notes: true,
                disputeReason: true,
              },
            },
            invoices: {
              where: { status: { not: VendorInvoiceStatus.CANCELLED } },
              select: { id: true, status: true },
            },
            refunds: {
              orderBy: { refundedAt: 'desc' },
              select: {
                id: true,
                invoiceId: true,
                amountMinor: true,
                currency: true,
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

    if (this.accessService) {
      await this.accessService.assertStaffHasProfileAccess(
        invoice.profileId,
        user,
        { locationId: (invoice.order as any)?.locationId ?? undefined },
      );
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
      include: { order: { select: { locationId: true } } },
    });
    if (!existing || existing.vendorAccountId !== vendorAccountId) {
      throw new NotFoundException('Invoice not found.');
    }
    if (this.accessService) {
      await this.accessService.assertStaffHasProfileAccess(
        existing.profileId,
        user,
        { locationId: existing.order?.locationId ?? undefined },
      );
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
            invoices: {
              where: { status: { not: VendorInvoiceStatus.CANCELLED } },
              select: { id: true, status: true },
            },
            payments: {
              select: {
                invoiceId: true,
                amountMinor: true,
                status: true,
                currency: true,
                paidAt: true,
                externalReference: true,
              },
            },
            refunds: { select: { invoiceId: true, amountMinor: true, currency: true, status: true } },
          },
        },
        disputes: {
          orderBy: { createdAt: 'desc' },
          take: 1,
          select: {
            id: true,
            status: true,
            category: true,
            reason: true,
            description: true,
            disputedAmountMinor: true,
            evidenceFileName: true,
            vendorResponse: true,
            respondedAt: true,
            resolutionReason: true,
            resolvedAt: true,
            closedReason: true,
            closedAt: true,
            createdAt: true,
          },
        },
      },
    });

    return this.formatInvoiceSummary(updated);
  }

  async recordDirectInvoicePayment(
    user: AuthenticatedOrgUser,
    invoiceId: string,
    dto: RecordInvoiceDirectPaymentDto,
  ) {
    const { vendorAccountId, vendorAccountStatus } =
      await this.assertVendorOrgContext(user);

    if (vendorAccountStatus !== VendorAccountStatus.APPROVED) {
      throw new ForbiddenException(
        'Vendor account must be APPROVED to record confirmed payments.',
      );
    }

    if (!Number.isInteger(dto.amountMinor) || dto.amountMinor <= 0) {
      throw new BadRequestException(
        'amountMinor must be a positive integer.',
      );
    }

    let paidAt = new Date();
    if (dto.paymentDate !== undefined) {
      const parsedPaidAt = new Date(dto.paymentDate);
      if (Number.isNaN(parsedPaidAt.getTime())) {
        throw new BadRequestException('Invalid paymentDate');
      }
      paidAt = parsedPaidAt;
    }

    const { updatedInvoice, recordedPayment } = await this.prisma.$transaction(
      async (tx) => {
        const preLookup = await tx.vendorInvoice.findUnique({
          where: { id: invoiceId },
          select: { id: true, orderId: true, vendorAccountId: true },
        });
        if (!preLookup || preLookup.vendorAccountId !== vendorAccountId) {
          throw new NotFoundException('Invoice not found.');
        }

        if (typeof (tx as any).$queryRaw === 'function') {
          await (tx as any).$queryRaw`SELECT id FROM "VendorOrder" WHERE id = ${preLookup.orderId} FOR UPDATE`;
        }

        const existing = await tx.vendorInvoice.findUnique({
          where: { id: invoiceId },
          include: {
            buyerOrganization: { select: { id: true, name: true, abn: true } },
            profile: { select: { id: true, name: true } },
            order: {
              select: {
                id: true,
                orderNumber: true,
                status: true,
                profileId: true,
                locationId: true,
                totalMinor: true,
                currency: true,
                isCreditOrder: true,
                paymentStatus: true,
                invoices: {
                  where: { status: { not: VendorInvoiceStatus.CANCELLED } },
                  select: { id: true, status: true },
                },
                payments: {
                  orderBy: { paidAt: 'desc' },
                  select: {
                    id: true,
                    invoiceId: true,
                    amountMinor: true,
                    currency: true,
                    status: true,
                    paymentMethod: true,
                    paymentSource: true,
                    externalReference: true,
                    paidAt: true,
                  },
                },
                refunds: {
                  select: {
                    invoiceId: true,
                    amountMinor: true,
                    currency: true,
                    status: true,
                  },
                },
              },
            },
          },
        });

        if (!existing || existing.vendorAccountId !== vendorAccountId) {
          throw new NotFoundException('Invoice not found.');
        }

        if (this.accessService) {
          await this.accessService.assertStaffHasProfileAccess(
            existing.order.profileId,
            user,
            { locationId: existing.order.locationId ?? undefined },
          );
        }

        if (existing.status === VendorInvoiceStatus.CANCELLED) {
          throw new BadRequestException(
            'Cannot record payments on a CANCELLED invoice.',
          );
        }
        if (
          existing.order.status === VendorOrderStatus.CANCELLED ||
          existing.order.status === VendorOrderStatus.REJECTED
        ) {
          throw new BadRequestException(
            `Cannot record payments for ${existing.order.status} order.`,
          );
        }

        const computed = this.computePaymentAndEffectiveStatus(existing);
        if (computed.balanceDueMinor <= 0) {
          throw new ConflictException('Invoice is already fully paid.');
        }
        if (dto.amountMinor > computed.balanceDueMinor) {
          throw new ConflictException(
            `Payment amount (${dto.amountMinor}) exceeds invoice outstanding balance (${computed.balanceDueMinor}).`,
          );
        }

        const orderPayments = existing.order.payments ?? [];
        const orderAllocatedMinor = orderPayments
          .filter(
            (p) =>
              p.status === VendorOrderPaymentStatus.CONFIRMED ||
              p.status === VendorOrderPaymentStatus.PENDING_VERIFICATION ||
              p.status === VendorOrderPaymentStatus.DISPUTED,
          )
          .reduce((sum, p) => sum + p.amountMinor, 0);
        const orderRefundedMinor = (existing.order.refunds ?? [])
          .filter((r) => r.status === VendorOrderRefundStatus.CONFIRMED_BY_BUYER)
          .reduce((sum, r) => sum + r.amountMinor, 0);
        const netOrderAllocated = Math.max(
          0,
          orderAllocatedMinor - orderRefundedMinor,
        );
        if (netOrderAllocated + dto.amountMinor > existing.order.totalMinor) {
          throw new ConflictException(
            `Payment of ${dto.amountMinor} exceeds remaining allocatable order balance (${Math.max(0, existing.order.totalMinor - netOrderAllocated)}).`,
          );
        }

        const payment = await tx.vendorOrderPayment.create({
          data: {
            orderId: existing.orderId,
            invoiceId: existing.id,
            buyerOrganizationId: existing.buyerOrganizationId,
            vendorAccountId: existing.vendorAccountId,
            amountMinor: dto.amountMinor,
            currency: existing.currency,
            paymentMethod:
              dto.paymentMethod ?? VendorOfflinePaymentMethod.BANK_TRANSFER,
            paymentSource: VendorPaymentSource.VENDOR_DIRECT,
            status: VendorOrderPaymentStatus.CONFIRMED,
            externalReference: dto.paymentReference?.trim() || null,
            paidAt,
            notes:
              dto.notes?.trim() ||
              `Direct payment recorded on invoice ${existing.invoiceNumber}`,
            recordedByUserId: user.id,
            verifiedByUserId: user.id,
            verifiedAt: new Date(),
          },
        });

        if (
          typeof (tx as any).vendorOrderPaymentStatusHistory?.create ===
          'function'
        ) {
          await tx.vendorOrderPaymentStatusHistory.create({
            data: {
              paymentId: payment.id,
              previousStatus: null,
              newStatus: VendorOrderPaymentStatus.CONFIRMED,
              reason: `Direct payment recorded on invoice ${existing.invoiceNumber}`,
              actorUserId: user.id,
            },
          });
        }

        await this.recalculateOrderPaymentAndCredit(
          tx,
          existing.orderId,
          user.id,
          `Direct payment (${existing.currency} ${(dto.amountMinor / 100).toFixed(2)}) recorded on invoice ${existing.invoiceNumber}`,
        );

        await tx.auditLog.create({
          data: {
            actorId: user.id,
            actorType: ActorType.USER,
            action: 'vendor.invoice.payment_recorded',
            resourceType: 'VendorOrderPayment',
            resourceId: payment.id,
            changes: {
              invoiceId: existing.id,
              invoiceNumber: existing.invoiceNumber,
              orderId: existing.orderId,
              amountMinor: dto.amountMinor,
              paymentSource: VendorPaymentSource.VENDOR_DIRECT,
            },
          },
        });

        existing.order.payments = [payment as any, ...orderPayments];
        return { updatedInvoice: existing, recordedPayment: payment };
      },
    );

    const formatted = this.formatInvoiceSummary(updatedInvoice);

    if (this.vendorNotifications) {
      await this.vendorNotifications.notifyOrganizationAdmins({
        organizationId: updatedInvoice.buyerOrganizationId,
        type: 'VENDOR_DIRECT_PAYMENT_RECORDED',
        title: `Payment Recorded for Invoice ${updatedInvoice.invoiceNumber}`,
        body: `Vendor confirmed receipt of ${updatedInvoice.currency} ${(dto.amountMinor / 100).toFixed(2)} for invoice ${updatedInvoice.invoiceNumber}${formatted.balanceDueMinor === 0 ? ' (Fully Paid).' : '.'}`,
        actionUrl: `/portal/buyer/orders`,
        metadata: {
          invoiceId: updatedInvoice.id,
          orderId: updatedInvoice.orderId,
          paymentId: recordedPayment.id,
          amountMinor: dto.amountMinor,
          balanceDueMinor: formatted.balanceDueMinor,
        },
        idempotencyPrefix: `vendor-inv-pay:${recordedPayment.id}`,
      });

      if (formatted.balanceDueMinor === 0) {
        await this.vendorNotifications.notifyOrganizationAdmins({
          organizationId: updatedInvoice.buyerOrganizationId,
          type: 'VENDOR_INVOICE_PAID',
          title: `Invoice ${updatedInvoice.invoiceNumber} Fully Paid`,
          body: `Invoice ${updatedInvoice.invoiceNumber} is now fully paid.`,
          actionUrl: `/portal/buyer/orders`,
          metadata: {
            invoiceId: updatedInvoice.id,
            orderId: updatedInvoice.orderId,
          },
          idempotencyPrefix: `vendor-inv-paid:${updatedInvoice.id}`,
        });
      }
    }

    return formatted;
  }

  async submitInvoice(user: AuthenticatedOrgUser, invoiceId: string) {
    const { vendorAccountId } = await this.assertVendorOrgContext(user);

    const updated = await this.prisma.$transaction(async (tx) => {
      const existing = await tx.vendorInvoice.findUnique({
        where: { id: invoiceId },
        include: { order: { select: { locationId: true } } },
      });
      if (!existing || existing.vendorAccountId !== vendorAccountId) {
        throw new NotFoundException('Invoice not found.');
      }
      if (this.accessService) {
        await this.accessService.assertStaffHasProfileAccess(
          existing.profileId,
          user,
          { locationId: existing.order?.locationId ?? undefined },
        );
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
              invoices: {
                where: { status: { not: VendorInvoiceStatus.CANCELLED } },
                select: { id: true, status: true },
              },
              payments: {
                select: {
                  invoiceId: true,
                  amountMinor: true,
                  status: true,
                  currency: true,
                  paidAt: true,
                  externalReference: true,
                },
              },
              refunds: { select: { invoiceId: true, amountMinor: true, currency: true, status: true } },
            },
          },
        },
      });

      await this.recalculateOrderPaymentAndCredit(
        tx,
        existing.orderId,
        user.id,
        `Invoice ${saved.invoiceNumber} submitted to buyer`,
      );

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
              locationId: true,
              status: true,
              invoices: {
                where: { status: { not: VendorInvoiceStatus.CANCELLED } },
                select: { id: true, status: true },
              },
              payments: {
                select: {
                  invoiceId: true,
                  amountMinor: true,
                  status: true,
                  currency: true,
                  paidAt: true,
                  externalReference: true,
                },
              },
              refunds: { select: { invoiceId: true, amountMinor: true, currency: true, status: true } },
            },
          },
        },
      });

      if (!existing || existing.vendorAccountId !== vendorAccountId) {
        throw new NotFoundException('Invoice not found.');
      }
      if (this.accessService) {
        await this.accessService.assertStaffHasProfileAccess(
          existing.profileId,
          user,
          { locationId: existing.order?.locationId ?? undefined },
        );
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
              invoices: {
                where: { status: { not: VendorInvoiceStatus.CANCELLED } },
                select: { id: true, status: true },
              },
              payments: {
                select: {
                  invoiceId: true,
                  amountMinor: true,
                  status: true,
                  currency: true,
                  paidAt: true,
                  externalReference: true,
                },
              },
              refunds: { select: { invoiceId: true, amountMinor: true, currency: true, status: true } },
            },
          },
        },
      });

      await this.recalculateOrderPaymentAndCredit(
        tx,
        existing.orderId,
        user.id,
        `Invoice ${saved.invoiceNumber} cancelled`,
      );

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

  private filterPaymentsForInvoice(invoice: any) {
    const allPayments = invoice.order?.payments ?? [];
    const activeInvoices = (invoice.order?.invoices ?? []).filter(
      (i: any) => i.status !== VendorInvoiceStatus.CANCELLED,
    );
    const allowUnlinked = activeInvoices.length <= 1;
    return allPayments.filter((p: any) => {
      if (p.status === 'CANCELLED') return false;
      if (p.invoiceId && invoice.id) return p.invoiceId === invoice.id;
      return !p.invoiceId && allowUnlinked;
    });
  }

  async getVendorInvoicePdf(user: AuthenticatedOrgUser, invoiceId: string) {
    const invoice = await this.getVendorInvoice(user, invoiceId);
    const buffer = buildVendorInvoicePdfBuffer({
      invoiceNumber: invoice.invoiceNumber,
      effectiveStatus: invoice.effectiveStatus,
      paymentStatus: invoice.paymentStatus,
      invoiceDate: invoice.invoiceDate,
      dueDate: invoice.dueDate,
      currency: invoice.currency,
      subtotalMinor: invoice.subtotalMinor,
      totalMinor: invoice.totalMinor,
      amountPaidMinor: invoice.amountPaidMinor,
      pendingVerificationMinor: invoice.pendingVerificationMinor,
      balanceDueMinor: invoice.balanceDueMinor,
      notes: invoice.notes,
      createdByName: (invoice as any).createdByName ?? null,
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
      payments: this.filterPaymentsForInvoice(invoice),
    });
    return {
      filename: `${invoice.invoiceNumber}.pdf`,
      buffer,
    };
  }

  // Buyer read-only endpoints (non-draft invoices for buyerOrganizationId only)
  async listBuyerInvoices(user: AuthenticatedOrgUser, scope?: BuyerBranchScope) {
    const buyerOrganizationId = this.assertOrgContext(user);

    const invoices = await this.prisma.vendorInvoice.findMany({
      where: {
        buyerOrganizationId,
        ...(scope && !scope.admin ? { order: { buyerBranchId: { in: scope.branchIds } } } : {}),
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
            invoices: {
              where: { status: { not: VendorInvoiceStatus.CANCELLED } },
              select: { id: true, status: true },
            },
            payments: {
              select: {
                invoiceId: true,
                amountMinor: true,
                status: true,
                currency: true,
                paidAt: true,
                externalReference: true,
              },
            },
            refunds: { select: { invoiceId: true, amountMinor: true, currency: true, status: true } },
          },
        },
        disputes: {
          orderBy: { createdAt: 'desc' },
          take: 1,
          select: {
            id: true,
            status: true,
            category: true,
            reason: true,
            description: true,
            disputedAmountMinor: true,
            evidenceFileName: true,
            vendorResponse: true,
            respondedAt: true,
            resolutionReason: true,
            resolvedAt: true,
            closedReason: true,
            closedAt: true,
            createdAt: true,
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
        createdByUser: {
          select: { id: true, firstName: true, lastName: true, email: true },
        },
        order: {
          include: {
            location: {
              select: { id: true, name: true, address: true, postcode: true },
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
            invoices: {
              where: { status: { not: VendorInvoiceStatus.CANCELLED } },
              select: { id: true, status: true },
            },
            payments: {
              orderBy: { paidAt: 'desc' },
              select: {
                id: true,
                invoiceId: true,
                amountMinor: true,
                currency: true,
                paymentMethod: true,
                paymentSource: true,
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
      paymentStatus: invoice.paymentStatus,
      invoiceDate: invoice.invoiceDate,
      dueDate: invoice.dueDate,
      currency: invoice.currency,
      subtotalMinor: invoice.subtotalMinor,
      totalMinor: invoice.totalMinor,
      amountPaidMinor: invoice.amountPaidMinor,
      pendingVerificationMinor: invoice.pendingVerificationMinor,
      balanceDueMinor: invoice.balanceDueMinor,
      notes: invoice.notes,
      createdByName: (invoice as any).createdByName ?? null,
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
      payments: this.filterPaymentsForInvoice(invoice),
    });
    return {
      filename: `${invoice.invoiceNumber}.pdf`,
      buffer,
    };
  }

  private async enrichInvoiceDispute(dispute: any) {
    const actorIds = Array.from(
      new Set(
        [
          dispute.raisedByUserId,
          dispute.respondedByUserId,
          dispute.resolvedByUserId,
          dispute.closedByUserId,
          ...(Array.isArray(dispute.history)
            ? dispute.history.map((h: any) => h.actorUserId)
            : []),
        ].filter(Boolean),
      ),
    ) as string[];

    const users =
      actorIds.length > 0 && typeof this.prisma.user?.findMany === 'function'
        ? await this.prisma.user.findMany({
            where: { id: { in: actorIds } },
            select: { id: true, firstName: true, lastName: true },
          })
        : [];
    const userMap = new Map(
      users.map((u) => {
        const name = [u.firstName, u.lastName].filter(Boolean).join(' ').trim();
        return [u.id, { id: u.id, name: name || 'Authorized User' }];
      }),
    );

    const { evidenceKey, ...rest } = dispute;
    return {
      ...rest,
      hasEvidence: Boolean(evidenceKey),
      raisedBy: userMap.get(dispute.raisedByUserId) ?? null,
      respondedBy: dispute.respondedByUserId
        ? (userMap.get(dispute.respondedByUserId) ?? null)
        : null,
      resolvedBy: dispute.resolvedByUserId
        ? (userMap.get(dispute.resolvedByUserId) ?? null)
        : null,
      closedBy: dispute.closedByUserId
        ? (userMap.get(dispute.closedByUserId) ?? null)
        : null,
      history: Array.isArray(dispute.history)
        ? dispute.history.map((h: any) => ({
            ...h,
            actor: userMap.get(h.actorUserId) ?? null,
          }))
        : [],
    };
  }

  async raiseBuyerInvoiceDispute(
    user: AuthenticatedOrgUser,
    invoiceId: string,
    dto: RaiseInvoiceDisputeDto,
    evidenceFile?: Express.Multer.File,
  ) {
    const buyerOrgId = this.assertOrgContext(user);
    const trimmedReason = dto.reason?.trim();
    if (!trimmedReason) {
      throw new BadRequestException('A dispute explanation is required.');
    }

    let uploadedEvidence: {
      key: string;
      fileName: string;
      mimeType: string;
      sizeBytes: number;
    } | null = null;
    if (evidenceFile) {
      if (evidenceFile.size > 10 * 1024 * 1024) {
        throw new BadRequestException(
          'Evidence attachment must be 10 MB or smaller.',
        );
      }
      if (!this.storage) {
        throw new BadRequestException('Attachment storage is not configured.');
      }
      const res = await this.storage.uploadVendorPaymentProof(
        buyerOrgId,
        invoiceId,
        evidenceFile,
      );
      uploadedEvidence = {
        key: res.key,
        fileName: evidenceFile.originalname,
        mimeType: res.mimeType,
        sizeBytes: res.sizeBytes,
      };
    }

    const result = await this.prisma.$transaction(async (tx) => {
      if (typeof (tx as any).$queryRaw === 'function') {
        await tx.$queryRaw`SELECT id FROM "VendorInvoice" WHERE id = ${invoiceId} FOR UPDATE`;
      }
      const invoice = await tx.vendorInvoice.findUnique({
        where: { id: invoiceId },
        include: {
          vendorAccount: { select: { organizationId: true } },
        },
      });
      if (!invoice) {
        throw new NotFoundException('Invoice not found.');
      }
      if (invoice.buyerOrganizationId !== buyerOrgId) {
        throw new ForbiddenException(
          'Only the buyer organization for this invoice may raise an invoice dispute.',
        );
      }
      if (
        invoice.status === VendorInvoiceStatus.DRAFT ||
        invoice.status === VendorInvoiceStatus.CANCELLED
      ) {
        throw new BadRequestException(
          `Invoices in ${invoice.status} status cannot be disputed.`,
        );
      }
      if (
        dto.disputedAmountMinor !== undefined &&
        dto.disputedAmountMinor > invoice.totalMinor
      ) {
        throw new BadRequestException(
          `Disputed amount (${dto.disputedAmountMinor}) cannot exceed invoice total (${invoice.totalMinor}).`,
        );
      }

      const existingActive = await tx.vendorInvoiceDispute.findFirst({
        where: {
          invoiceId: invoice.id,
          status: {
            in: [
              VendorDisputeWorkflowStatus.OPEN,
              VendorDisputeWorkflowStatus.UNDER_REVIEW,
              VendorDisputeWorkflowStatus.RESPONDED,
            ],
          },
        },
        select: { id: true },
      });
      if (existingActive) {
        throw new ConflictException(
          'An active dispute already exists for this invoice.',
        );
      }

      const created = await tx.vendorInvoiceDispute.create({
        data: {
          invoiceId: invoice.id,
          orderId: invoice.orderId,
          buyerOrganizationId: invoice.buyerOrganizationId,
          vendorAccountId: invoice.vendorAccountId,
          raisedByUserId: user.id,
          raisedByOrganizationId: buyerOrgId,
          category: dto.category ?? VendorInvoiceDisputeCategory.OTHER,
          reason: trimmedReason,
          description: dto.description?.trim() || null,
          disputedAmountMinor: dto.disputedAmountMinor ?? null,
          evidenceFileName: uploadedEvidence?.fileName ?? null,
          evidenceKey: uploadedEvidence?.key ?? null,
          evidenceMimeType: uploadedEvidence?.mimeType ?? null,
          evidenceSizeBytes: uploadedEvidence?.sizeBytes ?? null,
          status: VendorDisputeWorkflowStatus.OPEN,
        },
        include: { history: { orderBy: { createdAt: 'desc' } } },
      });

      await tx.vendorInvoiceDisputeHistory.create({
        data: {
          disputeId: created.id,
          previousStatus: null,
          newStatus: VendorDisputeWorkflowStatus.OPEN,
          note: trimmedReason,
          actorUserId: user.id,
          actorOrganizationId: buyerOrgId,
        },
      });

      await tx.auditLog.create({
        data: {
          actorId: user.id,
          actorType: ActorType.USER,
          action: 'vendor.invoice.disputed',
          resourceType: 'VendorInvoiceDispute',
          resourceId: created.id,
          changes: {
            invoiceId: invoice.id,
            invoiceNumber: invoice.invoiceNumber,
            category: created.category,
            reason: trimmedReason,
            disputedAmountMinor: created.disputedAmountMinor,
          },
        },
      });

      return {
        created,
        invoiceNumber: invoice.invoiceNumber,
        vendorOrgId: invoice.vendorAccount.organizationId,
      };
    });

    await this.vendorNotifications?.notifyOrganizationAdmins({
      organizationId: result.vendorOrgId,
      type: 'VENDOR_INVOICE_DISPUTED',
      title: `Invoice Disputed: ${result.invoiceNumber}`,
      body: `Buyer raised a dispute on invoice ${result.invoiceNumber}: ${trimmedReason}`,
      actionUrl: `/vendor/invoices/${invoiceId}`,
      metadata: { invoiceId, disputeId: result.created.id },
      idempotencyPrefix: `vendor-inv-disp:${result.created.id}`,
    });

    return this.enrichInvoiceDispute(result.created);
  }

  async getVendorInvoiceDispute(user: AuthenticatedOrgUser, invoiceId: string) {
    const invoice = await this.getVendorInvoice(user, invoiceId);
    const dispute = await this.prisma.vendorInvoiceDispute.findFirst({
      where: { invoiceId: invoice.id },
      orderBy: { createdAt: 'desc' },
      include: { history: { orderBy: { createdAt: 'desc' } } },
    });
    if (!dispute) {
      throw new NotFoundException('No dispute record found for this invoice.');
    }
    return this.enrichInvoiceDispute(dispute);
  }

  async getBuyerInvoiceDispute(user: AuthenticatedOrgUser, invoiceId: string) {
    const invoice = await this.getBuyerInvoice(user, invoiceId);
    const dispute = await this.prisma.vendorInvoiceDispute.findFirst({
      where: { invoiceId: invoice.id },
      orderBy: { createdAt: 'desc' },
      include: { history: { orderBy: { createdAt: 'desc' } } },
    });
    if (!dispute) {
      throw new NotFoundException('No dispute record found for this invoice.');
    }
    return this.enrichInvoiceDispute(dispute);
  }

  async markInvoiceDisputeUnderReview(
    user: AuthenticatedOrgUser,
    invoiceId: string,
    dto: UpdateDisputeReviewDto,
  ) {
    const { organizationId } = await this.assertVendorOrgContext(user);
    const updated = await this.prisma.$transaction(async (tx) => {
      if (typeof (tx as any).$queryRaw === 'function') {
        await tx.$queryRaw`SELECT id FROM "VendorInvoice" WHERE id = ${invoiceId} FOR UPDATE`;
      }
      const invoice = await tx.vendorInvoice.findUnique({
        where: { id: invoiceId },
        include: {
          vendorAccount: { select: { organizationId: true } },
          order: { select: { profileId: true, locationId: true } },
        },
      });
      if (!invoice || invoice.vendorAccount.organizationId !== organizationId) {
        throw new NotFoundException('Invoice not found.');
      }
      if (this.accessService) {
        await this.accessService.assertStaffHasProfileAccess(
          invoice.order.profileId,
          user,
          { locationId: invoice.order.locationId ?? undefined },
        );
      }

      const dispute = await tx.vendorInvoiceDispute.findFirst({
        where: { invoiceId },
        orderBy: { createdAt: 'desc' },
      });
      if (!dispute) {
        throw new NotFoundException('Invoice dispute not found.');
      }
      if (dispute.status !== VendorDisputeWorkflowStatus.OPEN) {
        throw new BadRequestException(
          `Only OPEN disputes can be moved to UNDER_REVIEW (current: ${dispute.status}).`,
        );
      }

      const saved = await tx.vendorInvoiceDispute.update({
        where: { id: dispute.id },
        data: {
          status: VendorDisputeWorkflowStatus.UNDER_REVIEW,
          assignedToUserId: user.id,
        },
        include: { history: { orderBy: { createdAt: 'desc' } } },
      });

      await tx.vendorInvoiceDisputeHistory.create({
        data: {
          disputeId: dispute.id,
          previousStatus: dispute.status,
          newStatus: VendorDisputeWorkflowStatus.UNDER_REVIEW,
          note: dto?.note?.trim() || 'Invoice dispute placed under review',
          actorUserId: user.id,
          actorOrganizationId: organizationId,
        },
      });

      return saved;
    });

    return this.enrichInvoiceDispute(updated);
  }

  async respondToInvoiceDispute(
    user: AuthenticatedOrgUser,
    invoiceId: string,
    dto: RespondToDisputeDto,
  ) {
    const { organizationId } = await this.assertVendorOrgContext(user);
    const responseText = dto.response?.trim();
    if (!responseText) {
      throw new BadRequestException('Response text is required.');
    }

    const result = await this.prisma.$transaction(async (tx) => {
      if (typeof (tx as any).$queryRaw === 'function') {
        await tx.$queryRaw`SELECT id FROM "VendorInvoice" WHERE id = ${invoiceId} FOR UPDATE`;
      }
      const invoice = await tx.vendorInvoice.findUnique({
        where: { id: invoiceId },
        include: {
          vendorAccount: { select: { organizationId: true } },
          order: { select: { profileId: true, locationId: true } },
        },
      });
      if (!invoice || invoice.vendorAccount.organizationId !== organizationId) {
        throw new NotFoundException('Invoice not found.');
      }
      if (this.accessService) {
        await this.accessService.assertStaffHasProfileAccess(
          invoice.order.profileId,
          user,
          { locationId: invoice.order.locationId ?? undefined },
        );
      }

      const dispute = await tx.vendorInvoiceDispute.findFirst({
        where: { invoiceId },
        orderBy: { createdAt: 'desc' },
      });
      if (!dispute) {
        throw new NotFoundException('Invoice dispute not found.');
      }
      if (
        dispute.status !== VendorDisputeWorkflowStatus.OPEN &&
        dispute.status !== VendorDisputeWorkflowStatus.UNDER_REVIEW
      ) {
        throw new BadRequestException(
          `Cannot respond to an invoice dispute in ${dispute.status} status.`,
        );
      }

      const saved = await tx.vendorInvoiceDispute.update({
        where: { id: dispute.id },
        data: {
          status: VendorDisputeWorkflowStatus.RESPONDED,
          vendorResponse: responseText,
          respondedByUserId: user.id,
          respondedAt: new Date(),
        },
        include: { history: { orderBy: { createdAt: 'desc' } } },
      });

      await tx.vendorInvoiceDisputeHistory.create({
        data: {
          disputeId: dispute.id,
          previousStatus: dispute.status,
          newStatus: VendorDisputeWorkflowStatus.RESPONDED,
          note: responseText,
          actorUserId: user.id,
          actorOrganizationId: organizationId,
        },
      });

      await tx.auditLog.create({
        data: {
          actorId: user.id,
          actorType: ActorType.USER,
          action: 'vendor.invoice_dispute.responded',
          resourceType: 'VendorInvoiceDispute',
          resourceId: dispute.id,
          changes: {
            previousStatus: dispute.status,
            newStatus: VendorDisputeWorkflowStatus.RESPONDED,
          },
        },
      });

      return {
        saved,
        invoiceNumber: invoice.invoiceNumber,
        buyerOrgId: invoice.buyerOrganizationId,
        orderId: invoice.orderId,
      };
    });

    await this.vendorNotifications?.notifyOrganizationAdmins({
      organizationId: result.buyerOrgId,
      type: 'VENDOR_INVOICE_DISPUTED',
      title: `Vendor Responded to Dispute on ${result.invoiceNumber}`,
      body: responseText,
      actionUrl: `/buyer/vendor/orders`,
      metadata: {
        invoiceId,
        orderId: result.orderId,
        disputeId: result.saved.id,
      },
      idempotencyPrefix: `vendor-inv-disp-resp:${result.saved.id}:${result.saved.respondedAt?.toISOString() ?? ''}`,
    });

    return this.enrichInvoiceDispute(result.saved);
  }

  async resolveInvoiceDispute(
    user: AuthenticatedOrgUser,
    side: 'BUYER' | 'VENDOR',
    invoiceId: string,
    dto: ResolveDisputeDto,
  ) {
    const orgId = this.assertOrgContext(user);
    const reasonText = dto.reason?.trim();
    if (!reasonText) {
      throw new BadRequestException('A resolution reason is required.');
    }

    const targetStatus =
      dto.resolution === 'CLOSED'
        ? VendorDisputeWorkflowStatus.CLOSED
        : VendorDisputeWorkflowStatus.RESOLVED;

    const result = await this.prisma.$transaction(async (tx) => {
      if (typeof (tx as any).$queryRaw === 'function') {
        await tx.$queryRaw`SELECT id FROM "VendorInvoice" WHERE id = ${invoiceId} FOR UPDATE`;
      }
      const invoice = await tx.vendorInvoice.findUnique({
        where: { id: invoiceId },
        include: {
          vendorAccount: { select: { organizationId: true } },
          order: { select: { profileId: true, locationId: true } },
        },
      });
      if (!invoice) {
        throw new NotFoundException('Invoice not found.');
      }

      if (side === 'BUYER') {
        if (invoice.buyerOrganizationId !== orgId) {
          throw new ForbiddenException(
            'You do not have access to resolve this invoice dispute.',
          );
        }
      } else {
        if (invoice.vendorAccount.organizationId !== orgId) {
          throw new ForbiddenException(
            'You do not have access to resolve this invoice dispute.',
          );
        }
        if (this.accessService) {
          await this.accessService.assertStaffHasProfileAccess(
            invoice.order.profileId,
            user,
            { locationId: invoice.order.locationId ?? undefined },
          );
        }
      }

      const dispute = await tx.vendorInvoiceDispute.findFirst({
        where: { invoiceId },
        orderBy: { createdAt: 'desc' },
      });
      if (!dispute) {
        throw new NotFoundException('Invoice dispute not found.');
      }
      if (
        dispute.status === VendorDisputeWorkflowStatus.RESOLVED ||
        dispute.status === VendorDisputeWorkflowStatus.CLOSED
      ) {
        throw new BadRequestException(
          `Invoice dispute is already ${dispute.status}.`,
        );
      }

      const now = new Date();
      const saved = await tx.vendorInvoiceDispute.update({
        where: { id: dispute.id },
        data: {
          status: targetStatus,
          ...(targetStatus === VendorDisputeWorkflowStatus.RESOLVED
            ? {
                resolutionReason: reasonText,
                resolvedByUserId: user.id,
                resolvedAt: now,
              }
            : {
                closedReason: reasonText,
                closedByUserId: user.id,
                closedAt: now,
              }),
        },
        include: { history: { orderBy: { createdAt: 'desc' } } },
      });

      await tx.vendorInvoiceDisputeHistory.create({
        data: {
          disputeId: dispute.id,
          previousStatus: dispute.status,
          newStatus: targetStatus,
          note: reasonText,
          actorUserId: user.id,
          actorOrganizationId: orgId,
        },
      });

      await tx.auditLog.create({
        data: {
          actorId: user.id,
          actorType: ActorType.USER,
          action:
            targetStatus === VendorDisputeWorkflowStatus.RESOLVED
              ? 'vendor.invoice_dispute.resolved'
              : 'vendor.invoice_dispute.closed',
          resourceType: 'VendorInvoiceDispute',
          resourceId: dispute.id,
          changes: {
            previousStatus: dispute.status,
            newStatus: targetStatus,
            reason: reasonText,
          },
        },
      });

      return {
        saved,
        invoiceNumber: invoice.invoiceNumber,
        notifyOrgId:
          side === 'BUYER'
            ? invoice.vendorAccount.organizationId
            : invoice.buyerOrganizationId,
        actionUrl: side === 'BUYER' ? `/vendor/invoices/${invoiceId}` : `/buyer/vendor/orders`,
      };
    });

    await this.vendorNotifications?.notifyOrganizationAdmins({
      organizationId: result.notifyOrgId,
      type: 'VENDOR_INVOICE_DISPUTED',
      title: `Invoice Dispute ${targetStatus}: ${result.invoiceNumber}`,
      body: reasonText,
      actionUrl: result.actionUrl,
      metadata: { invoiceId, disputeId: result.saved.id },
      idempotencyPrefix: `vendor-inv-disp-res:${result.saved.id}:${targetStatus}`,
    });

    return this.enrichInvoiceDispute(result.saved);
  }

  async getInvoiceDisputeEvidenceDownloadUrl(
    user: AuthenticatedOrgUser,
    side: 'BUYER' | 'VENDOR',
    invoiceId: string,
  ) {
    const dispute =
      side === 'BUYER'
        ? await this.getBuyerInvoiceDispute(user, invoiceId)
        : await this.getVendorInvoiceDispute(user, invoiceId);

    const raw = await this.prisma.vendorInvoiceDispute.findUnique({
      where: { id: dispute.id },
      select: { evidenceKey: true, evidenceFileName: true },
    });
    if (!raw?.evidenceKey) {
      throw new NotFoundException('No evidence attachment uploaded for this dispute.');
    }
    if (!this.storage) {
      throw new BadRequestException('Attachment storage is not configured.');
    }
    const downloadUrl = await this.storage.getSignedDownloadUrl(
      raw.evidenceKey,
      900,
    );
    return {
      disputeId: dispute.id,
      fileName: raw.evidenceFileName,
      downloadUrl,
    };
  }
}
