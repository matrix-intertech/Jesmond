import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import {
  ActorType,
  Prisma,
  UserRole,
  VendorAccountStatus,
  VendorDisputeWorkflowStatus,
  VendorInvoiceStatus,
  VendorOrderPaymentStatus,
  VendorOrderRefundStatus,
  VendorOrderStatus,
  VendorPaymentDisputeCategory,
  VendorPaymentSource,
  VendorProcurementPaymentStatus,
} from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { StorageService } from '../../properties/core/storage.service';
import { buildVendorPaymentReceiptPdfBuffer } from '../utils/payment-receipt-pdf.util';
import {
  isBusinessRestricted,
  VendorAccessContext,
} from '../guards/vendor-permission.guard';
import {
  CancelVendorPaymentDto,
  ConfirmVendorPaymentDto,
  ConfirmVendorRefundDto,
  DisputeVendorPaymentDto,
  DisputeVendorRefundDto,
  ListVendorPaymentsQueryDto,
  ListVendorRefundsQueryDto,
  RecordVendorPaymentDto,
  RecordVendorRefundDto,
  ResolveDisputeDto,
  ResolveDisputedPaymentDto,
  RespondToDisputeDto,
  UpdateDisputeReviewDto,
} from '../dto/vendor-phase5.dto';
import { AuthenticatedOrgUser } from './vendor-onboarding.service';
import { VendorAccessService } from './vendor-access.service';
import { VendorNotificationsService } from './vendor-notifications.service';

@Injectable()
export class VendorPaymentsService {
  private readonly logger = new Logger(VendorPaymentsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly accessService: VendorAccessService,
    private readonly vendorNotifications: VendorNotificationsService,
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

  private async recalculateOrderPaymentAndCredit(
    tx: Prisma.TransactionClient,
    orderId: string,
    actorUserId: string,
    reason: string,
  ) {
    if (
      typeof (tx as any).vendorOrder?.findUnique !== 'function' ||
      typeof (tx as any).vendorOrder?.update !== 'function'
    ) {
      return;
    }

    const ord = await tx.vendorOrder.findUnique({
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
          select: { amountMinor: true, currency: true },
        },
        refunds: {
          where: { status: VendorOrderRefundStatus.CONFIRMED_BY_BUYER },
          select: { amountMinor: true, currency: true },
        },
        invoices: {
          where: { status: { not: VendorInvoiceStatus.CANCELLED } },
          select: { totalMinor: true, status: true, dueDate: true },
        },
      },
    });
    if (!ord) return;

    const orderCurrency = ord.currency?.toUpperCase();
    const confirmedMinor = (ord.payments ?? []).reduce((sum, p) => {
      if (orderCurrency && p.currency && p.currency.toUpperCase() !== orderCurrency) {
        return sum;
      }
      return sum + p.amountMinor;
    }, 0);
    const refundedMinor = (ord.refunds ?? []).reduce((sum, r) => {
      if (orderCurrency && r.currency && r.currency.toUpperCase() !== orderCurrency) {
        return sum;
      }
      return sum + r.amountMinor;
    }, 0);
    const netConfirmedMinor = Math.max(0, confirmedMinor - refundedMinor);

    const activeInvoices = ord.invoices ?? [];
    const activeInvTotal = activeInvoices.reduce((s, i) => s + i.totalMinor, 0);
    const totalObligation = Math.max(ord.totalMinor ?? 0, activeInvTotal);
    const isClosed =
      ord.status === VendorOrderStatus.CANCELLED ||
      ord.status === VendorOrderStatus.REJECTED;
    const outstanding = isClosed
      ? 0
      : Math.max(0, totalObligation - netConfirmedMinor);
    const nextIsCredit = !isClosed && outstanding > 0;

    const hasOverdue = activeInvoices.some((i) => {
      if (i.status === VendorInvoiceStatus.DRAFT) return false;
      const d = i.dueDate instanceof Date ? i.dueDate : new Date(i.dueDate);
      return !Number.isNaN(d.getTime()) && d.getTime() < Date.now();
    });

    let nextPayStatus: VendorProcurementPaymentStatus =
      VendorProcurementPaymentStatus.UNPAID;
    if (netConfirmedMinor >= totalObligation && totalObligation > 0) {
      nextPayStatus = VendorProcurementPaymentStatus.PAID;
    } else if (hasOverdue && outstanding > 0) {
      nextPayStatus = VendorProcurementPaymentStatus.OVERDUE;
    } else if (netConfirmedMinor > 0) {
      nextPayStatus = VendorProcurementPaymentStatus.PARTIALLY_PAID;
    }

    if (
      ord.paymentStatus !== nextPayStatus ||
      Boolean(ord.isCreditOrder) !== nextIsCredit
    ) {
      await tx.vendorOrder.update({
        where: { id: ord.id },
        data: {
          paymentStatus: nextPayStatus,
          isCreditOrder: nextIsCredit,
          paymentUpdatedByUserId: actorUserId,
          paymentUpdatedAt: new Date(),
        },
      });
      if (typeof (tx as any).vendorOrderPaymentAudit?.create === 'function') {
        await (tx as any).vendorOrderPaymentAudit.create({
          data: {
            orderId: ord.id,
            previousPaymentStatus:
              ord.paymentStatus ?? VendorProcurementPaymentStatus.UNPAID,
            newPaymentStatus: nextPayStatus,
            previousIsCreditOrder: Boolean(ord.isCreditOrder),
            newIsCreditOrder: nextIsCredit,
            reason,
            actorUserId,
          },
        });
      }
    }
  }

  private sanitizeDispute<T extends { evidenceKey?: string | null }>(
    dispute: T,
  ) {
    const { evidenceKey, ...rest } = dispute;
    return {
      ...rest,
      hasEvidence: Boolean(evidenceKey),
    };
  }

  private sanitizePayment<
    T extends { proofKey?: string | null; disputes?: Array<Record<string, any>> },
  >(payment: T) {
    const { proofKey, disputes, ...rest } = payment;
    return {
      ...rest,
      ...(Array.isArray(disputes)
        ? {
            disputes: disputes.map((d) => this.sanitizeDispute(d)),
            activeDispute: disputes[0] ? this.sanitizeDispute(disputes[0]) : null,
          }
        : {}),
      hasProof: Boolean(proofKey),
    };
  }

  private async computeSummary(
    client: Prisma.TransactionClient | PrismaService,
    order: {
      id: string;
      orderNumber: string;
      status: VendorOrderStatus;
      currency: string;
      totalMinor: number;
    },
  ) {
    const [payments, refunds] = await Promise.all([
      client.vendorOrderPayment.findMany({
        where: { orderId: order.id },
        select: { amountMinor: true, status: true },
      }),
      client.vendorOrderRefundRecord.findMany({
        where: { orderId: order.id },
        select: { amountMinor: true, status: true },
      }),
    ]);

    let confirmedPaidMinor = 0;
    let pendingVerificationMinor = 0;
    let disputedMinor = 0;

    for (const p of payments) {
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
      if (r.status === VendorOrderRefundStatus.CONFIRMED_BY_BUYER) {
        refundedMinor += r.amountMinor;
      }
    }

    const netConfirmedPaidMinor = confirmedPaidMinor - refundedMinor;
    const isCancelledOrRejected =
      order.status === VendorOrderStatus.CANCELLED ||
      order.status === VendorOrderStatus.REJECTED;
    const outstandingMinor = isCancelledOrRejected
      ? 0
      : Math.max(0, order.totalMinor - confirmedPaidMinor);

    return {
      orderId: order.id,
      orderNumber: order.orderNumber,
      orderStatus: order.status,
      currency: order.currency,
      orderTotalMinor: order.totalMinor,
      confirmedPaidMinor,
      pendingVerificationMinor,
      disputedMinor,
      refundedMinor,
      netConfirmedPaidMinor,
      outstandingMinor,
    };
  }

  async recordPayment(
    user: AuthenticatedOrgUser,
    orderId: string,
    dto: RecordVendorPaymentDto,
    proofFile?: Express.Multer.File,
  ) {
    if (!user?.organizationId) {
      throw new ForbiddenException('Organization context is required.');
    }
    const buyerOrgId = user.organizationId;

    const paidAt = new Date(dto.paidAt);
    if (Number.isNaN(paidAt.getTime())) {
      throw new BadRequestException('Invalid paidAt timestamp.');
    }

    let uploadedProof: {
      key: string;
      url: string;
      mimeType: string;
      sizeBytes: number;
    } | null = null;
    if (proofFile) {
      uploadedProof = await this.storage.uploadVendorPaymentProof(
        buyerOrgId,
        orderId,
        proofFile,
      );
    }

    let created;
    let vendorOrgId: string;
    let orderNumber: string;

    try {
      const res = await this.prisma.$transaction(async (tx) => {
        if (typeof (tx as any).$queryRaw === 'function') {
          await tx.$queryRaw`SELECT id FROM "VendorOrder" WHERE id = ${orderId} FOR UPDATE`;
        }

        const order = await tx.vendorOrder.findUnique({
          where: { id: orderId },
          include: {
            vendorAccount: { select: { id: true, organizationId: true } },
          },
        });
        if (!order) {
          throw new NotFoundException('Procurement order not found.');
        }
        if (order.buyerOrganizationId !== buyerOrgId) {
          throw new ForbiddenException(
            'You do not have access to record payments for this order.',
          );
        }

        const eligibleStatuses: VendorOrderStatus[] = [
          VendorOrderStatus.ACCEPTED,
          VendorOrderStatus.IN_FULFILMENT,
          VendorOrderStatus.COMPLETED,
        ];
        if (!eligibleStatuses.includes(order.status)) {
          throw new BadRequestException(
            `Payments cannot be recorded when order status is ${order.status}.`,
          );
        }

        const currency = (dto.currency || order.currency).trim().toUpperCase();
        if (currency !== order.currency) {
          throw new BadRequestException(
            `Payment currency (${currency}) must match order currency (${order.currency}).`,
          );
        }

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
          select: { amountMinor: true, invoiceId: true },
        });
        const allocatedMinor = existingPayments.reduce(
          (sum, p) => sum + p.amountMinor,
          0,
        );
        if (allocatedMinor + dto.amountMinor > order.totalMinor) {
          throw new ConflictException(
            `Payment of ${dto.amountMinor} exceeds remaining allocatable order balance (${order.totalMinor - allocatedMinor}).`,
          );
        }

        if (dto.invoiceId && typeof (tx as any).vendorInvoice?.findUnique === 'function') {
          const targetInvoice = await tx.vendorInvoice.findUnique({
            where: { id: dto.invoiceId },
            select: {
              id: true,
              orderId: true,
              status: true,
              totalMinor: true,
              invoiceNumber: true,
            },
          });
          if (!targetInvoice || targetInvoice.orderId !== order.id) {
            throw new NotFoundException(
              'Invoice not found for this procurement order.',
            );
          }
          if (
            targetInvoice.status === VendorInvoiceStatus.DRAFT ||
            targetInvoice.status === VendorInvoiceStatus.CANCELLED
          ) {
            throw new BadRequestException(
              `Payments cannot be recorded against a ${targetInvoice.status} invoice.`,
            );
          }
          const invoiceAllocatedMinor = existingPayments
            .filter((p) => p.invoiceId === targetInvoice.id)
            .reduce((sum, p) => sum + p.amountMinor, 0);
          if (invoiceAllocatedMinor + dto.amountMinor > targetInvoice.totalMinor) {
            throw new ConflictException(
              `Payment of ${dto.amountMinor} exceeds remaining allocatable balance (${Math.max(0, targetInvoice.totalMinor - invoiceAllocatedMinor)}) on invoice ${targetInvoice.invoiceNumber}.`,
            );
          }
        }

        const extRef = dto.externalReference?.trim() || null;

        const saved = await tx.vendorOrderPayment.create({
          data: {
            orderId: order.id,
            invoiceId: dto.invoiceId ?? null,
            buyerOrganizationId: buyerOrgId,
            vendorAccountId: order.vendorAccountId,
            amountMinor: dto.amountMinor,
            currency,
            paymentMethod: dto.paymentMethod,
            paymentSource: VendorPaymentSource.BUYER_SUBMITTED,
            status: VendorOrderPaymentStatus.PENDING_VERIFICATION,
            externalReference: extRef,
            paidAt,
            notes: dto.notes?.trim() ?? null,
            proofFileName: proofFile?.originalname ?? null,
            proofKey: uploadedProof?.key ?? null,
            proofMimeType: uploadedProof?.mimeType ?? null,
            proofSizeBytes: uploadedProof?.sizeBytes ?? null,
            recordedByUserId: user.id,
          },
        });

        await tx.vendorOrderPaymentStatusHistory.create({
          data: {
            paymentId: saved.id,
            previousStatus: null,
            newStatus: VendorOrderPaymentStatus.PENDING_VERIFICATION,
            reason: dto.notes?.trim() ?? 'Buyer recorded offline payment',
            actorUserId: user.id,
          },
        });

        await tx.auditLog.create({
          data: {
            actorId: user.id,
            actorType: ActorType.USER,
            action: 'vendor.payment.recorded',
            resourceType: 'VendorOrderPayment',
            resourceId: saved.id,
            changes: {
              orderId: order.id,
              amountMinor: saved.amountMinor,
              currency: saved.currency,
              paymentMethod: saved.paymentMethod,
              status: saved.status,
            },
          },
        });

        return {
          saved,
          vendorOrgId: order.vendorAccount.organizationId,
          orderNumber: order.orderNumber,
        };
      });

      created = res.saved;
      vendorOrgId = res.vendorOrgId;
      orderNumber = res.orderNumber;
    } catch (err) {
      if (uploadedProof) {
        await this.storage
          .deleteObjectByKey(uploadedProof.key)
          .catch((cleanupErr) =>
            this.logger.error(
              `Failed to clean up payment proof ${uploadedProof!.key}: ${cleanupErr?.message}`,
            ),
          );
      }
      if (
        err instanceof Prisma.PrismaClientKnownRequestError &&
        err.code === 'P2002'
      ) {
        throw new ConflictException(
          'A non-cancelled payment with this externalReference already exists for this vendor.',
        );
      }
      throw err;
    }

    await this.vendorNotifications.notifyOrganizationAdmins({
      organizationId: vendorOrgId,
      type: 'VENDOR_PAYMENT_RECORDED',
      title: `Payment Recorded for Order ${orderNumber}`,
      body: `Buyer recorded an offline payment of ${created.amountMinor} ${created.currency} for order ${orderNumber}. Please verify.`,
      actionUrl: `/vendor/payments/${created.id}`,
      metadata: {
        paymentId: created.id,
        orderId,
        amountMinor: created.amountMinor,
      },
      idempotencyPrefix: `vendor-pay-rec:${created.id}`,
    });

    return this.sanitizePayment(created);
  }

  async listBuyerOrderPayments(user: AuthenticatedOrgUser, orderId: string) {
    if (!user?.organizationId) {
      throw new ForbiddenException('Organization context is required.');
    }
    const order = await this.prisma.vendorOrder.findUnique({
      where: { id: orderId },
      select: { id: true, buyerOrganizationId: true },
    });
    if (!order) {
      throw new NotFoundException('Procurement order not found.');
    }
    if (order.buyerOrganizationId !== user.organizationId) {
      throw new ForbiddenException('You do not have access to this order.');
    }

    const payments = await this.prisma.vendorOrderPayment.findMany({
      where: { orderId },
      orderBy: { createdAt: 'desc' },
    });
    return payments.map((p) => this.sanitizePayment(p));
  }

  async getBuyerPayment(user: AuthenticatedOrgUser, paymentId: string) {
    if (!user?.organizationId) {
      throw new ForbiddenException('Organization context is required.');
    }
    const payment = await this.prisma.vendorOrderPayment.findUnique({
      where: { id: paymentId },
      include: { statusHistory: { orderBy: { createdAt: 'desc' } } },
    });
    if (!payment) {
      throw new NotFoundException('Payment record not found.');
    }
    if (payment.buyerOrganizationId !== user.organizationId) {
      throw new ForbiddenException('You do not have access to this payment.');
    }
    return this.sanitizePayment(payment);
  }

  async cancelPaymentByBuyer(
    user: AuthenticatedOrgUser,
    paymentId: string,
    dto: CancelVendorPaymentDto,
  ) {
    if (!user?.organizationId) {
      throw new ForbiddenException('Organization context is required.');
    }
    const buyerOrgId = user.organizationId;

    const updated = await this.prisma.$transaction(async (tx) => {
      if (typeof (tx as any).$queryRaw === 'function') {
        await tx.$queryRaw`SELECT id FROM "VendorOrderPayment" WHERE id = ${paymentId} FOR UPDATE`;
      }
      const payment = await tx.vendorOrderPayment.findUnique({
        where: { id: paymentId },
      });
      if (!payment) {
        throw new NotFoundException('Payment record not found.');
      }
      if (payment.buyerOrganizationId !== buyerOrgId) {
        throw new ForbiddenException('You do not have access to this payment.');
      }
      if (payment.status !== VendorOrderPaymentStatus.PENDING_VERIFICATION) {
        throw new BadRequestException(
          `Only PENDING_VERIFICATION payments can be cancelled by buyer (current status: ${payment.status}).`,
        );
      }

      const saved = await tx.vendorOrderPayment.update({
        where: { id: payment.id },
        data: {
          status: VendorOrderPaymentStatus.CANCELLED,
          cancelledAt: new Date(),
        },
      });

      await tx.vendorOrderPaymentStatusHistory.create({
        data: {
          paymentId: saved.id,
          previousStatus: payment.status,
          newStatus: VendorOrderPaymentStatus.CANCELLED,
          reason: dto.reason?.trim() ?? 'Buyer cancelled unverified payment',
          actorUserId: user.id,
        },
      });

      await tx.auditLog.create({
        data: {
          actorId: user.id,
          actorType: ActorType.USER,
          action: 'vendor.payment.cancelled',
          resourceType: 'VendorOrderPayment',
          resourceId: saved.id,
          changes: {
            previousStatus: payment.status,
            newStatus: VendorOrderPaymentStatus.CANCELLED,
          },
        },
      });

      return saved;
    });

    return this.sanitizePayment(updated);
  }

  async getBuyerOrderPaymentSummary(
    user: AuthenticatedOrgUser,
    orderId: string,
  ) {
    if (!user?.organizationId) {
      throw new ForbiddenException('Organization context is required.');
    }
    const order = await this.prisma.vendorOrder.findUnique({
      where: { id: orderId },
      select: {
        id: true,
        orderNumber: true,
        buyerOrganizationId: true,
        status: true,
        currency: true,
        totalMinor: true,
      },
    });
    if (!order) {
      throw new NotFoundException('Procurement order not found.');
    }
    if (order.buyerOrganizationId !== user.organizationId) {
      throw new ForbiddenException('You do not have access to this order.');
    }
    return this.computeSummary(this.prisma, order);
  }

  async getBuyerProofDownloadUrl(
    user: AuthenticatedOrgUser,
    paymentId: string,
  ) {
    if (!user?.organizationId) {
      throw new ForbiddenException('Organization context is required.');
    }
    const payment = await this.prisma.vendorOrderPayment.findUnique({
      where: { id: paymentId },
    });
    if (!payment) {
      throw new NotFoundException('Payment record not found.');
    }
    if (payment.buyerOrganizationId !== user.organizationId) {
      throw new ForbiddenException('You do not have access to this payment.');
    }
    if (!payment.proofKey) {
      throw new NotFoundException('No proof attachment uploaded for this payment.');
    }
    const downloadUrl = await this.storage.getSignedDownloadUrl(
      payment.proofKey,
      900,
    );
    return {
      paymentId: payment.id,
      fileName: payment.proofFileName,
      downloadUrl,
    };
  }

  async listVendorPayments(
    user: AuthenticatedOrgUser,
    vendorAccountId: string,
    query: ListVendorPaymentsQueryDto,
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

    let orderScopeFilter: Prisma.VendorOrderWhereInput = {};
    if (accessCtx?.employeeId) {
      const andFilters: Prisma.VendorOrderWhereInput[] = [];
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
        orderScopeFilter = { AND: andFilters };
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
          where: { orgStaffId: orgStaff.id, profile: { vendorAccountId } },
        });
        if (assignments.length === 0) {
          throw new ForbiddenException(
            'You do not have access to vendor order payments.',
          );
        }
        const globalProfileIds = assignments
          .filter((a) => a.locationId === null)
          .map((a) => a.profileId);
        const scopedPairs = assignments.filter((a) => a.locationId !== null);
        orderScopeFilter = {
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

    const where: Prisma.VendorOrderPaymentWhereInput = {
      vendorAccountId,
      ...(query.status ? { status: query.status } : {}),
      ...(query.orderId ? { orderId: query.orderId } : {}),
      ...(Object.keys(orderScopeFilter).length > 0
        ? { order: orderScopeFilter }
        : {}),
    };

    const [items, total] = await Promise.all([
      this.prisma.vendorOrderPayment.findMany({
        where,
        skip: (safePage - 1) * safeLimit,
        take: safeLimit,
        orderBy: { createdAt: 'desc' },
        include: {
          order: { select: { id: true, orderNumber: true, totalMinor: true } },
          buyerOrganization: { select: { id: true, name: true } },
          disputes: {
            orderBy: { createdAt: 'desc' },
            take: 1,
            select: {
              id: true,
              status: true,
              category: true,
              reason: true,
              disputedAmountMinor: true,
              createdAt: true,
            },
          },
        },
      }),
      this.prisma.vendorOrderPayment.count({ where }),
    ]);

    return {
      items: items.map((p) => this.sanitizePayment(p)),
      pagination: {
        page: safePage,
        limit: safeLimit,
        total,
        totalPages: Math.ceil(total / safeLimit),
      },
    };
  }

  private formatDisplayUser(
    u: { id: string; firstName: string; lastName: string } | null | undefined,
  ) {
    if (!u) return null;
    const fullName = [u.firstName, u.lastName].filter(Boolean).join(' ').trim();
    return {
      id: u.id,
      name: fullName || 'Authorized User',
    };
  }

  async getVendorPayment(
    user: AuthenticatedOrgUser,
    vendorAccountId: string,
    paymentId: string,
  ) {
    const payment = await this.prisma.vendorOrderPayment.findUnique({
      where: { id: paymentId },
      include: {
        buyerOrganization: { select: { id: true, name: true } },
        verifiedByUser: { select: { id: true, firstName: true, lastName: true } },
        recordedByUser: { select: { id: true, firstName: true, lastName: true } },
        order: {
          select: {
            id: true,
            orderNumber: true,
            status: true,
            currency: true,
            totalMinor: true,
            createdAt: true,
            profileId: true,
            locationId: true,
            profile: { select: { id: true, name: true } },
            location: {
              select: { id: true, name: true, address: true, postcode: true },
            },
            buyerBranch: { select: { id: true, name: true, address: true } },
          },
        },
        invoice: {
          select: {
            id: true,
            invoiceNumber: true,
            status: true,
            invoiceDate: true,
            dueDate: true,
            currency: true,
            subtotalMinor: true,
            totalMinor: true,
          },
        },
        statusHistory: {
          orderBy: { createdAt: 'desc' },
          include: {
            actorUser: { select: { id: true, firstName: true, lastName: true } },
          },
        },
        disputes: {
          orderBy: { createdAt: 'desc' },
          take: 1,
          include: {
            history: { orderBy: { createdAt: 'desc' } },
          },
        },
      },
    });
    if (!payment || payment.vendorAccountId !== vendorAccountId) {
      throw new NotFoundException('Payment record not found.');
    }
    await this.accessService.assertStaffHasProfileAccess(
      payment.order.profileId,
      user,
      { locationId: payment.order.locationId ?? undefined },
    );

    const orderSummary = await this.computeSummary(this.prisma, {
      id: payment.order.id,
      orderNumber: payment.order.orderNumber,
      status: payment.order.status,
      currency: payment.order.currency,
      totalMinor: payment.order.totalMinor,
    });

    let invoiceSummary: {
      id: string;
      invoiceNumber: string;
      status: string;
      invoiceDate: Date;
      dueDate: Date;
      currency: string;
      totalMinor: number;
      confirmedPaidMinor: number;
      confirmedRefundedMinor: number;
      pendingVerificationMinor: number;
      remainingBalanceMinor: number;
      coveredByThisPaymentMinor: number;
      isConfirmedContribution: boolean;
    } | null = null;

    if (payment.invoice) {
      const [invPayAgg, invRefundAgg] = await Promise.all([
        this.prisma.vendorOrderPayment.findMany({
          where: {
            invoiceId: payment.invoice.id,
            status: {
              in: [
                VendorOrderPaymentStatus.CONFIRMED,
                VendorOrderPaymentStatus.PENDING_VERIFICATION,
              ],
            },
          },
          select: { status: true, amountMinor: true },
        }),
        this.prisma.vendorOrderRefundRecord.aggregate({
          where: {
            invoiceId: payment.invoice.id,
            status: VendorOrderRefundStatus.CONFIRMED_BY_BUYER,
          },
          _sum: { amountMinor: true },
        }),
      ]);

      let invConfirmed = 0;
      let invPending = 0;
      for (const row of invPayAgg) {
        if (row.status === VendorOrderPaymentStatus.CONFIRMED) {
          invConfirmed += row.amountMinor;
        } else {
          invPending += row.amountMinor;
        }
      }
      const invRefunded = invRefundAgg._sum.amountMinor ?? 0;
      const effectivePaid = Math.max(0, invConfirmed - invRefunded);
      const remainingBalanceMinor = Math.max(
        0,
        payment.invoice.totalMinor - effectivePaid,
      );

      invoiceSummary = {
        id: payment.invoice.id,
        invoiceNumber: payment.invoice.invoiceNumber,
        status: payment.invoice.status,
        invoiceDate: payment.invoice.invoiceDate,
        dueDate: payment.invoice.dueDate,
        currency: payment.invoice.currency,
        totalMinor: payment.invoice.totalMinor,
        confirmedPaidMinor: invConfirmed,
        confirmedRefundedMinor: invRefunded,
        pendingVerificationMinor: invPending,
        remainingBalanceMinor,
        coveredByThisPaymentMinor: payment.amountMinor,
        isConfirmedContribution:
          payment.status === VendorOrderPaymentStatus.CONFIRMED,
      };
    }

    // Derive dispute resolution info from statusHistory if a DISPUTED entry was later CONFIRMED/CANCELLED/REVERSED
    const history = payment.statusHistory ?? [];
    const resolutionEntry = history.find(
      (h) =>
        h.previousStatus === VendorOrderPaymentStatus.DISPUTED &&
        h.newStatus !== VendorOrderPaymentStatus.DISPUTED,
    );

    const sanitized = this.sanitizePayment(payment);
    return {
      ...sanitized,
      verifiedBy: this.formatDisplayUser(payment.verifiedByUser),
      recordedBy: this.formatDisplayUser(payment.recordedByUser),
      orderSummary: {
        orderNumber: orderSummary.orderNumber,
        status: orderSummary.orderStatus,
        orderDate: payment.order.createdAt,
        totalMinor: orderSummary.orderTotalMinor,
        confirmedPaidMinor: orderSummary.confirmedPaidMinor,
        confirmedRefundedMinor: orderSummary.refundedMinor,
        effectivePaidMinor: orderSummary.netConfirmedPaidMinor,
        pendingVerificationMinor: orderSummary.pendingVerificationMinor,
        outstandingMinor: orderSummary.outstandingMinor,
        currency: orderSummary.currency,
      },
      invoiceSummary,
      disputeInfo:
        payment.status === VendorOrderPaymentStatus.DISPUTED ||
        payment.disputeReason ||
        payment.disputedAt ||
        resolutionEntry
          ? {
              status: payment.status,
              disputeReason: payment.disputeReason,
              disputedAt: payment.disputedAt,
              resolutionReason: resolutionEntry?.reason ?? null,
              resolvedAt: resolutionEntry?.createdAt ?? null,
              resolvedBy: this.formatDisplayUser(resolutionEntry?.actorUser),
            }
          : null,
      statusHistory: history.map((h) => ({
        id: h.id,
        previousStatus: h.previousStatus,
        newStatus: h.newStatus,
        reason: h.reason,
        createdAt: h.createdAt,
        actor: this.formatDisplayUser(h.actorUser),
      })),
    };
  }

  async getVendorPaymentReceiptPdf(
    user: AuthenticatedOrgUser,
    vendorAccountId: string,
    paymentId: string,
  ): Promise<{ filename: string; buffer: Buffer }> {
    const detail = await this.getVendorPayment(user, vendorAccountId, paymentId);
    const shortId = detail.id.slice(0, 8).toUpperCase();
    const rawRef =
      detail.externalReference?.trim() ||
      `${detail.order.orderNumber}-${shortId}`;
    const safeFilenameRef = rawRef
      .replace(/[^A-Za-z0-9._-]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 64) || shortId;

    const buffer = buildVendorPaymentReceiptPdfBuffer({
      paymentId: detail.id,
      receiptReference: rawRef,
      amountMinor: detail.amountMinor,
      currency: detail.currency,
      paymentMethod: detail.paymentMethod,
      paymentSource: detail.paymentSource,
      status: detail.status,
      externalReference: detail.externalReference,
      paidAt: detail.paidAt,
      createdAt: detail.createdAt,
      vendorProfileName: detail.order.profile?.name || 'Vendor Business',
      vendorLocationName: detail.order.location?.name ?? null,
      vendorLocationAddress: detail.order.location?.address ?? null,
      vendorPostcode: detail.order.location?.postcode ?? null,
      buyerOrganizationName: detail.buyerOrganization?.name || 'Buyer Organization',
      buyerBranchName: detail.order.buyerBranch?.name ?? null,
      buyerBranchAddress: detail.order.buyerBranch?.address ?? null,
      order: {
        orderNumber: detail.orderSummary.orderNumber,
        status: detail.orderSummary.status,
        orderDate: detail.orderSummary.orderDate,
        totalMinor: detail.orderSummary.totalMinor,
        outstandingMinor: detail.orderSummary.outstandingMinor,
        currency: detail.orderSummary.currency,
      },
      linkedInvoice: detail.invoiceSummary
        ? {
            invoiceNumber: detail.invoiceSummary.invoiceNumber,
            status: detail.invoiceSummary.status,
            invoiceDate: detail.invoiceSummary.invoiceDate,
            totalMinor: detail.invoiceSummary.totalMinor,
            coveredByThisPaymentMinor:
              detail.invoiceSummary.coveredByThisPaymentMinor,
            remainingBalanceMinor: detail.invoiceSummary.remainingBalanceMinor,
            currency: detail.invoiceSummary.currency,
          }
        : null,
      verification: {
        status: detail.status,
        verifiedAt: detail.verifiedAt,
        verifiedByName: detail.verifiedBy?.name ?? null,
      },
      dispute: detail.disputeInfo
        ? {
            disputeReason: detail.disputeInfo.disputeReason,
            disputedAt: detail.disputeInfo.disputedAt,
            resolutionReason: detail.disputeInfo.resolutionReason,
            resolvedAt: detail.disputeInfo.resolvedAt,
            resolvedByName: detail.disputeInfo.resolvedBy?.name ?? null,
          }
        : null,
    });

    return {
      filename: `Jesmond-Payment-Receipt-${safeFilenameRef}.pdf`,
      buffer,
    };
  }

  async getVendorProofDownloadUrl(
    user: AuthenticatedOrgUser,
    vendorAccountId: string,
    paymentId: string,
  ) {
    const payment = await this.prisma.vendorOrderPayment.findUnique({
      where: { id: paymentId },
      include: {
        order: { select: { profileId: true, locationId: true } },
      },
    });
    if (!payment || payment.vendorAccountId !== vendorAccountId) {
      throw new NotFoundException('Payment record not found.');
    }
    await this.accessService.assertStaffHasProfileAccess(
      payment.order.profileId,
      user,
      { locationId: payment.order.locationId ?? undefined },
    );
    if (!payment.proofKey) {
      throw new NotFoundException('No proof attachment uploaded for this payment.');
    }
    const downloadUrl = await this.storage.getSignedDownloadUrl(
      payment.proofKey,
      900,
    );
    return {
      paymentId: payment.id,
      fileName: payment.proofFileName,
      downloadUrl,
    };
  }

  async getVendorOrderPaymentSummary(
    user: AuthenticatedOrgUser,
    vendorAccountId: string,
    orderId: string,
  ) {
    const order = await this.prisma.vendorOrder.findUnique({
      where: { id: orderId },
      select: {
        id: true,
        orderNumber: true,
        vendorAccountId: true,
        profileId: true,
        locationId: true,
        status: true,
        currency: true,
        totalMinor: true,
      },
    });
    if (!order || order.vendorAccountId !== vendorAccountId) {
      throw new NotFoundException('Procurement order not found.');
    }
    await this.accessService.assertStaffHasProfileAccess(order.profileId, user, {
      locationId: order.locationId ?? undefined,
    });
    return this.computeSummary(this.prisma, order);
  }

  async confirmPayment(
    user: AuthenticatedOrgUser,
    vendorAccountId: string,
    paymentId: string,
    dto: ConfirmVendorPaymentDto,
  ) {
    const updated = await this.prisma.$transaction(async (tx) => {
      if (typeof (tx as any).$queryRaw === 'function') {
        await tx.$queryRaw`SELECT id FROM "VendorOrderPayment" WHERE id = ${paymentId} FOR UPDATE`;
      }
      const payment = await tx.vendorOrderPayment.findUnique({
        where: { id: paymentId },
        include: {
          order: {
            select: {
              id: true,
              orderNumber: true,
              profileId: true,
              locationId: true,
              totalMinor: true,
            },
          },
          vendorAccount: { select: { status: true } },
        },
      });
      if (!payment || payment.vendorAccountId !== vendorAccountId) {
        throw new NotFoundException('Payment record not found.');
      }
      if (payment.vendorAccount.status !== VendorAccountStatus.APPROVED) {
        throw new ForbiddenException(
          'Vendor account must be APPROVED to confirm payments.',
        );
      }

      await this.accessService.assertStaffHasProfileAccess(
        payment.order.profileId,
        user,
        { locationId: payment.order.locationId ?? undefined },
      );

      if (payment.status !== VendorOrderPaymentStatus.PENDING_VERIFICATION) {
        throw new BadRequestException(
          `Only PENDING_VERIFICATION payments can be confirmed (current status: ${payment.status}).`,
        );
      }

      if (typeof (tx as any).$queryRaw === 'function') {
        await tx.$queryRaw`SELECT id FROM "VendorOrder" WHERE id = ${payment.orderId} FOR UPDATE`;
      }

      const saved = await tx.vendorOrderPayment.update({
        where: { id: payment.id },
        data: {
          status: VendorOrderPaymentStatus.CONFIRMED,
          verifiedByUserId: user.id,
          verifiedAt: new Date(),
        },
      });

      await tx.vendorOrderPaymentStatusHistory.create({
        data: {
          paymentId: saved.id,
          previousStatus: payment.status,
          newStatus: VendorOrderPaymentStatus.CONFIRMED,
          reason: dto.notes?.trim() ?? 'Vendor confirmed offline payment',
          actorUserId: user.id,
        },
      });

      await tx.auditLog.create({
        data: {
          actorId: user.id,
          actorType: ActorType.USER,
          action: 'vendor.payment.confirmed',
          resourceType: 'VendorOrderPayment',
          resourceId: saved.id,
          changes: {
            previousStatus: payment.status,
            newStatus: VendorOrderPaymentStatus.CONFIRMED,
            orderId: payment.orderId,
          },
        },
      });

      await this.recalculateOrderPaymentAndCredit(
        tx,
        payment.orderId,
        user.id,
        `Payment ${saved.id} confirmed`,
      );

      let settledInvoice: { id: string; invoiceNumber: string; totalMinor: number } | null = null;
      if (
        saved.invoiceId &&
        typeof (tx as any).vendorInvoice?.findUnique === 'function'
      ) {
        const inv = await tx.vendorInvoice.findUnique({
          where: { id: saved.invoiceId },
          select: { id: true, invoiceNumber: true, totalMinor: true, status: true },
        });
        if (inv && inv.status !== VendorInvoiceStatus.CANCELLED) {
          const confirmedForInv = await tx.vendorOrderPayment.findMany({
            where: {
              invoiceId: inv.id,
              status: VendorOrderPaymentStatus.CONFIRMED,
            },
            select: { amountMinor: true },
          });
          const invPaid = confirmedForInv.reduce((s, p) => s + p.amountMinor, 0);
          if (invPaid >= inv.totalMinor && inv.totalMinor > 0) {
            settledInvoice = inv;
          }
        }
      }

      return { saved, orderNumber: payment.order.orderNumber, settledInvoice };
    });

    await this.vendorNotifications.notifyOrganizationAdmins({
      organizationId: updated.saved.buyerOrganizationId,
      type: 'VENDOR_PAYMENT_CONFIRMED',
      title: `Payment Confirmed for Order ${updated.orderNumber}`,
      body: `Vendor confirmed your payment of ${updated.saved.amountMinor} ${updated.saved.currency}.`,
      actionUrl: `/buyer/vendor/payments/${updated.saved.id}`,
      metadata: {
        paymentId: updated.saved.id,
        orderId: updated.saved.orderId,
        invoiceId: updated.saved.invoiceId ?? null,
      },
      idempotencyPrefix: `vendor-pay-conf:${updated.saved.id}`,
    });

    if (updated.settledInvoice) {
      await this.vendorNotifications.notifyOrganizationAdmins({
        organizationId: updated.saved.buyerOrganizationId,
        type: 'VENDOR_INVOICE_PAID',
        title: `Invoice ${updated.settledInvoice.invoiceNumber} Fully Paid`,
        body: `Invoice ${updated.settledInvoice.invoiceNumber} for order ${updated.orderNumber} is now fully paid.`,
        actionUrl: `/portal/buyer/orders`,
        metadata: {
          invoiceId: updated.settledInvoice.id,
          orderId: updated.saved.orderId,
        },
        idempotencyPrefix: `vendor-inv-paid:${updated.settledInvoice.id}`,
      });
    }

    return this.sanitizePayment(updated.saved);
  }

  async disputePayment(
    user: AuthenticatedOrgUser,
    vendorAccountId: string,
    paymentId: string,
    dto: DisputeVendorPaymentDto,
    evidenceFile?: Express.Multer.File,
  ) {
    const trimmedReason = dto.reason?.trim();
    if (!trimmedReason) {
      throw new BadRequestException('A dispute reason is required.');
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
      const res = await this.storage.uploadVendorPaymentProof(
        user.organizationId ?? vendorAccountId,
        paymentId,
        evidenceFile,
      );
      uploadedEvidence = {
        key: res.key,
        fileName: evidenceFile.originalname,
        mimeType: res.mimeType,
        sizeBytes: res.sizeBytes,
      };
    }

    const updated = await this.prisma.$transaction(async (tx) => {
      if (typeof (tx as any).$queryRaw === 'function') {
        await tx.$queryRaw`SELECT id FROM "VendorOrderPayment" WHERE id = ${paymentId} FOR UPDATE`;
      }
      const payment = await tx.vendorOrderPayment.findUnique({
        where: { id: paymentId },
        include: {
          order: { select: { id: true, orderNumber: true, profileId: true, locationId: true } },
        },
      });
      if (!payment || payment.vendorAccountId !== vendorAccountId) {
        throw new NotFoundException('Payment record not found.');
      }

      await this.accessService.assertStaffHasProfileAccess(
        payment.order.profileId,
        user,
        { locationId: payment.order.locationId ?? undefined },
      );

      if (payment.status !== VendorOrderPaymentStatus.PENDING_VERIFICATION) {
        throw new BadRequestException(
          `Only PENDING_VERIFICATION payments can be disputed (current status: ${payment.status}).`,
        );
      }

      if (
        dto.disputedAmountMinor !== undefined &&
        dto.disputedAmountMinor > payment.amountMinor
      ) {
        throw new BadRequestException(
          `Disputed amount (${dto.disputedAmountMinor}) cannot exceed payment amount (${payment.amountMinor}).`,
        );
      }

      if (typeof (tx as any).vendorPaymentDispute?.findFirst === 'function') {
        const existingActive = await tx.vendorPaymentDispute.findFirst({
          where: {
            paymentId: payment.id,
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
            'An active dispute already exists for this payment.',
          );
        }
      }

      const now = new Date();
      const saved = await tx.vendorOrderPayment.update({
        where: { id: payment.id },
        data: {
          status: VendorOrderPaymentStatus.DISPUTED,
          disputeReason: trimmedReason,
          disputedAt: now,
        },
      });

      let disputeRecord: any = null;
      if (typeof (tx as any).vendorPaymentDispute?.create === 'function') {
        disputeRecord = await tx.vendorPaymentDispute.create({
          data: {
            paymentId: payment.id,
            orderId: payment.orderId,
            buyerOrganizationId: payment.buyerOrganizationId,
            vendorAccountId: payment.vendorAccountId,
            raisedByUserId: user.id,
            raisedByOrganizationId: user.organizationId ?? vendorAccountId,
            category: dto.category ?? VendorPaymentDisputeCategory.OTHER,
            reason: trimmedReason,
            description: dto.description?.trim() || null,
            disputedAmountMinor: dto.disputedAmountMinor ?? null,
            evidenceFileName: uploadedEvidence?.fileName ?? null,
            evidenceKey: uploadedEvidence?.key ?? null,
            evidenceMimeType: uploadedEvidence?.mimeType ?? null,
            evidenceSizeBytes: uploadedEvidence?.sizeBytes ?? null,
            status: VendorDisputeWorkflowStatus.OPEN,
          },
        });

        await tx.vendorPaymentDisputeHistory.create({
          data: {
            disputeId: disputeRecord.id,
            previousStatus: null,
            newStatus: VendorDisputeWorkflowStatus.OPEN,
            note: trimmedReason,
            actorUserId: user.id,
            actorOrganizationId: user.organizationId ?? null,
          },
        });
      }

      await tx.vendorOrderPaymentStatusHistory.create({
        data: {
          paymentId: saved.id,
          previousStatus: payment.status,
          newStatus: VendorOrderPaymentStatus.DISPUTED,
          reason: trimmedReason,
          actorUserId: user.id,
        },
      });

      await tx.auditLog.create({
        data: {
          actorId: user.id,
          actorType: ActorType.USER,
          action: 'vendor.payment.disputed',
          resourceType: 'VendorOrderPayment',
          resourceId: saved.id,
          changes: {
            previousStatus: payment.status,
            newStatus: VendorOrderPaymentStatus.DISPUTED,
            category: dto.category ?? VendorPaymentDisputeCategory.OTHER,
            reason: trimmedReason,
            disputeId: disputeRecord?.id ?? null,
          },
        },
      });

      return { saved, orderNumber: payment.order.orderNumber, disputeRecord };
    });

    await this.vendorNotifications.notifyOrganizationAdmins({
      organizationId: updated.saved.buyerOrganizationId,
      type: 'VENDOR_PAYMENT_DISPUTED',
      title: `Payment Disputed for Order ${updated.orderNumber}`,
      body: `Vendor disputed your payment of ${updated.saved.amountMinor} ${updated.saved.currency}: ${trimmedReason}`,
      actionUrl: `/buyer/vendor/orders/${updated.saved.orderId}`,
      metadata: {
        paymentId: updated.saved.id,
        orderId: updated.saved.orderId,
        disputeId: updated.disputeRecord?.id ?? null,
      },
      idempotencyPrefix: `vendor-pay-disp:${updated.saved.id}`,
    });

    return {
      ...this.sanitizePayment(updated.saved),
      ...(updated.disputeRecord
        ? { activeDispute: this.sanitizeDispute(updated.disputeRecord) }
        : {}),
    };
  }

  private async enrichPaymentDispute<T extends Record<string, any>>(dispute: T) {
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
      users.map((u) => [u.id, this.formatDisplayUser(u)]),
    );

    const sanitized = this.sanitizeDispute(dispute);
    return {
      ...sanitized,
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

  async getVendorPaymentDispute(
    user: AuthenticatedOrgUser,
    vendorAccountId: string,
    paymentId: string,
  ) {
    const payment = await this.prisma.vendorOrderPayment.findUnique({
      where: { id: paymentId },
      include: {
        order: { select: { id: true, orderNumber: true, profileId: true, locationId: true } },
        buyerOrganization: { select: { id: true, name: true } },
      },
    });
    if (!payment || payment.vendorAccountId !== vendorAccountId) {
      throw new NotFoundException('Payment record not found.');
    }
    await this.accessService.assertStaffHasProfileAccess(
      payment.order.profileId,
      user,
      { locationId: payment.order.locationId ?? undefined },
    );

    const dispute = await this.prisma.vendorPaymentDispute.findFirst({
      where: { paymentId },
      orderBy: { createdAt: 'desc' },
      include: { history: { orderBy: { createdAt: 'desc' } } },
    });
    if (!dispute) {
      throw new NotFoundException('No dispute record found for this payment.');
    }
    return this.enrichPaymentDispute(dispute);
  }

  async getBuyerPaymentDispute(user: AuthenticatedOrgUser, paymentId: string) {
    if (!user?.organizationId) {
      throw new ForbiddenException('Organization context is required.');
    }
    const payment = await this.prisma.vendorOrderPayment.findUnique({
      where: { id: paymentId },
      select: { id: true, buyerOrganizationId: true },
    });
    if (!payment) {
      throw new NotFoundException('Payment record not found.');
    }
    if (payment.buyerOrganizationId !== user.organizationId) {
      throw new ForbiddenException('You do not have access to this payment dispute.');
    }
    const dispute = await this.prisma.vendorPaymentDispute.findFirst({
      where: { paymentId },
      orderBy: { createdAt: 'desc' },
      include: { history: { orderBy: { createdAt: 'desc' } } },
    });
    if (!dispute) {
      throw new NotFoundException('No dispute record found for this payment.');
    }
    return this.enrichPaymentDispute(dispute);
  }

  async markPaymentDisputeUnderReview(
    user: AuthenticatedOrgUser,
    vendorAccountId: string,
    paymentId: string,
    dto: UpdateDisputeReviewDto,
  ) {
    const saved = await this.prisma.$transaction(async (tx) => {
      if (typeof (tx as any).$queryRaw === 'function') {
        await tx.$queryRaw`SELECT id FROM "VendorOrderPayment" WHERE id = ${paymentId} FOR UPDATE`;
      }
      const payment = await tx.vendorOrderPayment.findUnique({
        where: { id: paymentId },
        include: {
          order: { select: { id: true, profileId: true, locationId: true } },
        },
      });
      if (!payment || payment.vendorAccountId !== vendorAccountId) {
        throw new NotFoundException('Payment record not found.');
      }
      await this.accessService.assertStaffHasProfileAccess(
        payment.order.profileId,
        user,
        { locationId: payment.order.locationId ?? undefined },
      );

      const dispute = await tx.vendorPaymentDispute.findFirst({
        where: { paymentId },
        orderBy: { createdAt: 'desc' },
      });
      if (!dispute) {
        throw new NotFoundException('Payment dispute not found.');
      }
      if (dispute.status !== VendorDisputeWorkflowStatus.OPEN) {
        throw new BadRequestException(
          `Only OPEN disputes can be moved to UNDER_REVIEW (current: ${dispute.status}).`,
        );
      }

      const updated = await tx.vendorPaymentDispute.update({
        where: { id: dispute.id },
        data: {
          status: VendorDisputeWorkflowStatus.UNDER_REVIEW,
          assignedToUserId: user.id,
        },
        include: { history: { orderBy: { createdAt: 'desc' } } },
      });

      await tx.vendorPaymentDisputeHistory.create({
        data: {
          disputeId: dispute.id,
          previousStatus: dispute.status,
          newStatus: VendorDisputeWorkflowStatus.UNDER_REVIEW,
          note: dto?.note?.trim() || 'Dispute placed under review',
          actorUserId: user.id,
          actorOrganizationId: user.organizationId ?? null,
        },
      });

      return updated;
    });

    return this.enrichPaymentDispute(saved);
  }

  async respondToPaymentDispute(
    user: AuthenticatedOrgUser,
    paymentId: string,
    dto: RespondToDisputeDto,
  ) {
    if (!user?.organizationId) {
      throw new ForbiddenException('Organization context is required.');
    }
    const responseText = dto.response?.trim();
    if (!responseText) {
      throw new BadRequestException('Response text is required.');
    }

    const result = await this.prisma.$transaction(async (tx) => {
      if (typeof (tx as any).$queryRaw === 'function') {
        await tx.$queryRaw`SELECT id FROM "VendorOrderPayment" WHERE id = ${paymentId} FOR UPDATE`;
      }
      const payment = await tx.vendorOrderPayment.findUnique({
        where: { id: paymentId },
        include: {
          order: { select: { id: true, orderNumber: true } },
          vendorAccount: { select: { organizationId: true } },
        },
      });
      if (!payment) {
        throw new NotFoundException('Payment record not found.');
      }
      if (payment.buyerOrganizationId !== user.organizationId) {
        throw new ForbiddenException(
          'You do not have permission to respond to this payment dispute.',
        );
      }

      const dispute = await tx.vendorPaymentDispute.findFirst({
        where: { paymentId },
        orderBy: { createdAt: 'desc' },
      });
      if (!dispute) {
        throw new NotFoundException('Payment dispute not found.');
      }
      if (
        dispute.status !== VendorDisputeWorkflowStatus.OPEN &&
        dispute.status !== VendorDisputeWorkflowStatus.UNDER_REVIEW
      ) {
        throw new BadRequestException(
          `Cannot respond to a payment dispute in ${dispute.status} status.`,
        );
      }

      const updated = await tx.vendorPaymentDispute.update({
        where: { id: dispute.id },
        data: {
          status: VendorDisputeWorkflowStatus.RESPONDED,
          buyerResponse: responseText,
          respondedByUserId: user.id,
          respondedAt: new Date(),
        },
        include: { history: { orderBy: { createdAt: 'desc' } } },
      });

      await tx.vendorPaymentDisputeHistory.create({
        data: {
          disputeId: dispute.id,
          previousStatus: dispute.status,
          newStatus: VendorDisputeWorkflowStatus.RESPONDED,
          note: responseText,
          actorUserId: user.id,
          actorOrganizationId: user.organizationId,
        },
      });

      await tx.auditLog.create({
        data: {
          actorId: user.id,
          actorType: ActorType.USER,
          action: 'vendor.payment_dispute.responded',
          resourceType: 'VendorPaymentDispute',
          resourceId: dispute.id,
          changes: {
            previousStatus: dispute.status,
            newStatus: VendorDisputeWorkflowStatus.RESPONDED,
          },
        },
      });

      return {
        updated,
        vendorOrgId: payment.vendorAccount.organizationId,
        orderNumber: payment.order.orderNumber,
      };
    });

    await this.vendorNotifications.notifyOrganizationAdmins({
      organizationId: result.vendorOrgId,
      type: 'VENDOR_PAYMENT_DISPUTED',
      title: `Buyer Responded to Payment Dispute (${result.orderNumber})`,
      body: responseText,
      actionUrl: `/vendor/payments`,
      metadata: { paymentId, disputeId: result.updated.id },
      idempotencyPrefix: `vendor-pay-disp-resp:${result.updated.id}:${result.updated.respondedAt?.toISOString() ?? ''}`,
    });

    return this.enrichPaymentDispute(result.updated);
  }

  async resolvePaymentDispute(
    user: AuthenticatedOrgUser,
    vendorAccountId: string,
    paymentId: string,
    dto: ResolveDisputeDto,
  ) {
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
        await tx.$queryRaw`SELECT id FROM "VendorOrderPayment" WHERE id = ${paymentId} FOR UPDATE`;
      }
      const payment = await tx.vendorOrderPayment.findUnique({
        where: { id: paymentId },
        include: {
          order: {
            select: {
              id: true,
              orderNumber: true,
              profileId: true,
              locationId: true,
            },
          },
        },
      });
      if (!payment || payment.vendorAccountId !== vendorAccountId) {
        throw new NotFoundException('Payment record not found.');
      }
      await this.accessService.assertStaffHasProfileAccess(
        payment.order.profileId,
        user,
        { locationId: payment.order.locationId ?? undefined },
      );

      const dispute = await tx.vendorPaymentDispute.findFirst({
        where: { paymentId },
        orderBy: { createdAt: 'desc' },
      });
      if (!dispute) {
        throw new NotFoundException('Payment dispute not found.');
      }
      if (
        dispute.status === VendorDisputeWorkflowStatus.RESOLVED ||
        dispute.status === VendorDisputeWorkflowStatus.CLOSED
      ) {
        throw new BadRequestException(
          `Payment dispute is already ${dispute.status}.`,
        );
      }

      const now = new Date();
      const updated = await tx.vendorPaymentDispute.update({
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

      await tx.vendorPaymentDisputeHistory.create({
        data: {
          disputeId: dispute.id,
          previousStatus: dispute.status,
          newStatus: targetStatus,
          note: reasonText,
          actorUserId: user.id,
          actorOrganizationId: user.organizationId ?? null,
        },
      });

      await tx.auditLog.create({
        data: {
          actorId: user.id,
          actorType: ActorType.USER,
          action:
            targetStatus === VendorDisputeWorkflowStatus.RESOLVED
              ? 'vendor.payment_dispute.resolved'
              : 'vendor.payment_dispute.closed',
          resourceType: 'VendorPaymentDispute',
          resourceId: dispute.id,
          changes: {
            previousStatus: dispute.status,
            newStatus: targetStatus,
            reason: reasonText,
          },
        },
      });

      return {
        updated,
        buyerOrganizationId: payment.buyerOrganizationId,
        orderNumber: payment.order.orderNumber,
      };
    });

    await this.vendorNotifications.notifyOrganizationAdmins({
      organizationId: result.buyerOrganizationId,
      type: 'VENDOR_PAYMENT_DISPUTED',
      title: `Payment Dispute ${targetStatus} (${result.orderNumber})`,
      body: reasonText,
      actionUrl: `/buyer/vendor/orders`,
      metadata: { paymentId, disputeId: result.updated.id },
      idempotencyPrefix: `vendor-pay-disp-res:${result.updated.id}:${targetStatus}`,
    });

    return this.enrichPaymentDispute(result.updated);
  }

  async getPaymentDisputeEvidenceDownloadUrl(
    user: AuthenticatedOrgUser,
    side: 'VENDOR' | 'BUYER',
    paymentId: string,
    vendorAccountId?: string,
  ) {
    const dispute =
      side === 'VENDOR'
        ? await this.getVendorPaymentDispute(user, vendorAccountId!, paymentId)
        : await this.getBuyerPaymentDispute(user, paymentId);

    const rawDispute = await this.prisma.vendorPaymentDispute.findUnique({
      where: { id: dispute.id },
      select: { evidenceKey: true, evidenceFileName: true },
    });
    if (!rawDispute?.evidenceKey) {
      throw new NotFoundException('No evidence attachment uploaded for this dispute.');
    }
    const downloadUrl = await this.storage.getSignedDownloadUrl(
      rawDispute.evidenceKey,
      900,
    );
    return {
      disputeId: dispute.id,
      fileName: rawDispute.evidenceFileName,
      downloadUrl,
    };
  }

  async recordRefund(
    user: AuthenticatedOrgUser,
    vendorAccountId: string,
    orderId: string,
    dto: RecordVendorRefundDto,
  ) {
    const refundedAt = new Date(dto.refundedAt);
    if (Number.isNaN(refundedAt.getTime())) {
      throw new BadRequestException('Invalid refundedAt timestamp.');
    }

    const result = await this.prisma.$transaction(async (tx) => {
      if (typeof (tx as any).$queryRaw === 'function') {
        await tx.$queryRaw`SELECT id FROM "VendorOrder" WHERE id = ${orderId} FOR UPDATE`;
      }
      const order = await tx.vendorOrder.findUnique({
        where: { id: orderId },
        include: { vendorAccount: { select: { status: true } } },
      });
      if (!order || order.vendorAccountId !== vendorAccountId) {
        throw new NotFoundException('Procurement order not found.');
      }
      if (order.vendorAccount.status !== VendorAccountStatus.APPROVED) {
        throw new ForbiddenException(
          'Vendor account must be APPROVED to record refunds.',
        );
      }

      await this.accessService.assertStaffHasProfileAccess(
        order.profileId,
        user,
        { locationId: order.locationId ?? undefined },
      );

      let resolvedInvoiceId: string | null = dto.invoiceId ?? null;
      if (dto.paymentId) {
        const payment = await tx.vendorOrderPayment.findFirst({
          where: {
            id: dto.paymentId,
            orderId: order.id,
            status: VendorOrderPaymentStatus.CONFIRMED,
          },
        });
        if (!payment) {
          throw new BadRequestException(
            'Referenced paymentId must be a CONFIRMED payment on this order.',
          );
        }
        if (dto.invoiceId && payment.invoiceId && payment.invoiceId !== dto.invoiceId) {
          throw new BadRequestException(
            'Referenced paymentId belongs to a different invoice.',
          );
        }
        resolvedInvoiceId = dto.invoiceId ?? payment.invoiceId ?? null;

        const paymentRefunds = await tx.vendorOrderRefundRecord.findMany({
          where: {
            paymentId: payment.id,
            status: {
              in: [
                VendorOrderRefundStatus.RECORDED,
                VendorOrderRefundStatus.CONFIRMED_BY_BUYER,
              ],
            },
          },
          select: { amountMinor: true },
        });
        const paymentRefunded = paymentRefunds.reduce(
          (sum, r) => sum + r.amountMinor,
          0,
        );
        if (paymentRefunded + dto.amountMinor > payment.amountMinor) {
          throw new ConflictException(
            `Refund exceeds remaining confirmed amount on payment (${payment.amountMinor - paymentRefunded}).`,
          );
        }
      }

      if (resolvedInvoiceId && typeof (tx as any).vendorInvoice?.findUnique === 'function') {
        const targetInvoice = await tx.vendorInvoice.findUnique({
          where: { id: resolvedInvoiceId },
          select: { id: true, orderId: true, status: true, invoiceNumber: true },
        });
        if (!targetInvoice || targetInvoice.orderId !== order.id) {
          throw new NotFoundException(
            'Invoice not found for this procurement order.',
          );
        }
        if (targetInvoice.status === VendorInvoiceStatus.CANCELLED) {
          throw new BadRequestException(
            'Refunds cannot be linked to a CANCELLED invoice.',
          );
        }
        const [invPayments, invRefunds] = await Promise.all([
          tx.vendorOrderPayment.findMany({
            where: {
              orderId: order.id,
              invoiceId: resolvedInvoiceId,
              status: VendorOrderPaymentStatus.CONFIRMED,
            },
            select: { amountMinor: true },
          }),
          tx.vendorOrderRefundRecord.findMany({
            where: {
              orderId: order.id,
              invoiceId: resolvedInvoiceId,
              status: {
                in: [
                  VendorOrderRefundStatus.RECORDED,
                  VendorOrderRefundStatus.CONFIRMED_BY_BUYER,
                ],
              },
            },
            select: { amountMinor: true },
          }),
        ]);
        const invConfirmed = invPayments.reduce((s, p) => s + p.amountMinor, 0);
        const invRefunded = invRefunds.reduce((s, r) => s + r.amountMinor, 0);
        if (invRefunded + dto.amountMinor > invConfirmed) {
          throw new ConflictException(
            `Refund of ${dto.amountMinor} exceeds eligible confirmed payments on invoice ${targetInvoice.invoiceNumber} (${Math.max(0, invConfirmed - invRefunded)}).`,
          );
        }
      }

      const [confirmedPayments, existingRefunds] = await Promise.all([
        tx.vendorOrderPayment.findMany({
          where: {
            orderId: order.id,
            status: VendorOrderPaymentStatus.CONFIRMED,
          },
          select: { amountMinor: true },
        }),
        tx.vendorOrderRefundRecord.findMany({
          where: {
            orderId: order.id,
            status: {
              in: [
                VendorOrderRefundStatus.RECORDED,
                VendorOrderRefundStatus.CONFIRMED_BY_BUYER,
              ],
            },
          },
          select: { amountMinor: true },
        }),
      ]);

      const totalConfirmed = confirmedPayments.reduce(
        (sum, p) => sum + p.amountMinor,
        0,
      );
      const totalAllocatedRefunds = existingRefunds.reduce(
        (sum, r) => sum + r.amountMinor,
        0,
      );
      if (totalAllocatedRefunds + dto.amountMinor > totalConfirmed) {
        throw new ConflictException(
          `Refund of ${dto.amountMinor} exceeds eligible confirmed payments (${totalConfirmed - totalAllocatedRefunds}).`,
        );
      }

      const refund = await tx.vendorOrderRefundRecord.create({
        data: {
          orderId: order.id,
          paymentId: dto.paymentId ?? null,
          invoiceId: resolvedInvoiceId,
          buyerOrganizationId: order.buyerOrganizationId,
          vendorAccountId: order.vendorAccountId,
          amountMinor: dto.amountMinor,
          currency: order.currency,
          refundMethod: dto.refundMethod,
          externalReference: dto.externalReference?.trim() || null,
          refundedAt,
          notes: dto.notes?.trim() ?? null,
          status: VendorOrderRefundStatus.RECORDED,
          recordedByUserId: user.id,
        },
      });

      await tx.auditLog.create({
        data: {
          actorId: user.id,
          actorType: ActorType.USER,
          action: 'vendor.refund.recorded',
          resourceType: 'VendorOrderRefundRecord',
          resourceId: refund.id,
          changes: {
            orderId: order.id,
            paymentId: dto.paymentId ?? null,
            invoiceId: resolvedInvoiceId,
            amountMinor: refund.amountMinor,
            status: refund.status,
          },
        },
      });

      return { refund, orderNumber: order.orderNumber };
    });

    await this.vendorNotifications.notifyOrganizationAdmins({
      organizationId: result.refund.buyerOrganizationId,
      type: 'VENDOR_REFUND_RECORDED',
      title: `Refund Recorded for Order ${result.orderNumber}`,
      body: `Vendor recorded an offline refund of ${result.refund.amountMinor} ${result.refund.currency}. Please confirm receipt.`,
      actionUrl: `/buyer/vendor/orders/${orderId}`,
      metadata: { refundId: result.refund.id, orderId },
      idempotencyPrefix: `vendor-refund-rec:${result.refund.id}`,
    });

    return result.refund;
  }

  async listOrderRefunds(
    user: AuthenticatedOrgUser,
    orderId: string,
    vendorAccountId?: string,
  ) {
    const order = await this.prisma.vendorOrder.findUnique({
      where: { id: orderId },
      select: {
        id: true,
        buyerOrganizationId: true,
        vendorAccountId: true,
        profileId: true,
        locationId: true,
      },
    });
    if (!order) {
      throw new NotFoundException('Procurement order not found.');
    }

    if (vendorAccountId) {
      if (order.vendorAccountId !== vendorAccountId) {
        throw new ForbiddenException('You do not have access to this order.');
      }
      await this.accessService.assertStaffHasProfileAccess(order.profileId, user, {
        locationId: order.locationId ?? undefined,
      });
    } else {
      if (!user?.organizationId || order.buyerOrganizationId !== user.organizationId) {
        throw new ForbiddenException('You do not have access to this order.');
      }
    }

    return this.prisma.vendorOrderRefundRecord.findMany({
      where: { orderId },
      orderBy: { createdAt: 'desc' },
    });
  }

  async confirmRefundByBuyer(
    user: AuthenticatedOrgUser,
    orderId: string,
    refundId: string,
    dto: ConfirmVendorRefundDto,
  ) {
    if (!user?.organizationId) {
      throw new ForbiddenException('Organization context is required.');
    }
    const buyerOrgId = user.organizationId;

    const result = await this.prisma.$transaction(async (tx) => {
      if (typeof (tx as any).$queryRaw === 'function') {
        await tx.$queryRaw`SELECT id FROM "VendorOrderRefundRecord" WHERE id = ${refundId} FOR UPDATE`;
      }
      const refund = await tx.vendorOrderRefundRecord.findUnique({
        where: { id: refundId },
        include: { vendorAccount: { select: { organizationId: true } } },
      });
      if (!refund || refund.orderId !== orderId) {
        throw new NotFoundException('Refund record not found.');
      }
      if (refund.buyerOrganizationId !== buyerOrgId) {
        throw new ForbiddenException('You do not have access to this refund.');
      }
      if (refund.status !== VendorOrderRefundStatus.RECORDED) {
        throw new BadRequestException(
          `Only RECORDED refunds can be confirmed (current status: ${refund.status}).`,
        );
      }

      if (typeof (tx as any).$queryRaw === 'function') {
        await tx.$queryRaw`SELECT id FROM "VendorOrder" WHERE id = ${orderId} FOR UPDATE`;
      }

      const saved = await tx.vendorOrderRefundRecord.update({
        where: { id: refund.id },
        data: {
          status: VendorOrderRefundStatus.CONFIRMED_BY_BUYER,
          confirmedByUserId: user.id,
          confirmedAt: new Date(),
          ...(dto.notes ? { notes: dto.notes.trim() } : {}),
        },
      });

      await this.recalculateOrderPaymentAndCredit(
        tx,
        orderId,
        user.id,
        `Refund ${saved.id} confirmed by buyer`,
      );

      await tx.auditLog.create({
        data: {
          actorId: user.id,
          actorType: ActorType.USER,
          action: 'vendor.refund.confirmed_by_buyer',
          resourceType: 'VendorOrderRefundRecord',
          resourceId: saved.id,
          changes: {
            previousStatus: refund.status,
            newStatus: VendorOrderRefundStatus.CONFIRMED_BY_BUYER,
          },
        },
      });

      return { saved, vendorOrgId: refund.vendorAccount.organizationId };
    });

    await this.vendorNotifications.notifyOrganizationAdmins({
      organizationId: result.vendorOrgId,
      type: 'VENDOR_REFUND_CONFIRMED',
      title: 'Buyer Confirmed Offline Refund',
      body: `Buyer confirmed receipt of refund ${result.saved.amountMinor} ${result.saved.currency}.`,
      actionUrl: `/vendor/orders/${orderId}`,
      metadata: { refundId: result.saved.id, orderId },
      idempotencyPrefix: `vendor-refund-conf:${result.saved.id}`,
    });

    return result.saved;
  }

  async disputeRefundByBuyer(
    user: AuthenticatedOrgUser,
    orderId: string,
    refundId: string,
    dto: DisputeVendorRefundDto,
  ) {
    if (!user?.organizationId) {
      throw new ForbiddenException('Organization context is required.');
    }
    const buyerOrgId = user.organizationId;

    const result = await this.prisma.$transaction(async (tx) => {
      if (typeof (tx as any).$queryRaw === 'function') {
        await tx.$queryRaw`SELECT id FROM "VendorOrderRefundRecord" WHERE id = ${refundId} FOR UPDATE`;
      }
      const refund = await tx.vendorOrderRefundRecord.findUnique({
        where: { id: refundId },
        include: { vendorAccount: { select: { organizationId: true } } },
      });
      if (!refund || refund.orderId !== orderId) {
        throw new NotFoundException('Refund record not found.');
      }
      if (refund.buyerOrganizationId !== buyerOrgId) {
        throw new ForbiddenException('You do not have access to this refund.');
      }
      if (refund.status !== VendorOrderRefundStatus.RECORDED) {
        throw new BadRequestException(
          `Only RECORDED refunds can be disputed (current status: ${refund.status}).`,
        );
      }

      const saved = await tx.vendorOrderRefundRecord.update({
        where: { id: refund.id },
        data: {
          status: VendorOrderRefundStatus.DISPUTED,
          disputeReason: dto.reason.trim(),
          disputedAt: new Date(),
        },
      });

      await tx.auditLog.create({
        data: {
          actorId: user.id,
          actorType: ActorType.USER,
          action: 'vendor.refund.disputed',
          resourceType: 'VendorOrderRefundRecord',
          resourceId: saved.id,
          changes: {
            previousStatus: refund.status,
            newStatus: VendorOrderRefundStatus.DISPUTED,
            reason: dto.reason.trim(),
          },
        },
      });

      return { saved, vendorOrgId: refund.vendorAccount.organizationId };
    });

    await this.vendorNotifications.notifyOrganizationAdmins({
      organizationId: result.vendorOrgId,
      type: 'VENDOR_REFUND_DISPUTED',
      title: 'Buyer Disputed Offline Refund',
      body: `Buyer disputed refund ${result.saved.amountMinor} ${result.saved.currency}: ${dto.reason.trim()}`,
      actionUrl: `/vendor/orders/${orderId}`,
      metadata: { refundId: result.saved.id, orderId },
      idempotencyPrefix: `vendor-refund-disp:${result.saved.id}`,
    });

    return result.saved;
  }

  private assertPlatformAdmin(user: AuthenticatedOrgUser) {
    if (user?.role !== UserRole.ADMIN && user?.role !== UserRole.SUPER_ADMIN) {
      throw new ForbiddenException('Platform administrator access required.');
    }
  }

  async adminListDisputedPayments(
    user: AuthenticatedOrgUser,
    query: ListVendorPaymentsQueryDto,
  ) {
    this.assertPlatformAdmin(user);
    const { safePage, safeLimit } = this.parsePagination(
      query.page,
      query.limit,
    );
    const where: Prisma.VendorOrderPaymentWhereInput = {
      status: VendorOrderPaymentStatus.DISPUTED,
    };
    const [items, total] = await Promise.all([
      this.prisma.vendorOrderPayment.findMany({
        where,
        skip: (safePage - 1) * safeLimit,
        take: safeLimit,
        orderBy: { disputedAt: 'desc' },
        include: {
          order: { select: { id: true, orderNumber: true, totalMinor: true } },
          buyerOrganization: { select: { id: true, name: true } },
          vendorAccount: {
            select: {
              id: true,
              organization: { select: { id: true, name: true } },
            },
          },
          statusHistory: { orderBy: { createdAt: 'desc' } },
        },
      }),
      this.prisma.vendorOrderPayment.count({ where }),
    ]);

    return {
      items: items.map((p) => this.sanitizePayment(p)),
      pagination: {
        page: safePage,
        limit: safeLimit,
        total,
        totalPages: Math.ceil(total / safeLimit),
      },
    };
  }

  async adminResolveDisputedPayment(
    user: AuthenticatedOrgUser,
    paymentId: string,
    dto: ResolveDisputedPaymentDto,
  ) {
    this.assertPlatformAdmin(user);

    const targetStatus =
      dto.resolution === 'CONFIRMED'
        ? VendorOrderPaymentStatus.CONFIRMED
        : VendorOrderPaymentStatus.REVERSED;

    const result = await this.prisma.$transaction(async (tx) => {
      if (typeof (tx as any).$queryRaw === 'function') {
        await tx.$queryRaw`SELECT id FROM "VendorOrderPayment" WHERE id = ${paymentId} FOR UPDATE`;
      }
      const payment = await tx.vendorOrderPayment.findUnique({
        where: { id: paymentId },
        include: { vendorAccount: { select: { organizationId: true } } },
      });
      if (!payment) {
        throw new NotFoundException('Payment record not found.');
      }
      if (payment.status !== VendorOrderPaymentStatus.DISPUTED) {
        throw new BadRequestException(
          `Only DISPUTED payments can be resolved (current status: ${payment.status}).`,
        );
      }

      if (typeof (tx as any).$queryRaw === 'function') {
        await tx.$queryRaw`SELECT id FROM "VendorOrder" WHERE id = ${payment.orderId} FOR UPDATE`;
      }

      const now = new Date();
      const saved = await tx.vendorOrderPayment.update({
        where: { id: payment.id },
        data: {
          status: targetStatus,
          ...(targetStatus === VendorOrderPaymentStatus.CONFIRMED
            ? { verifiedByUserId: user.id, verifiedAt: now }
            : { reversedAt: now }),
        },
      });

      await tx.vendorOrderPaymentStatusHistory.create({
        data: {
          paymentId: saved.id,
          previousStatus: payment.status,
          newStatus: targetStatus,
          reason: dto.reason.trim(),
          actorUserId: user.id,
        },
      });

      await tx.auditLog.create({
        data: {
          actorId: user.id,
          actorType: ActorType.USER,
          action:
            targetStatus === VendorOrderPaymentStatus.CONFIRMED
              ? 'vendor.payment.dispute_confirmed'
              : 'vendor.payment.reversed',
          resourceType: 'VendorOrderPayment',
          resourceId: saved.id,
          changes: {
            previousStatus: payment.status,
            newStatus: targetStatus,
            reason: dto.reason.trim(),
          },
        },
      });

      return { saved, vendorOrgId: payment.vendorAccount.organizationId };
    });

    await Promise.allSettled([
      this.vendorNotifications.notifyOrganizationAdmins({
        organizationId: result.saved.buyerOrganizationId,
        type:
          targetStatus === VendorOrderPaymentStatus.CONFIRMED
            ? 'VENDOR_PAYMENT_CONFIRMED'
            : 'VENDOR_PAYMENT_DISPUTED',
        title: `Disputed Payment ${targetStatus}`,
        body: `Admin resolved disputed payment (${result.saved.amountMinor} ${result.saved.currency}) as ${targetStatus}: ${dto.reason.trim()}`,
        actionUrl: `/buyer/vendor/payments/${result.saved.id}`,
        metadata: { paymentId: result.saved.id },
        idempotencyPrefix: `vendor-pay-res-b:${result.saved.id}`,
      }),
      this.vendorNotifications.notifyOrganizationAdmins({
        organizationId: result.vendorOrgId,
        type:
          targetStatus === VendorOrderPaymentStatus.CONFIRMED
            ? 'VENDOR_PAYMENT_CONFIRMED'
            : 'VENDOR_PAYMENT_DISPUTED',
        title: `Disputed Payment ${targetStatus}`,
        body: `Admin resolved disputed payment (${result.saved.amountMinor} ${result.saved.currency}) as ${targetStatus}: ${dto.reason.trim()}`,
        actionUrl: `/vendor/payments/${result.saved.id}`,
        metadata: { paymentId: result.saved.id },
        idempotencyPrefix: `vendor-pay-res-v:${result.saved.id}`,
      }),
    ]);

    return this.sanitizePayment(result.saved);
  }

  async adminListDisputedRefunds(
    user: AuthenticatedOrgUser,
    query: ListVendorRefundsQueryDto,
  ) {
    this.assertPlatformAdmin(user);
    const { safePage, safeLimit } = this.parsePagination(
      query.page,
      query.limit,
    );
    const where: Prisma.VendorOrderRefundRecordWhereInput = {
      status: VendorOrderRefundStatus.DISPUTED,
    };
    const [items, total] = await Promise.all([
      this.prisma.vendorOrderRefundRecord.findMany({
        where,
        skip: (safePage - 1) * safeLimit,
        take: safeLimit,
        orderBy: { disputedAt: 'desc' },
        include: {
          order: { select: { id: true, orderNumber: true } },
          buyerOrganization: { select: { id: true, name: true } },
          vendorAccount: {
            select: {
              id: true,
              organization: { select: { id: true, name: true } },
            },
          },
        },
      }),
      this.prisma.vendorOrderRefundRecord.count({ where }),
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

  async adminGetProofDownloadUrl(user: AuthenticatedOrgUser, paymentId: string) {
    this.assertPlatformAdmin(user);
    const payment = await this.prisma.vendorOrderPayment.findUnique({
      where: { id: paymentId },
    });
    if (!payment || !payment.proofKey) {
      throw new NotFoundException('Payment proof attachment not found.');
    }
    const downloadUrl = await this.storage.getSignedDownloadUrl(
      payment.proofKey,
      900,
    );
    return {
      paymentId: payment.id,
      fileName: payment.proofFileName,
      downloadUrl,
    };
  }
}
