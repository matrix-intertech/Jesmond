import { ForbiddenException } from '@nestjs/common';
import {
  UserRole,
  VendorBranchScope,
  VendorBusinessScope,
  VendorEmployeeStatus,
  VendorInvoiceStatus,
  VendorQuotationStatus,
} from '@prisma/client';
import { VendorEmployeesService } from './services/vendor-employees.service';
import { VendorAccessService } from './services/vendor-access.service';
import { VendorInvoicesService } from './services/vendor-invoices.service';
import { VendorQuotationsService } from './services/vendor-quotations.service';
import { VendorInventoryService } from './services/vendor-inventory.service';
import { VendorStockMovementService } from './services/vendor-stock-movement.service';
import { VendorOrdersService } from './services/vendor-orders.service';
import { VendorPaymentsService } from './services/vendor-payments.service';
import { VendorReviewsService } from './services/vendor-reviews.service';
import { VendorRfqService } from './services/vendor-rfq.service';
import {
  assertVendorProfileAccess,
  VendorPermissionGuard,
} from './guards/vendor-permission.guard';
import { buildVendorInvoicePdfBuffer } from './utils/invoice-pdf.util';
import { buildVendorQuotationPdfBuffer } from './utils/quotation-pdf.util';

describe('Vendor Enhancements (Business Assignment, Invoice Creator, Quotation PDF)', () => {
  describe('Feature 1: Vendor Employee Business Assignment', () => {
    it('invites an employee with ASSIGNED_BUSINESSES and multiple profileIds, then updates to remove all', async () => {
      const createdBusinessRows: any[] = [];
      const deletedBusinessCalls: any[] = [];
      const revokedUsers: string[] = [];

      const tx = {
        vendorEmployee: {
          create: jest.fn().mockResolvedValue({
            id: 'emp-1',
            email: 'staff@vendor.com',
            businessScope: VendorBusinessScope.ASSIGNED_BUSINESSES,
            branchScope: VendorBranchScope.ALL_BRANCHES,
            inviteTokenHash: 'hash',
          }),
          update: jest.fn().mockResolvedValue({
            id: 'emp-1',
            email: 'staff@vendor.com',
            businessScope: VendorBusinessScope.ASSIGNED_BUSINESSES,
            branchScope: VendorBranchScope.ALL_BRANCHES,
            inviteTokenHash: null,
          }),
        },
        vendorEmployeeBranch: {
          deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
          createMany: jest.fn().mockResolvedValue({ count: 0 }),
        },
        vendorEmployeeBusiness: {
          deleteMany: jest.fn().mockImplementation((args) => {
            deletedBusinessCalls.push(args);
            return Promise.resolve({ count: 0 });
          }),
          createMany: jest.fn().mockImplementation((args) => {
            createdBusinessRows.push(...args.data);
            return Promise.resolve({ count: args.data.length });
          }),
        },
        session: {
          updateMany: jest.fn().mockImplementation((args) => {
            revokedUsers.push(args.where.userId);
            return Promise.resolve({ count: 1 });
          }),
        },
        auditLog: {
          create: jest.fn().mockResolvedValue({ id: 'audit-1' }),
        },
      };

      const prisma: any = {
        vendorAccount: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'va-1',
            organizationId: 'org-1',
          }),
        },
        vendorRole: {
          upsert: jest.fn().mockResolvedValue({}),
          findUnique: jest.fn().mockResolvedValue({
            id: 'role-1',
            vendorAccountId: 'va-1',
            slug: 'sales',
            permissions: ['vendor.orders.view'],
          }),
        },
        vendorEmployee: {
          findFirst: jest.fn().mockResolvedValue({ id: 'owner-emp', isOwner: true, status: VendorEmployeeStatus.ACTIVE, vendorRole: { permissions: ['*'] } }),
          findUnique: jest.fn().mockResolvedValue(null),
        },
        vendorBusinessProfile: {
          findMany: jest.fn().mockResolvedValue([{ id: 'prof-1' }, { id: 'prof-2' }]),
        },
        $transaction: jest.fn().mockImplementation((cb) => cb(tx)),
      };

      const service = new VendorEmployeesService(prisma);
      const ownerUser: any = {
        id: 'owner-user',
        role: UserRole.ORG_STAFF,
        organizationId: 'org-1',
      };

      await service.inviteEmployee(ownerUser, {
        email: 'staff@vendor.com',
        vendorRoleId: 'role-1',
        businessScope: VendorBusinessScope.ASSIGNED_BUSINESSES,
        profileIds: ['prof-1', 'prof-2'],
      });

      expect(createdBusinessRows).toEqual([
        { vendorEmployeeId: 'emp-1', profileId: 'prof-1' },
        { vendorEmployeeId: 'emp-1', profileId: 'prof-2' },
      ]);

      // Now update employee to remove all assigned businesses
      prisma.vendorEmployee.findUnique.mockResolvedValue({
        id: 'emp-1',
        vendorAccountId: 'va-1',
        userId: 'staff-user-1',
        isOwner: false,
        branchScope: VendorBranchScope.ALL_BRANCHES,
        businessScope: VendorBusinessScope.ASSIGNED_BUSINESSES,
      });

      await service.updateEmployee(ownerUser, 'emp-1', {
        businessScope: VendorBusinessScope.ASSIGNED_BUSINESSES,
        profileIds: [],
      });

      expect(deletedBusinessCalls.length).toBeGreaterThanOrEqual(2);
      expect(revokedUsers).toContain('staff-user-1');
    });

    it('populates businessScope and assignedProfileIds in VendorPermissionGuard and enforces access', async () => {
      const prisma: any = {
        vendorEmployee: {
          findFirst: jest.fn().mockResolvedValue({
            id: 'emp-2',
            isOwner: false,
            status: VendorEmployeeStatus.ACTIVE,
            branchScope: VendorBranchScope.ALL_BRANCHES,
            businessScope: VendorBusinessScope.ASSIGNED_BUSINESSES,
            vendorRole: { slug: 'staff', permissions: ['vendor.orders.view'] },
            branches: [],
            businesses: [{ profileId: 'prof-1' }],
          }),
        },
      };

      const reflector: any = {
        getAllAndOverride: jest.fn().mockReturnValue(['vendor.orders.view']),
      };
      const guard = new VendorPermissionGuard(reflector, prisma);
      const req: any = {
        user: { id: 'u-2', role: UserRole.ORG_STAFF, organizationId: 'org-1' },
        vendorAccount: { id: 'va-1' },
      };
      const ctx: any = {
        getHandler: () => ({}),
        getClass: () => ({}),
        switchToHttp: () => ({ getRequest: () => req }),
      };

      await expect(guard.canActivate(ctx)).resolves.toBe(true);
      expect(req.vendorAccessContext.businessScope).toBe(
        VendorBusinessScope.ASSIGNED_BUSINESSES,
      );
      expect(req.vendorAccessContext.assignedProfileIds).toEqual(['prof-1']);

      expect(() =>
        assertVendorProfileAccess(req.vendorAccessContext, 'prof-1'),
      ).not.toThrow();
      expect(() =>
        assertVendorProfileAccess(req.vendorAccessContext, 'prof-2'),
      ).toThrow(ForbiddenException);
      expect(() =>
        assertVendorProfileAccess(
          { ...req.vendorAccessContext, assignedProfileIds: [] },
          'prof-1',
        ),
      ).toThrow(ForbiddenException);
    });

    it('enforces VendorEmployee businessScope inside VendorAccessService', async () => {
      const prisma: any = {
        vendorBusinessProfile: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'prof-2',
            deletedAt: null,
            vendorAccount: { id: 'va-1', organizationId: 'org-1' },
            categories: [],
            locations: [],
          }),
        },
        vendorEmployee: {
          findFirst: jest.fn().mockResolvedValue({
            id: 'emp-2',
            isOwner: false,
            status: VendorEmployeeStatus.ACTIVE,
            branchScope: VendorBranchScope.ALL_BRANCHES,
            businessScope: VendorBusinessScope.ASSIGNED_BUSINESSES,
            branches: [],
            businesses: [{ profileId: 'prof-1' }],
          }),
        },
      };

      const accessService = new VendorAccessService(prisma);
      await expect(
        accessService.assertStaffHasProfileAccess('prof-2', {
          id: 'u-2',
          role: UserRole.ORG_STAFF,
          organizationId: 'org-1',
          orgRole: 'ORG_STAFF',
        }),
      ).rejects.toThrow(ForbiddenException);
    });
  });

  describe('Feature 2: Invoice Creator Identity & PDF', () => {
    it('returns createdByName on getVendorInvoice and falls back to null for legacy invoices', async () => {
      const prisma: any = {
        vendorAccount: {
          findUnique: jest.fn().mockResolvedValue({ id: 'va-1' }),
        },
        vendorInvoice: {
          findUnique: jest
            .fn()
            .mockResolvedValueOnce({
              id: 'inv-1',
              vendorAccountId: 'va-1',
              profileId: 'prof-1',
              status: VendorInvoiceStatus.SUBMITTED,
              totalMinor: 10000,
              dueDate: new Date('2026-12-31T00:00:00.000Z'),
              createdByUser: {
                id: 'u-1',
                firstName: 'Ava',
                lastName: 'Patel',
                email: 'ava@vendor.com',
              },
              order: { payments: [], refunds: [] },
            })
            .mockResolvedValueOnce({
              id: 'inv-2',
              vendorAccountId: 'va-1',
              profileId: 'prof-1',
              status: VendorInvoiceStatus.SUBMITTED,
              totalMinor: 10000,
              dueDate: new Date('2026-12-31T00:00:00.000Z'),
              createdByUser: null,
              order: { payments: [], refunds: [] },
            }),
        },
      };

      const service = new VendorInvoicesService(prisma);
      const user: any = { id: 'u-1', organizationId: 'org-1', role: UserRole.ADMIN };

      const withCreator = await service.getVendorInvoice(user, 'inv-1');
      expect((withCreator as any).createdByName).toBe('Ava Patel');

      const withoutCreator = await service.getVendorInvoice(user, 'inv-2');
      expect((withoutCreator as any).createdByName).toBeNull();
    });

    it('renders Generated By in invoice PDF with fallback Not available', () => {
      const baseInput = {
        invoiceNumber: 'INV-2026-00001',
        effectiveStatus: 'SUBMITTED',
        invoiceDate: new Date('2026-12-18T00:00:00.000Z'),
        dueDate: new Date('2026-12-31T00:00:00.000Z'),
        currency: 'AUD',
        subtotalMinor: 10000,
        totalMinor: 10000,
        amountPaidMinor: 0,
        pendingVerificationMinor: 0,
        balanceDueMinor: 10000,
        orderNumber: 'ORD-001',
        vendorProfileName: 'Wholesale Co',
        vendorOrganizationName: 'Wholesale Pty Ltd',
        buyerOrganizationName: 'Retail Store',
        items: [],
      };

      const pdfWithName = buildVendorInvoicePdfBuffer({
        ...baseInput,
        createdByName: 'Ava Patel',
      }).toString('latin1');
      expect(pdfWithName.startsWith('%PDF-1.4')).toBe(true);
      expect(pdfWithName).toContain('Generated By: Ava Patel');

      const pdfWithoutName = buildVendorInvoicePdfBuffer({
        ...baseInput,
        createdByName: null,
      }).toString('latin1');
      expect(pdfWithoutName).toContain('Generated By: Not available');
    });
  });

  describe('Feature 3: Quotation PDF Generation & Authorization', () => {
    it('builds a valid QUOTATION PDF buffer clearly distinct from invoices', () => {
      const pdf = buildVendorQuotationPdfBuffer({
        quoteNumber: 'QUO-2026-001',
        version: 2,
        status: 'SUBMITTED',
        createdAt: new Date('2026-12-18T00:00:00.000Z'),
        validUntil: new Date('2027-01-15T00:00:00.000Z'),
        currency: 'AUD',
        subtotalMinor: 20000,
        taxMinor: 2000,
        totalMinor: 22000,
        vendorNotes: 'Includes Sydney metro delivery.',
        rfqNumber: 'RFQ-2026-010',
        rfqTitle: 'Weekly Coffee Beans Supply',
        vendorProfileName: 'Roastery Direct',
        vendorOrganizationName: 'Roastery Pty Ltd',
        vendorAbn: '12345678901',
        buyerOrganizationName: 'Cafe Group',
        buyerBranchName: 'Main Branch',
        items: [
          {
            itemName: 'House Blend 1kg',
            quantity: 10,
            unitOfMeasure: 'bag',
            unitPriceMinor: 2000,
            lineTotalMinor: 20000,
            notes: 'Fresh roast',
          },
        ],
      }).toString('latin1');

      expect(pdf.startsWith('%PDF-1.4')).toBe(true);
      expect(pdf).toContain('QUOTATION');
      expect(pdf).toContain('QUO-2026-001 \\(v2\\)');
      expect(pdf).toContain('RFQ-2026-010');
      expect(pdf).not.toContain('(INVOICE)');
      expect(pdf).not.toContain('PAYMENT RECEIPT');
    });

    it('blocks unauthorized vendor employee and buyer DRAFT quotation PDF downloads', async () => {
      const accessService: any = {
        assertStaffHasProfileAccess: jest
          .fn()
          .mockRejectedValue(new ForbiddenException('Denied')),
      };
      const prisma: any = {
        orgStaff: {
          findFirst: jest.fn().mockResolvedValue({
            id: 'staff-buyer-1',
            role: UserRole.ADMIN,
            permissions: ['*'],
            branches: [],
          }),
        },
        vendorQuotation: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'q-1',
            vendorAccountId: 'va-1',
            profileId: 'prof-2',
            locationId: null,
            rfqId: 'rfq-1',
            buyerOrganizationId: 'buyer-org-1',
            status: VendorQuotationStatus.DRAFT,
            items: [],
            statusHistory: [],
            rfq: { id: 'rfq-1', rfqNumber: 'RFQ-1', title: 'Test', status: 'OPEN' },
          }),
        },
        rfq: {},
        vendorRfq: {
          findFirst: jest.fn().mockResolvedValue({
            id: 'rfq-1',
            buyerOrganizationId: 'buyer-org-1',
            buyerBranchId: null,
          }),
          findUnique: jest.fn().mockResolvedValue({
            id: 'rfq-1',
            buyerOrganizationId: 'buyer-org-1',
            buyerBranchId: null,
          }),
        },
      };
      const rfqService: any = {
        syncLazyExpiry: jest.fn().mockResolvedValue(undefined),
      };

      const quotationsService = new VendorQuotationsService(
        prisma,
        accessService,
        rfqService,
        {} as any,
        {} as any,
      );

      await expect(
        quotationsService.getVendorQuotationPdf(
          { id: 'u-2', role: UserRole.ORG_STAFF, organizationId: 'org-1' } as any,
          'va-1',
          'q-1',
        ),
      ).rejects.toThrow(ForbiddenException);

      // Buyer DRAFT quotation PDF should be rejected with NotFoundException
      await expect(
        quotationsService.getBuyerQuotationPdf(
          { id: 'buyer-1', role: UserRole.ORG_STAFF, organizationId: 'buyer-org-1' } as any,
          'rfq-1',
          'q-1',
          { orgRole: UserRole.ADMIN, permissions: ['*'] } as any,
        ),
      ).rejects.toThrow('Quotation not found.');

      // Buyer cross-org quotation PDF should be rejected with ForbiddenException
      prisma.vendorQuotation.findUnique.mockResolvedValueOnce({
        id: 'q-2',
        rfqId: 'rfq-1',
        buyerOrganizationId: 'other-buyer-org',
        status: VendorQuotationStatus.SUBMITTED,
      });
      await expect(
        quotationsService.getBuyerQuotationPdf(
          { id: 'buyer-1', role: UserRole.ORG_STAFF, organizationId: 'buyer-org-1' } as any,
          'rfq-1',
          'q-2',
          { orgRole: UserRole.ADMIN, permissions: ['*'] } as any,
        ),
      ).rejects.toThrow(ForbiddenException);
    });
  });

  describe('Security Audit Regressions', () => {
    it('defaults newly invited employees to ASSIGNED_BUSINESSES with zero businesses when omitted', async () => {
      let capturedCreateData: any;
      const tx = {
        vendorEmployee: {
          create: jest.fn().mockImplementation((args) => {
            capturedCreateData = args.data;
            return Promise.resolve({
              id: 'emp-new',
              ...args.data,
              inviteTokenHash: 'hash',
            });
          }),
        },
        vendorEmployeeBranch: { deleteMany: jest.fn(), createMany: jest.fn() },
        vendorEmployeeBusiness: { deleteMany: jest.fn(), createMany: jest.fn() },
        auditLog: { create: jest.fn().mockResolvedValue({ id: 'a-1' }) },
      };
      const prisma: any = {
        vendorAccount: {
          findUnique: jest.fn().mockResolvedValue({ id: 'va-1', organizationId: 'org-1' }),
        },
        vendorRole: {
          upsert: jest.fn().mockResolvedValue({}),
          findUnique: jest.fn().mockResolvedValue({
            id: 'role-1',
            vendorAccountId: 'va-1',
            slug: 'sales',
            permissions: ['vendor.orders.view'],
          }),
        },
        vendorEmployee: {
          findFirst: jest.fn().mockResolvedValue({
            id: 'owner-emp',
            isOwner: true,
            status: VendorEmployeeStatus.ACTIVE,
            vendorRole: { permissions: ['*'] },
          }),
          findUnique: jest.fn().mockResolvedValue(null),
        },
        $transaction: jest.fn().mockImplementation((cb) => cb(tx)),
      };
      const service = new VendorEmployeesService(prisma);
      await service.inviteEmployee(
        { id: 'owner-u', role: UserRole.ORG_STAFF, organizationId: 'org-1' } as any,
        { email: 'new@vendor.com', vendorRoleId: 'role-1' },
      );

      expect(capturedCreateData.businessScope).toBe(
        VendorBusinessScope.ASSIGNED_BUSINESSES,
      );
      expect(tx.vendorEmployeeBusiness.createMany).not.toHaveBeenCalled();
    });

    it('blocks cross-business IDOR on updateDraftInvoice, submitInvoice, and cancelInvoice', async () => {
      const accessService: any = {
        assertStaffHasProfileAccess: jest
          .fn()
          .mockRejectedValue(new ForbiddenException('Business denied')),
      };
      const tx = {
        vendorInvoice: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'inv-other',
            vendorAccountId: 'va-1',
            profileId: 'prof-unassigned',
            status: VendorInvoiceStatus.DRAFT,
            order: { locationId: 'loc-other' },
          }),
          update: jest.fn(),
        },
      };
      const prisma: any = {
        vendorAccount: {
          findUnique: jest.fn().mockResolvedValue({ id: 'va-1', status: 'APPROVED' }),
        },
        vendorInvoice: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'inv-other',
            vendorAccountId: 'va-1',
            profileId: 'prof-unassigned',
            status: VendorInvoiceStatus.DRAFT,
            order: { locationId: 'loc-other' },
          }),
          update: jest.fn(),
        },
        $transaction: jest.fn().mockImplementation((cb) => cb(tx)),
      };

      const service = new VendorInvoicesService(
        prisma,
        accessService,
      );
      const staffUser: any = { id: 'u-staff', organizationId: 'org-1', role: UserRole.ORG_STAFF };

      await expect(
        service.updateDraftInvoice(staffUser, 'inv-other', { notes: 'hacked' }),
      ).rejects.toThrow(ForbiddenException);
      expect(prisma.vendorInvoice.update).not.toHaveBeenCalled();

      await expect(service.submitInvoice(staffUser, 'inv-other')).rejects.toThrow(
        ForbiddenException,
      );
      await expect(
        service.cancelInvoice(staffUser, 'inv-other', 'cancel'),
      ).rejects.toThrow(ForbiddenException);
      expect(tx.vendorInvoice.update).not.toHaveBeenCalled();
    });

    it('enforces businessScope on inventory dashboard and stock movements', async () => {
      const prisma: any = {
        vendorAccount: {
          findUnique: jest.fn().mockResolvedValue({ id: 'va-1', organizationId: 'org-1' }),
        },
        vendorInventory: { findMany: jest.fn().mockResolvedValue([]) },
        vendorOffering: { count: jest.fn().mockResolvedValue(0), findMany: jest.fn().mockResolvedValue([]) },
        vendorStockMovement: { findMany: jest.fn().mockResolvedValue([]), count: jest.fn().mockResolvedValue(0) },
      };
      const accessService: any = {
        isPlatformAdmin: jest.fn().mockReturnValue(false),
        assertStaffHasProfileAccess: jest.fn().mockResolvedValue({}),
      };

      const inventoryService = new VendorInventoryService(prisma, accessService);
      const movementService = new VendorStockMovementService(prisma, accessService);
      const staffUser: any = { id: 'u-2', organizationId: 'org-1', role: UserRole.ORG_STAFF };

      const zeroCtx: any = {
        isOwner: false,
        branchScope: VendorBranchScope.ALL_BRANCHES,
        assignedLocationIds: [],
        businessScope: VendorBusinessScope.ASSIGNED_BUSINESSES,
        assignedProfileIds: [],
      };

      const emptyDash = await inventoryService.getInventoryDashboard('va-1', staffUser, {}, zeroCtx);
      expect(emptyDash.items).toEqual([]);
      expect(prisma.vendorInventory.findMany).not.toHaveBeenCalled();

      const emptyMoves = await movementService.listVendorMovements('va-1', staffUser, {}, zeroCtx);
      expect(emptyMoves.items).toEqual([]);
      expect(prisma.vendorStockMovement.findMany).not.toHaveBeenCalled();

      const restrictedCtx: any = { ...zeroCtx, assignedProfileIds: ['prof-1'] };
      await expect(
        inventoryService.getInventoryDashboard('va-1', staffUser, { profileId: 'prof-2' }, restrictedCtx),
      ).rejects.toThrow(ForbiddenException);
      await expect(
        movementService.listVendorMovements('va-1', staffUser, { profileId: 'prof-2' }, restrictedCtx),
      ).rejects.toThrow(ForbiddenException);
    });

    it('pushes businessScope filters into Prisma where clauses before pagination across orders, payments, reviews, rfqs, and quotations', async () => {
      const restrictedCtx: any = {
        employeeId: 'emp-1',
        isOwner: false,
        branchScope: VendorBranchScope.ASSIGNED_BRANCHES,
        assignedLocationIds: ['loc-a1'],
        businessScope: VendorBusinessScope.ASSIGNED_BUSINESSES,
        assignedProfileIds: ['prof-a'],
      };
      const staffUser: any = {
        id: 'u-1',
        organizationId: 'org-1',
        role: UserRole.ORG_STAFF,
      };
      const accessService: any = {
        isOrgAdminOrVendorAdmin: jest.fn().mockReturnValue(false),
      };

      const prisma: any = {
        vendorOrder: {
          findMany: jest.fn().mockResolvedValue([]),
          count: jest.fn().mockResolvedValue(4),
        },
        vendorOrderPayment: {
          findMany: jest.fn().mockResolvedValue([]),
          count: jest.fn().mockResolvedValue(3),
        },
        vendorReview: {
          findMany: jest.fn().mockResolvedValue([]),
          count: jest.fn().mockResolvedValue(2),
        },
        vendorRfqRecipient: {
          findMany: jest.fn().mockResolvedValue([]),
          count: jest.fn().mockResolvedValue(5),
        },
        vendorQuotation: {
          findMany: jest.fn().mockResolvedValue([]),
          count: jest.fn().mockResolvedValue(6),
        },
      };

      const ordersRes = await new VendorOrdersService(prisma, accessService, {} as any, {} as any).listVendorOrders(
        staffUser,
        'va-1',
        { page: '2', limit: '2' } as any,
        restrictedCtx,
      );
      expect(prisma.vendorOrder.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          skip: 2,
          take: 2,
          where: expect.objectContaining({
            vendorAccountId: 'va-1',
            AND: expect.arrayContaining([
              { profileId: { in: ['prof-a'] } },
              { OR: [{ locationId: null }, { locationId: { in: ['loc-a1'] } }] },
            ]),
          }),
        }),
      );
      expect(ordersRes.pagination.total).toBe(4);

      const paymentsRes = await new VendorPaymentsService(prisma, accessService, {} as any, {} as any).listVendorPayments(
        staffUser,
        'va-1',
        { page: '1', limit: '10' } as any,
        restrictedCtx,
      );
      expect(prisma.vendorOrderPayment.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            vendorAccountId: 'va-1',
            order: expect.objectContaining({
              AND: expect.arrayContaining([{ profileId: { in: ['prof-a'] } }]),
            }),
          }),
        }),
      );
      expect(paymentsRes.pagination.total).toBe(3);

      const reviewsRes = await new VendorReviewsService(prisma, accessService, {} as any).listVendorReviews(
        staffUser,
        'va-1',
        { page: '1', limit: '10' } as any,
        restrictedCtx,
      );
      expect(prisma.vendorReview.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            vendorAccountId: 'va-1',
            vendorProfileId: { in: ['prof-a'] },
          }),
        }),
      );
      expect(reviewsRes.pagination.total).toBe(2);

      const rfqsRes = await new VendorRfqService(prisma, accessService, {} as any, {} as any).listVendorInvitations(
        staffUser,
        'va-1',
        { page: '1', limit: '10' } as any,
        restrictedCtx,
      );
      expect(prisma.vendorRfqRecipient.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            vendorAccountId: 'va-1',
            AND: expect.arrayContaining([{ profileId: { in: ['prof-a'] } }]),
          }),
        }),
      );
      expect(rfqsRes.pagination.total).toBe(5);

      const quotesRes = await new VendorQuotationsService(prisma, accessService, {} as any, {} as any, {} as any).listVendorQuotations(
        staffUser,
        'va-1',
        { page: '1', limit: '10' } as any,
        restrictedCtx,
      );
      expect(prisma.vendorQuotation.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            vendorAccountId: 'va-1',
            AND: expect.arrayContaining([{ profileId: { in: ['prof-a'] } }]),
          }),
        }),
      );
      expect(quotesRes.pagination.total).toBe(6);

      // Zero assigned businesses returns empty without hitting DB
      const zeroCtx: any = { ...restrictedCtx, assignedProfileIds: [] };
      prisma.vendorOrder.findMany.mockClear();
      const zeroOrders = await new VendorOrdersService(prisma, accessService, {} as any, {} as any).listVendorOrders(
        staffUser,
        'va-1',
        {} as any,
        zeroCtx,
      );
      expect(zeroOrders.items).toEqual([]);
      expect(zeroOrders.pagination.total).toBe(0);
      expect(prisma.vendorOrder.findMany).not.toHaveBeenCalled();
    });
  });
});
