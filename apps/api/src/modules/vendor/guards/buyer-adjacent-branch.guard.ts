import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { AuthenticatedOrgUser } from '../services/vendor-onboarding.service';

export type BuyerBranchScope = {
  organizationId: string;
  admin: boolean;
  branchIds: string[];
};
export async function resolveBuyerBranchScope(
  prisma: PrismaService,
  user: AuthenticatedOrgUser,
): Promise<BuyerBranchScope> {
  if (!user?.id || !user.organizationId)
    throw new ForbiddenException('Active organization membership required.');
  const staff = await prisma.orgStaff.findFirst({
    where: {
      userId: user.id,
      organizationId: user.organizationId,
      deletedAt: null,
    },
    select: {
      role: true,
      permissions: true,
      retailBranchId: true,
      branches: { select: { branchId: true } },
    },
  });
  if (!staff)
    throw new ForbiddenException('Active organization membership required.');
  return {
    organizationId: user.organizationId,
    admin:
      staff.role === 'ADMIN' ||
      (Array.isArray(staff.permissions) && staff.permissions.includes('*')),
    branchIds: Array.from(
      new Set(
        [
          staff.retailBranchId,
          ...(staff.branches ?? []).map((b) => b.branchId),
        ].filter((v): v is string => !!v),
      ),
    ),
  };
}
export async function assertOrder(
  prisma: PrismaService,
  scope: BuyerBranchScope,
  orderId: string,
) {
  const order = await prisma.vendorOrder.findFirst({
    where: { id: orderId, buyerOrganizationId: scope.organizationId },
    select: { buyerBranchId: true },
  });
  if (!order) throw new NotFoundException('Procurement order not found.');
  if (
    !scope.admin &&
    (!order.buyerBranchId || !scope.branchIds.includes(order.buyerBranchId))
  )
    throw new ForbiddenException('Access to this order branch is denied.');
}
export async function assertRfq(
  prisma: PrismaService,
  scope: BuyerBranchScope,
  rfqId: string,
) {
  const rfq = await prisma.vendorRfq.findFirst({
    where: { id: rfqId, buyerOrganizationId: scope.organizationId },
    select: { buyerBranchId: true },
  });
  if (!rfq) throw new NotFoundException('RFQ not found.');
  if (
    !scope.admin &&
    (!rfq.buyerBranchId || !scope.branchIds.includes(rfq.buyerBranchId))
  )
    throw new ForbiddenException('Access to this RFQ branch is denied.');
}
@Injectable()
export class BuyerFinancialBranchGuard implements CanActivate {
  constructor(private readonly prisma: PrismaService) {}
  async canActivate(ctx: ExecutionContext) {
    const req = ctx.switchToHttp().getRequest();
    const scope = await resolveBuyerBranchScope(this.prisma, req.user);
    req.buyerBranchScope = scope;
    let orderId: string | undefined = req.params.orderId;
    if (req.params.paymentId) {
      const p = await this.prisma.vendorOrderPayment.findUnique({
        where: { id: req.params.paymentId },
        select: { orderId: true },
      });
      if (!p) throw new NotFoundException('Payment not found.');
      orderId = p.orderId;
    }
    if (req.params.reviewId) {
      const r = await this.prisma.vendorReview.findUnique({
        where: { id: req.params.reviewId },
        select: { orderId: true },
      });
      if (!r) throw new NotFoundException('Review not found.');
      orderId = r.orderId;
    }
    if (orderId) await assertOrder(this.prisma, scope, orderId);
    return true;
  }
}
@Injectable()
export class BuyerInvoiceBranchGuard implements CanActivate {
  constructor(private readonly prisma: PrismaService) {}
  async canActivate(ctx: ExecutionContext) {
    const req = ctx.switchToHttp().getRequest();
    const scope = await resolveBuyerBranchScope(this.prisma, req.user);
    req.buyerBranchScope = scope;
    if (req.params.id) {
      const invoice = await this.prisma.vendorInvoice.findFirst({
        where: { id: req.params.id, buyerOrganizationId: scope.organizationId },
        select: { orderId: true },
      });
      if (!invoice) throw new NotFoundException('Invoice not found.');
      await assertOrder(this.prisma, scope, invoice.orderId);
    }
    return true;
  }
}
@Injectable()
export class BuyerMessagingBranchGuard implements CanActivate {
  constructor(private readonly prisma: PrismaService) {}
  async canActivate(ctx: ExecutionContext) {
    const req = ctx.switchToHttp().getRequest();
    const scope = await resolveBuyerBranchScope(this.prisma, req.user);
    req.buyerBranchScope = scope;
    let orderId: string | undefined;
    let rfqId: string | undefined;
    if (req.params.id) {
      const conversation = await this.prisma.vendorConversation.findFirst({
        where: { id: req.params.id, buyerOrganizationId: scope.organizationId },
        select: { orderId: true, rfqId: true },
      });
      if (!conversation) throw new NotFoundException('Conversation not found.');
      orderId = conversation.orderId ?? undefined;
      rfqId = conversation.rfqId ?? undefined;
    } else if (req.method === 'POST') {
      orderId = req.body?.orderId;
      rfqId = req.body?.rfqId;
      if (req.body?.rfqRecipientId) {
        const r = await this.prisma.vendorRfqRecipient.findUnique({
          where: { id: req.body.rfqRecipientId },
          select: { rfqId: true },
        });
        if (!r) throw new NotFoundException('RFQ invitation not found.');
        rfqId = r.rfqId;
      }
    }
    if (orderId) await assertOrder(this.prisma, scope, orderId);
    if (rfqId) await assertRfq(this.prisma, scope, rfqId);
    if (
      !orderId &&
      !rfqId &&
      (req.params.id || req.method === 'POST') &&
      !scope.admin &&
      scope.branchIds.length === 0
    ) {
      throw new ForbiddenException(
        'Branch assignment is required to access procurement conversations.',
      );
    }
    return true;
  }
}
