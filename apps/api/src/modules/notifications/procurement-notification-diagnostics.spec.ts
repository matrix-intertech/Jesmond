import { notificationVisibilitySql } from './notification-visibility-sql';
import { ProcurementNotificationAccess } from './procurement-notification-access';
import { ProcurementNotificationDiagnostics } from './procurement-notification-diagnostics';

describe('ProcurementNotificationDiagnostics', () => {
  it('logs only aggregate counts and not identifiers or metadata', async () => {
    const prisma = { $queryRaw: jest.fn().mockResolvedValue([{ examined: 2n, missing: 1n, inconsistent: 1n, lastCreatedAt: null, lastId: null }]) };
    const diagnostics = new ProcurementNotificationDiagnostics(prisma as any);
    const warn = jest.spyOn((diagnostics as any).logger, 'warn').mockImplementation(() => {});
    await diagnostics.inspect('sensitive-user', 'sensitive-org');
    expect(JSON.parse(warn.mock.calls[0][0])).toEqual({ event: 'procurement_notification_linkage_diagnostic', examined: 2, missing: 1, inconsistent: 1 });
    expect(JSON.stringify(warn.mock.calls)).not.toContain('sensitive');
  });

  it('handles query failure asynchronously without propagating sensitive errors', async () => {
    const prisma = { $queryRaw: jest.fn().mockRejectedValue(new Error('sensitive database detail')) };
    const diagnostics = new ProcurementNotificationDiagnostics(prisma as any);
    const warn = jest.spyOn((diagnostics as any).logger, 'warn').mockImplementation(() => {});
    diagnostics.schedule('user', 'org');
    await new Promise<void>(resolve => setImmediate(() => setImmediate(resolve)));
    expect(warn).toHaveBeenCalledWith(JSON.stringify({ event: 'procurement_notification_diagnostics_failed' }));
    expect(JSON.stringify(warn.mock.calls)).not.toContain('sensitive');
  });

  it('denies buyer-side GENERAL conversation notification for branchless ORG_STAFF in ProcurementNotificationAccess and allows branch-assigned or vendor-side', async () => {
    const prisma: any = {
      orgStaff: {
        findFirst: jest
          .fn()
          .mockResolvedValueOnce({
            role: 'ORG_STAFF',
            permissions: ['buyer.marketplace.view'],
            retailBranchId: null,
            branches: [],
          })
          .mockResolvedValueOnce({
            role: 'ORG_STAFF',
            permissions: ['buyer.marketplace.view'],
            retailBranchId: null,
            branches: [{ branchId: 'branch-1' }],
          })
          .mockResolvedValueOnce({
            role: 'ORG_STAFF',
            permissions: ['vendor.messaging.view'],
            retailBranchId: null,
            branches: [],
          }),
      },
      vendorConversation: {
        findUnique: jest.fn().mockResolvedValue({
          buyerOrganizationId: 'buyer-org',
          orderId: null,
          rfqId: null,
          contextType: 'GENERAL',
          vendorAccount: { organizationId: 'vendor-org' },
        }),
      },
    };
    const access = new ProcurementNotificationAccess(prisma);
    const notif = {
      id: 'notif-1',
      type: 'VENDOR_MESSAGE_RECEIVED',
      recipientId: 'u1',
      organizationId: 'buyer-org',
      metadata: { conversationId: 'conv-gen-1' },
    };

    await expect(access.canRead(notif)).resolves.toBe(false);
    await expect(access.canRead(notif)).resolves.toBe(true);
    await expect(
      access.canRead({ ...notif, organizationId: 'vendor-org' }),
    ).resolves.toBe(true);
  });

  it('includes branch/admin restriction for buyer-side GENERAL conversations in notificationVisibilitySql()', () => {
    const sql = notificationVisibilitySql();
    const joined = sql.strings.join('?');
    expect(joined).toContain('conv_vendor."organizationId" = n."organizationId"');
    expect(joined).toContain('OrgStaffBranch');
  });
});
