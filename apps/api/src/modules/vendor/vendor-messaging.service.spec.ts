import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { Prisma, PrismaClient, VendorConversationContextType } from '@prisma/client';
import { VendorConversationAccessService } from './services/vendor-conversation-access.service';
import { VendorMessagingService } from './services/vendor-messaging.service';

describe('VendorMessagingService & VendorConversationAccessService', () => {
  const buyerUser = {
    id: 'user-buyer-1',
    email: 'buyer@example.com',
    role: 'ORG_STAFF',
    organizationId: 'org-buyer-1',
    orgRole: 'ADMIN',
    permissions: ['*'],
  };

  const vendorUser = {
    id: 'user-vendor-1',
    email: 'vendor@example.com',
    role: 'ORG_STAFF',
    organizationId: 'org-vendor-1',
    orgRole: 'ADMIN',
    permissions: ['*'],
  };

  const mockVendorAccessService = {
    isOrgAdminOrVendorAdmin: jest.fn(() => true),
    assertOrgAdminOrVendorAdmin: jest.fn(),
    assertStaffHasProfileAccess: jest.fn().mockResolvedValue(undefined),
  };

  const mockStorageService = {
    uploadVendorMessageAttachment: jest.fn().mockResolvedValue({
      key: 'vendors/messages/conv-1/msg-1/test.pdf',
      url: 'https://cdn.example.com/test.pdf',
      mimeType: 'application/pdf',
      sizeBytes: 128,
    }),
    deleteObjectByKey: jest.fn().mockResolvedValue(undefined),
  };

  const mockNotificationsService = {
    notifyOrganizationAdmins: jest.fn().mockResolvedValue(undefined),
  };

  beforeEach(() => {
    jest.clearAllMocks();
    mockVendorAccessService.isOrgAdminOrVendorAdmin.mockReturnValue(true);
    mockVendorAccessService.assertOrgAdminOrVendorAdmin.mockImplementation(() => undefined);
    mockVendorAccessService.assertStaffHasProfileAccess.mockResolvedValue(undefined);
  });

  describe('VendorConversationAccessService', () => {
    it('denies access to users outside both buyer and vendor organizations', async () => {
      const prisma: any = {
        orgStaff: { findFirst: jest.fn().mockResolvedValue({ id: 'staff-1', role: 'ADMIN', permissions: ['*'], retailBranchId: null, branches: [] }) },
        vendorConversation: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'conv-1',
            contextType: 'GENERAL',
            buyerOrganizationId: 'org-buyer-1',
            vendorAccountId: 'va-1',
            profileId: 'prof-1',
            locationId: null,
            vendorAccount: { id: 'va-1', organizationId: 'org-vendor-1', legalName: 'Acme' },
          }),
        },
        vendorConversationParticipant: { findUnique: jest.fn() },
      };

      const access = new VendorConversationAccessService(
        prisma,
        mockVendorAccessService as any,
      );

      await expect(
        access.assertCanAccessConversation('conv-1', {
          ...buyerUser,
          organizationId: 'org-intruder',
        }),
      ).rejects.toThrow(ForbiddenException);
    });

    it('denies access when participant was explicitly removed', async () => {
      const prisma: any = {
        orgStaff: { findFirst: jest.fn().mockResolvedValue({ id: 'staff-1', role: 'ADMIN', permissions: ['*'], retailBranchId: null, branches: [] }) },
        vendorConversation: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'conv-1',
            contextType: 'GENERAL',
            buyerOrganizationId: 'org-buyer-1',
            vendorAccountId: 'va-1',
            profileId: 'prof-1',
            locationId: null,
            vendorAccount: { id: 'va-1', organizationId: 'org-vendor-1', legalName: 'Acme' },
          }),
        },
        vendorConversationParticipant: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'part-1',
            removedAt: new Date(),
          }),
        },
      };

      const access = new VendorConversationAccessService(
        prisma,
        mockVendorAccessService as any,
      );

      await expect(
        access.assertCanAccessConversation('conv-1', buyerUser),
      ).rejects.toThrow(ForbiddenException);
    });
  });

  describe('VendorMessagingService', () => {
    it('rejects sending a message with empty body and no attachments', async () => {
      const prisma: any = {
        orgStaff: { findFirst: jest.fn().mockResolvedValue({ id: 'staff-1', role: 'ADMIN', permissions: ['*'], retailBranchId: null, branches: [] }) },
        vendorConversation: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'conv-1',
            contextType: 'GENERAL',
            status: 'ACTIVE',
            buyerOrganizationId: 'org-buyer-1',
            vendorAccountId: 'va-1',
            profileId: 'prof-1',
            locationId: null,
            vendorAccount: { id: 'va-1', organizationId: 'org-vendor-1', legalName: 'Acme' },
          }),
        },
        vendorConversationParticipant: { findUnique: jest.fn().mockResolvedValue(null) },
      };

      const access = new VendorConversationAccessService(
        prisma,
        mockVendorAccessService as any,
      );
      const service = new VendorMessagingService(
        prisma,
        mockStorageService as any,
        mockVendorAccessService as any,
        access,
        mockNotificationsService as any,
      );

      await expect(
        service.sendMessage(buyerUser, 'conv-1', { body: '   ' }, []),
      ).rejects.toThrow(BadRequestException);
    });

    it('rejects sending messages to an ARCHIVED conversation', async () => {
      const prisma: any = {
        orgStaff: { findFirst: jest.fn().mockResolvedValue({ id: 'staff-1', role: 'ADMIN', permissions: ['*'], retailBranchId: null, branches: [] }) },
        vendorConversation: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'conv-1',
            contextType: 'GENERAL',
            status: 'ARCHIVED',
            buyerOrganizationId: 'org-buyer-1',
            vendorAccountId: 'va-1',
            profileId: 'prof-1',
            locationId: null,
            vendorAccount: { id: 'va-1', organizationId: 'org-vendor-1', legalName: 'Acme' },
          }),
        },
        vendorConversationParticipant: { findUnique: jest.fn().mockResolvedValue(null) },
      };

      const access = new VendorConversationAccessService(
        prisma,
        mockVendorAccessService as any,
      );
      const service = new VendorMessagingService(
        prisma,
        mockStorageService as any,
        mockVendorAccessService as any,
        access,
        mockNotificationsService as any,
      );

      await expect(
        service.sendMessage(buyerUser, 'conv-1', { body: 'Hello' }, []),
      ).rejects.toThrow(BadRequestException);
    });

    it('cleans up uploaded attachment objects if message transaction fails', async () => {
      const prisma: any = {
        orgStaff: { findFirst: jest.fn().mockResolvedValue({ id: 'staff-1', role: 'ADMIN', permissions: ['*'], retailBranchId: null, branches: [] }) },
        vendorConversation: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'conv-1',
            contextType: 'GENERAL',
            status: 'ACTIVE',
            buyerOrganizationId: 'org-buyer-1',
            vendorAccountId: 'va-1',
            profileId: 'prof-1',
            locationId: null,
            vendorAccount: { id: 'va-1', organizationId: 'org-vendor-1', legalName: 'Acme' },
          }),
        },
        vendorConversationParticipant: { findUnique: jest.fn().mockResolvedValue(null) },
        $transaction: jest.fn().mockRejectedValue(new Error('DB failure')),
      };

      const access = new VendorConversationAccessService(
        prisma,
        mockVendorAccessService as any,
      );
      const service = new VendorMessagingService(
        prisma,
        mockStorageService as any,
        mockVendorAccessService as any,
        access,
        mockNotificationsService as any,
      );

      const file = {
        originalname: 'quote.pdf',
        mimetype: 'application/pdf',
        size: 128,
        buffer: Buffer.from('test'),
      } as Express.Multer.File;

      await expect(
        service.sendMessage(buyerUser, 'conv-1', { body: 'See attached' }, [file]),
      ).rejects.toThrow('DB failure');

      expect(mockStorageService.deleteObjectByKey).toHaveBeenCalledWith(
        'vendors/messages/conv-1/msg-1/test.pdf',
      );
    });

    it('handles P2002 race cleanly when creating an ORDER conversation', async () => {
      const orderConv = {
        id: 'conv-order-1',
        contextType: VendorConversationContextType.ORDER,
        buyerOrganizationId: 'org-buyer-1',
        vendorAccountId: 'va-1',
        profileId: 'prof-1',
        locationId: null,
        orderId: 'order-1',
        rfqId: null,
        rfqRecipientId: null,
        status: 'ACTIVE',
        vendorAccount: { id: 'va-1', organizationId: 'org-vendor-1', legalName: 'Acme' },
      };

      const p2002 = new Prisma.PrismaClientKnownRequestError('Unique constraint', {
        code: 'P2002',
        clientVersion: '5.22.0',
      });

      const prisma: any = {
        orgStaff: { findFirst: jest.fn().mockResolvedValue({ id: 'staff-1', role: 'ADMIN', permissions: [], branches: [], retailBranchId: null }) },
        vendorOrder: {
          findFirst: jest.fn().mockResolvedValue({ buyerBranchId: null }),
          findUnique: jest.fn().mockResolvedValue({
            id: 'order-1',
            buyerOrganizationId: 'org-buyer-1',
            vendorAccountId: 'va-1',
            profileId: 'prof-1',
            locationId: null,
            vendorAccount: { id: 'va-1', organizationId: 'org-vendor-1' },
          }),
        },
        vendorConversation: {
          findUnique: jest
            .fn()
            .mockResolvedValueOnce(null)
            .mockResolvedValueOnce(orderConv)
            .mockResolvedValue(orderConv),
          create: jest.fn().mockRejectedValueOnce(p2002),
        },
        vendorConversationParticipant: {
          upsert: jest.fn().mockResolvedValue({ id: 'part-1' }),
          findUnique: jest.fn().mockResolvedValue(null),
        },
      };

      const access = new VendorConversationAccessService(
        prisma,
        mockVendorAccessService as any,
      );
      const service = new VendorMessagingService(
        prisma,
        mockStorageService as any,
        mockVendorAccessService as any,
        access,
        mockNotificationsService as any,
      );

      const res = await service.createOrGetConversation(buyerUser, 'BUYER', {
        contextType: VendorConversationContextType.ORDER,
        orderId: 'order-1',
      });

      expect(res.id).toBe('conv-order-1');
    });

    it('blocks cross-org participant removal', async () => {
      const prisma: any = {
        orgStaff: { findFirst: jest.fn().mockResolvedValue({ id: 'staff-1', role: 'ADMIN', permissions: ['*'], retailBranchId: null, branches: [] }) },
        vendorConversation: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'conv-1',
            contextType: 'GENERAL',
            status: 'ACTIVE',
            buyerOrganizationId: 'org-buyer-1',
            vendorAccountId: 'va-1',
            profileId: 'prof-1',
            locationId: null,
            vendorAccount: { id: 'va-1', organizationId: 'org-vendor-1', legalName: 'Acme' },
          }),
        },
        vendorConversationParticipant: {
          findUnique: jest
            .fn()
            .mockResolvedValueOnce(null)
            .mockResolvedValueOnce({
              id: 'part-vendor-1',
              userId: vendorUser.id,
              organizationId: 'org-vendor-1',
            }),
        },
      };

      const access = new VendorConversationAccessService(
        prisma,
        mockVendorAccessService as any,
      );
      const service = new VendorMessagingService(
        prisma,
        mockStorageService as any,
        mockVendorAccessService as any,
        access,
        mockNotificationsService as any,
      );

      await expect(
        service.removeParticipant(buyerUser, 'conv-1', vendorUser.id),
      ).rejects.toThrow(ForbiddenException);
    });

    it('returns a 900s signed download URL without exposing raw storageKey on attachment downloads', async () => {
      const storageWithSigned = {
        ...mockStorageService,
        getSignedDownloadUrl: jest
          .fn()
          .mockResolvedValue('https://signed.example.com/file?sig=123'),
      };
      const prisma: any = {
        orgStaff: { findFirst: jest.fn().mockResolvedValue({ id: 'staff-1', role: 'ADMIN', permissions: ['*'], retailBranchId: null, branches: [] }) },
        vendorConversation: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'conv-1',
            contextType: 'GENERAL',
            status: 'ACTIVE',
            buyerOrganizationId: 'org-buyer-1',
            vendorAccountId: 'va-1',
            profileId: 'prof-1',
            locationId: null,
            vendorAccount: { id: 'va-1', organizationId: 'org-vendor-1' },
          }),
        },
        vendorConversationParticipant: {
          findUnique: jest.fn().mockResolvedValue(null),
        },
        vendorMessageAttachment: {
          findFirst: jest.fn().mockResolvedValue({
            id: 'att-1',
            fileName: 'spec.pdf',
            storageKey: 'vendors/messages/conv-1/msg-1/spec.pdf',
            mimeType: 'application/pdf',
            sizeBytes: 1024,
          }),
        },
      };

      const access = new VendorConversationAccessService(
        prisma,
        mockVendorAccessService as any,
      );
      const service = new VendorMessagingService(
        prisma,
        storageWithSigned as any,
        mockVendorAccessService as any,
        access,
        mockNotificationsService as any,
      );

      const dl = await service.getAttachmentDownloadUrl(
        buyerUser,
        'conv-1',
        'att-1',
      );
      expect(dl.downloadUrl).toBe('https://signed.example.com/file?sig=123');
      expect(dl.expiresInSeconds).toBe(900);
      expect((dl as any).storageKey).toBeUndefined();
      expect(storageWithSigned.getSignedDownloadUrl).toHaveBeenCalledWith(
        'vendors/messages/conv-1/msg-1/spec.pdf',
        900,
      );
    });

    it('enforces per-vendor RFQ recipient ownership on RFQ conversation creation', async () => {
      const prisma: any = {
        orgStaff: { findFirst: jest.fn().mockResolvedValue({ id: 'staff-1', role: 'ADMIN', permissions: ['*'], retailBranchId: null, branches: [] }) },
        vendorRfqRecipient: {
          findFirst: jest.fn().mockResolvedValue({
            id: 'rec-vendor-2',
            rfqId: 'rfq-1',
            vendorAccountId: 'va-2',
            profileId: 'prof-2',
            rfq: { id: 'rfq-1', buyerOrganizationId: 'org-buyer-1' },
            vendorAccount: { id: 'va-2', organizationId: 'org-vendor-2' },
          }),
        },
      };

      const access = new VendorConversationAccessService(
        prisma,
        mockVendorAccessService as any,
      );
      const service = new VendorMessagingService(
        prisma,
        mockStorageService as any,
        mockVendorAccessService as any,
        access,
        mockNotificationsService as any,
      );

      await expect(
        service.createOrGetConversation(vendorUser, 'VENDOR', {
          contextType: VendorConversationContextType.RFQ,
          rfqRecipientId: 'rec-vendor-2',
        }),
      ).rejects.toThrow(ForbiddenException);
    });

    it('rejects markAsRead when lastReadMessageId belongs to another conversation', async () => {
      const prisma: any = {
        orgStaff: { findFirst: jest.fn().mockResolvedValue({ id: 'staff-1', role: 'ADMIN', permissions: ['*'], retailBranchId: null, branches: [] }) },
        vendorConversation: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'conv-1',
            contextType: 'GENERAL',
            status: 'ACTIVE',
            buyerOrganizationId: 'org-buyer-1',
            vendorAccountId: 'va-1',
            profileId: 'prof-1',
            locationId: null,
            vendorAccount: { id: 'va-1', organizationId: 'org-vendor-1' },
          }),
        },
        vendorConversationParticipant: {
          findUnique: jest.fn().mockResolvedValue(null),
        },
        vendorMessage: {
          findFirst: jest.fn().mockResolvedValue(null),
        },
      };

      const access = new VendorConversationAccessService(
        prisma,
        mockVendorAccessService as any,
      );
      const service = new VendorMessagingService(
        prisma,
        mockStorageService as any,
        mockVendorAccessService as any,
        access,
        mockNotificationsService as any,
      );

      await expect(
        service.markAsRead(buyerUser, 'conv-1', {
          lastReadMessageId: 'msg-other-conv',
        }),
      ).rejects.toThrow(BadRequestException);
    });
  });

  const dbUrl = process.env.DATABASE_URL ?? '';
  const canRunDisposableDbTests = dbUrl.includes('jesmond_vendor_disposable');

  (canRunDisposableDbTests ? describe : describe.skip)(
    'Disposable DB Constraints & Partial Unique Index',
    () => {
      let db: PrismaClient;

      beforeAll(async () => {
        db = new PrismaClient({ datasources: { db: { url: dbUrl } } });
        await db.$connect();
      });

      afterAll(async () => {
        await db.$disconnect();
      });

      it('enforces VendorConversation_general_active_key and VendorConversation_context_chk', async () => {
        const suffix = Date.now().toString();
        const buyerOrg = await db.organization.create({
          data: {
            name: `MsgBuyer-${suffix}`,
            type: 'PROVIDER',
          },
        });
        const vendorOrg = await db.organization.create({
          data: {
            name: `MsgVendor-${suffix}`,
            type: 'PROVIDER',
          },
        });
        const va = await db.vendorAccount.create({
          data: {
            organizationId: vendorOrg.id,
            status: 'APPROVED',
          },
        });
        const profile = await db.vendorBusinessProfile.create({
          data: {
            vendorAccountId: va.id,
            name: `Vendor Profile ${suffix}`,
            slug: `vendor-prof-${suffix}`,
            isActive: true,
          },
        });

        try {
          const results = await Promise.allSettled([
            db.vendorConversation.create({
              data: {
                contextType: 'GENERAL',
                buyerOrganizationId: buyerOrg.id,
                vendorAccountId: va.id,
                profileId: profile.id,
                status: 'ACTIVE',
              },
            }),
            db.vendorConversation.create({
              data: {
                contextType: 'GENERAL',
                buyerOrganizationId: buyerOrg.id,
                vendorAccountId: va.id,
                profileId: profile.id,
                status: 'ACTIVE',
              },
            }),
          ]);

          const fulfilled = results.filter((r) => r.status === 'fulfilled');
          const rejected = results.filter((r) => r.status === 'rejected');
          expect(fulfilled).toHaveLength(1);
          expect(rejected).toHaveLength(1);

          await expect(
            db.$executeRawUnsafe(
              `INSERT INTO "VendorConversation" ("id","contextType","buyerOrganizationId","vendorAccountId","profileId","orderId","status","createdAt","updatedAt") VALUES ('bad-chk-${suffix}','GENERAL','${buyerOrg.id}','${va.id}','${profile.id}','fake-order','ACTIVE',NOW(),NOW())`,
            ),
          ).rejects.toThrow();
        } finally {
          await db.vendorConversation.deleteMany({
            where: { buyerOrganizationId: buyerOrg.id },
          });
          await db.vendorBusinessProfile.deleteMany({ where: { id: profile.id } });
          await db.vendorAccount.deleteMany({ where: { id: va.id } });
          await db.organization.deleteMany({
            where: { id: { in: [buyerOrg.id, vendorOrg.id] } },
          });
        }
      });
    },
  );
});
