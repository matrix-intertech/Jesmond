import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { isProcurementNotification, PROCUREMENT_RFQ_PREFIX } from './procurement-notification-rules';

/** Rechecks persisted resources and the recipient's current organization membership.
 * See docs/procurement-notification-authorization.md and its SQL differential
 * tests before changing these rules.
 */
@Injectable()
export class ProcurementNotificationAccess {
  private readonly logger = new Logger(ProcurementNotificationAccess.name);
  constructor(private readonly prisma: PrismaService) {}
  isProcurement(type: unknown): boolean {
    return isProcurementNotification(type);
  }
  async canRead(n: {
    id: string;
    recipientId: string;
    organizationId: string | null;
    type: string;
    metadata: unknown;
  }): Promise<boolean> {
    if (!this.isProcurement(n.type)) return true;
    if (
      !n.organizationId ||
      !n.metadata ||
      typeof n.metadata !== 'object' ||
      Array.isArray(n.metadata)
    )
      return this.unresolved(n.id);
    const m = n.metadata as Record<string, unknown>;
    const org = n.organizationId;
    const staff = await this.prisma.orgStaff.findFirst({
      where: { userId: n.recipientId, organizationId: org, deletedAt: null },
      select: {
        role: true,
        permissions: true,
        retailBranchId: true,
        branches: { select: { branchId: true } },
      },
    });
    if (!staff) return false;
    const admin = staff.role === 'ADMIN' || staff.permissions.includes('*');
    const branches = new Set(
      [staff.retailBranchId, ...staff.branches.map((b) => b.branchId)].filter(
        Boolean,
      ),
    );
    let orderId = typeof m.orderId === 'string' ? m.orderId : undefined;
    let rfqId = typeof m.rfqId === 'string' ? m.rfqId : undefined;
    let generalConversation = false;
    let conversationVendorOrg: string | undefined;
    if (typeof m.messageId === 'string') {
      const message = await this.prisma.vendorMessage.findUnique({ where: { id: m.messageId }, select: { conversationId: true } });
      if (!message || typeof m.conversationId !== 'string' || message.conversationId !== m.conversationId) return this.unresolved(n.id);
    }
    if (typeof m.responseId === 'string') {
      const response = await this.prisma.vendorReviewResponse.findUnique({ where: { id: m.responseId }, select: { reviewId: true } });
      if (!response || typeof m.reviewId !== 'string' || response.reviewId !== m.reviewId) return this.unresolved(n.id);
    }
    if (typeof m.conversationId === 'string') {
      const conv = await this.prisma.vendorConversation.findUnique({
        where: { id: m.conversationId },
        select: {
          buyerOrganizationId: true,
          orderId: true,
          rfqId: true,
          contextType: true,
          vendorAccount: { select: { organizationId: true } },
        },
      });
      if (!conv) return this.unresolved(n.id);
      if (
        conv.buyerOrganizationId !== org &&
        conv.vendorAccount.organizationId !== org
      )
        return false;
      if (
        (orderId && orderId !== conv.orderId) ||
        (rfqId && rfqId !== conv.rfqId)
      )
        return this.unresolved(n.id);
      orderId = conv.orderId ?? orderId;
      rfqId = conv.rfqId ?? rfqId;
      generalConversation =
        conv.contextType === 'GENERAL' && !conv.orderId && !conv.rfqId;
      conversationVendorOrg = conv.vendorAccount.organizationId;
    }
    const referenceOrderIds: string[] = [];
    for (const [key, find] of [
      [
        'paymentId',
        (id: string) =>
          this.prisma.vendorOrderPayment.findUnique({
            where: { id },
            select: { orderId: true },
          }),
      ],
      [
        'invoiceId',
        (id: string) =>
          this.prisma.vendorInvoice.findUnique({
            where: { id },
            select: { orderId: true },
          }),
      ],
      [
        'refundId',
        (id: string) =>
          this.prisma.vendorOrderRefundRecord.findUnique({
            where: { id },
            select: { orderId: true },
          }),
      ],
      [
        'reviewId',
        (id: string) =>
          this.prisma.vendorReview.findUnique({
            where: { id },
            select: { orderId: true },
          }),
      ],
    ] as const) {
      if (typeof m[key] === 'string') {
        const ref = await find(m[key] as string);
        if (!ref) return this.unresolved(n.id);
        referenceOrderIds.push(ref.orderId);
      }
    }
    const referenceRfqIds: string[] = [];
    if (typeof m.quotationId === 'string') {
      const q = await this.prisma.vendorQuotation.findUnique({
        where: { id: m.quotationId },
        select: { rfqId: true },
      });
      if (!q) return this.unresolved(n.id);
      referenceRfqIds.push(q.rfqId);
    }
    // recipientId also names a notification recipient in unrelated contexts; only RFQ participation events use it here.
    if (n.type.startsWith(PROCUREMENT_RFQ_PREFIX) && typeof m.recipientId === 'string') {
      const r = await this.prisma.vendorRfqRecipient.findUnique({
        where: { id: m.recipientId },
        select: { rfqId: true },
      });
      if (!r) return this.unresolved(n.id);
      referenceRfqIds.push(r.rfqId);
    }
    if (orderId) referenceOrderIds.push(orderId);
    if (rfqId) referenceRfqIds.push(rfqId);
    if (
      new Set(referenceOrderIds).size > 1 ||
      new Set(referenceRfqIds).size > 1
    )
      return this.unresolved(n.id);
    let found = generalConversation;
    for (const id of new Set(referenceOrderIds)) {
      const order = await this.prisma.vendorOrder.findUnique({
        where: { id },
        select: {
          buyerOrganizationId: true,
          buyerBranchId: true,
          vendorAccount: { select: { organizationId: true } },
          quotation: { select: { rfqId: true } },
        },
      });
      if (!order) return this.unresolved(n.id);
      if (
        referenceRfqIds.length &&
        (!order.quotation || !referenceRfqIds.includes(order.quotation.rfqId))
      )
        return this.unresolved(n.id);
      if (order.buyerOrganizationId === org) {
        if (
          !admin &&
          (!order.buyerBranchId || !branches.has(order.buyerBranchId))
        )
          return false;
      } else if (order.vendorAccount.organizationId !== org) return false;
      found = true;
    }
    for (const id of new Set(referenceRfqIds)) {
      const rfq = await this.prisma.vendorRfq.findUnique({
        where: { id },
        select: { buyerOrganizationId: true, buyerBranchId: true },
      });
      if (!rfq) return this.unresolved(n.id);
      if (rfq.buyerOrganizationId === org) {
        if (!admin && (!rfq.buyerBranchId || !branches.has(rfq.buyerBranchId)))
          return false;
      } else {
        const recipient = await this.prisma.vendorRfqRecipient.findFirst({
          where: { rfqId: id, vendorAccount: { organizationId: org } },
          select: { id: true },
        });
        if (!recipient) return false;
      }
      found = true;
    }
    if (
      generalConversation &&
      conversationVendorOrg &&
      org !== conversationVendorOrg &&
      referenceOrderIds.length === 0 &&
      referenceRfqIds.length === 0
    )
      return admin || branches.size > 0;
    return found || this.unresolved(n.id);
  }
  private unresolved(id: string): false {
    this.logger.warn(
      `Procurement notification ${id} has missing or inconsistent resource linkage; access withheld for review.`,
    );
    return false;
  }
  async deniedIds(userId: string, organizationId?: string): Promise<string[]> {
    const candidates = await this.prisma.notification.findMany({
      where: {
        recipientId: userId,
        deletedAt: null,
        type: { startsWith: 'VENDOR_' },
        ...(organizationId ? { organizationId } : {}),
      },
      select: {
        id: true,
        recipientId: true,
        organizationId: true,
        type: true,
        metadata: true,
      },
    });
    const denied: string[] = [];
    for (const n of candidates) if (!(await this.canRead(n))) denied.push(n.id);
    return denied;
  }
}
