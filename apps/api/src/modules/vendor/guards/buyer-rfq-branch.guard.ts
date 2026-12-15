import { CanActivate, ExecutionContext, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { BuyerRequest } from '../../buyer/guards/buyer-access.guard';

/** BuyerAccessGuard resolves membership and permissions first. This guard checks the stored RFQ branch. */
@Injectable()
export class BuyerRfqBranchGuard implements CanActivate {
  constructor(private readonly prisma: PrismaService) {}
  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<BuyerRequest & { params: { rfqId?: string; orderId?: string } }>();
    const buyer = req.buyerContext;
    if (!buyer) throw new ForbiddenException('Buyer context required.');
    const membership = await this.prisma.orgStaff.findFirst({ where: { userId: buyer.userId, organizationId: buyer.organizationId, deletedAt: null }, select: { retailBranchId: true, branches: { select: { branchId: true } } } });
    if (!membership) throw new ForbiddenException('Active membership required.');
    buyer.branchIds = Array.from(new Set([membership.retailBranchId, ...membership.branches.map(b => b.branchId)].filter((id): id is string => !!id)));
    const admin = buyer.orgRole === 'ADMIN' || buyer.permissions.includes('*');
    if (req.params?.orderId) {
      const order = await this.prisma.vendorOrder.findFirst({ where: { id: req.params.orderId, buyerOrganizationId: buyer.organizationId }, select: { buyerBranchId: true } });
      if (!order) throw new NotFoundException('Order not found.');
      if (!admin && (!order.buyerBranchId || !buyer.branchIds.includes(order.buyerBranchId))) throw new ForbiddenException('Access to this order branch is denied.');
    } else if (req.params?.rfqId) {
      const rfq = await this.prisma.vendorRfq.findFirst({ where: { id: req.params.rfqId, buyerOrganizationId: buyer.organizationId }, select: { buyerBranchId: true } });
      if (!rfq) throw new NotFoundException('RFQ not found.');
      if (!admin && (!rfq.buyerBranchId || !buyer.branchIds.includes(rfq.buyerBranchId))) throw new ForbiddenException('Access to this RFQ branch is denied.');
    } else if (context.switchToHttp().getRequest().method === 'POST') {
      const branchId = req.body?.buyerBranchId;
      if (!branchId && !admin) throw new ForbiddenException('A buyer branch is required.');
      if (branchId) {
        if (typeof branchId !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(branchId)) throw new ForbiddenException('Invalid buyer branch.');
        const branch = await this.prisma.retailBranch.findFirst({ where: { id: branchId, organizationId: buyer.organizationId, isActive: true }, select: { id: true } });
        if (!branch || (!admin && !buyer.branchIds.includes(branchId))) throw new ForbiddenException('Access to this buyer branch is denied.');
      }
    }
    return true;
  }
}
