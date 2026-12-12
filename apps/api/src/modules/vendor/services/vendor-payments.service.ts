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
  VendorInvoiceStatus,
  VendorOrderPaymentStatus,
  VendorOrderRefundStatus,
  VendorOrderStatus,
  VendorPaymentSource,
  VendorProcurementPaymentStatus,
} from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { StorageService } from '../../properties/core/storage.service';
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
  ResolveDisputedPaymentDto,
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

  private sanitizePayment<T extends { proofKey?: string | null }>(payment: T) {
    const { proofKey, ...rest } = payment;
    return {
      ...rest,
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
  ) {
    const { safePage, safeLimit } = this.parsePagination(
      query.page,
      query.limit,
    );

    let orderScopeFilter: Prisma.VendorOrderWhereInput = {};
    if (!this.accessService.isOrgAdminOrVendorAdmin(user)) {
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

  async getVendorPayment(
    user: AuthenticatedOrgUser,
    vendorAccountId: string,
    paymentId: string,
  ) {
    const payment = await this.prisma.vendorOrderPayment.findUnique({
      where: { id: paymentId },
      include: {
        order: { select: { id: true, orderNumber: true, profileId: true, locationId: true } },
        statusHistory: { orderBy: { createdAt: 'desc' } },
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
    return this.sanitizePayment(payment);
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
  ) {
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

      const saved = await tx.vendorOrderPayment.update({
        where: { id: payment.id },
        data: {
          status: VendorOrderPaymentStatus.DISPUTED,
          disputeReason: dto.reason.trim(),
          disputedAt: new Date(),
        },
      });

      await tx.vendorOrderPaymentStatusHistory.create({
        data: {
          paymentId: saved.id,
          previousStatus: payment.status,
          newStatus: VendorOrderPaymentStatus.DISPUTED,
          reason: dto.reason.trim(),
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
            reason: dto.reason.trim(),
          },
        },
      });

      return { saved, orderNumber: payment.order.orderNumber };
    });

    await this.vendorNotifications.notifyOrganizationAdmins({
      organizationId: updated.saved.buyerOrganizationId,
      type: 'VENDOR_PAYMENT_DISPUTED',
      title: `Payment Disputed for Order ${updated.orderNumber}`,
      body: `Vendor disputed your payment of ${updated.saved.amountMinor} ${updated.saved.currency}: ${dto.reason.trim()}`,
      actionUrl: `/buyer/vendor/payments/${updated.saved.id}`,
      metadata: { paymentId: updated.saved.id, orderId: updated.saved.orderId },
      idempotencyPrefix: `vendor-pay-disp:${updated.saved.id}`,
    });

    return this.sanitizePayment(updated.saved);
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
