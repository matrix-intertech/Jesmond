import { ForbiddenException } from '@nestjs/common';
import { BuyerRfqBranchGuard } from './guards/buyer-rfq-branch.guard';

describe('buyer RFQ branch authorization', () => {
  const branch = '11111111-1111-4111-8111-111111111111';
  const other = '22222222-2222-4222-8222-222222222222';
  const prisma = { orgStaff: { findFirst: jest.fn() }, retailBranch: { findFirst: jest.fn() }, vendorRfq: { findFirst: jest.fn() }, vendorOrder: { findFirst: jest.fn() } };
  const guard = new BuyerRfqBranchGuard(prisma as any);
  const request = (branchIds: string[], rfqBranch?: string | null, admin = false) => {
    prisma.orgStaff.findFirst.mockResolvedValue({ retailBranchId: branchIds[0] || null, branches: branchIds.slice(1).map(branchId => ({branchId})) });
    prisma.retailBranch.findFirst.mockResolvedValue({id: branch});
    prisma.vendorRfq.findFirst.mockResolvedValue({buyerBranchId: rfqBranch});
    const req = { method:'POST', body:{buyerBranchId:branch}, params: rfqBranch === undefined ? {} : {rfqId:'rfq'}, buyerContext:{userId:'staff',organizationId:'org',orgRole:admin?'ADMIN':'STAFF',permissions:[],branchIds:[]} };
    return { req, ctx:{switchToHttp:()=>({getRequest:()=>req})} as any };
  };
  it('allows assigned staff to create and access their branch RFQ', async () => { const a=request([branch]); await expect(guard.canActivate(a.ctx)).resolves.toBe(true); const b=request([branch],branch); await expect(guard.canActivate(b.ctx)).resolves.toBe(true); });
  it('rejects unassigned staff and another branch', async () => { const a=request([]); await expect(guard.canActivate(a.ctx)).rejects.toThrow(ForbiddenException); const b=request([other],branch); await expect(guard.canActivate(b.ctx)).rejects.toThrow(ForbiddenException); });
  it('restricts branchless legacy RFQs to organization admins', async () => { const a=request([branch],null); await expect(guard.canActivate(a.ctx)).rejects.toThrow(ForbiddenException); const b=request([],null,true); await expect(guard.canActivate(b.ctx)).resolves.toBe(true); });
  it('rejects a branch not belonging to the organization', async () => { const a=request([branch]); prisma.retailBranch.findFirst.mockResolvedValue(null); await expect(guard.canActivate(a.ctx)).rejects.toThrow(ForbiddenException); });
  it('rejects a missing active membership', async () => { const a=request([branch]); prisma.orgStaff.findFirst.mockResolvedValue(null); await expect(guard.canActivate(a.ctx)).rejects.toThrow(ForbiddenException); });
  it('denies a branch-scoped order from another branch', async () => { const a=request([branch]); (a.req.params as any) = { orderId: 'order' }; prisma.vendorOrder.findFirst.mockResolvedValue({ buyerBranchId: other }); await expect(guard.canActivate(a.ctx)).rejects.toThrow(ForbiddenException); });
});
