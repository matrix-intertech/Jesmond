import {
  BadRequestException,
  ConflictException,
  ExecutionContext,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { UserRole, VendorBranchScope, VendorEmployeeStatus } from '@prisma/client';
import { createHash } from 'crypto';
import {
  VENDOR_PERMISSIONS_KEY,
  VendorPermissionGuard,
} from './guards/vendor-permission.guard';
import { VendorEmployeesService } from './services/vendor-employees.service';
import { VendorProfilesController } from './controllers/vendor-profiles.controller';
import { VendorOrdersController } from './controllers/vendor-orders.controller';

describe('Vendor Employee Management & Granular RBAC Security', () => {
  const vendorAccount = { id: 'va-1', organizationId: 'org-1' };
  const ownerUser = {
    id: 'user-owner',
    email: 'owner@vendor.demo',
    role: UserRole.ORG_STAFF,
    organizationId: 'org-1',
    orgRole: UserRole.ADMIN,
    permissions: ['*'],
  };

  function makeContext(
    requiredPerms: string[],
    user: any,
    method = 'GET',
  ): { context: ExecutionContext; request: any } {
    const request: any = { user, vendorAccount, method };
    const handler = function testHandler() {};
    Reflect.defineMetadata(VENDOR_PERMISSIONS_KEY, requiredPerms, handler);
    const context = {
      getHandler: () => handler,
      getClass: () => class DummyController {},
      switchToHttp: () => ({ getRequest: () => request }),
    } as unknown as ExecutionContext;
    return { context, request };
  }

  describe('VendorPermissionGuard', () => {
    it('grants Owner full access across all modules and owner-protected permissions', async () => {
      const prisma: any = {
        vendorEmployee: {
          findFirst: jest.fn().mockResolvedValue({
            id: 'emp-owner',
            isOwner: true,
            status: VendorEmployeeStatus.ACTIVE,
            branchScope: VendorBranchScope.ALL_BRANCHES,
            vendorRole: { slug: 'owner', permissions: ['*'] },
            branches: [],
          }),
        },
      };
      const guard = new VendorPermissionGuard(new Reflector(), prisma);
      const { context, request } = makeContext(
        ['vendor.account.security', 'vendor.subscriptions.manage', 'vendor.invoices.submit'],
        ownerUser,
        'POST',
      );
      await expect(guard.canActivate(context)).resolves.toBe(true);
      expect(request.vendorAccessContext.isOwner).toBe(true);
    });

    it('restricts Admin from owner-only permissions', async () => {
      const prisma: any = {
        vendorEmployee: {
          findFirst: jest.fn().mockResolvedValue({
            id: 'emp-admin',
            isOwner: false,
            status: VendorEmployeeStatus.ACTIVE,
            branchScope: VendorBranchScope.ALL_BRANCHES,
            vendorRole: {
              slug: 'admin',
              permissions: ['vendor.employees.view', 'vendor.invoices.submit'],
            },
            branches: [],
          }),
        },
      };
      const guard = new VendorPermissionGuard(new Reflector(), prisma);

      const ok = makeContext(['vendor.employees.view'], { id: 'user-admin', role: UserRole.ORG_STAFF });
      await expect(guard.canActivate(ok.context)).resolves.toBe(true);

      const blocked = makeContext(['vendor.account.security'], { id: 'user-admin', role: UserRole.ORG_STAFF });
      await expect(guard.canActivate(blocked.context)).rejects.toThrow(ForbiddenException);
    });

    it('enforces granular view-only, invoice submit, and payment confirm vs dispute separation', async () => {
      const prisma: any = {
        vendorEmployee: {
          findFirst: jest.fn().mockResolvedValue({
            id: 'emp-1',
            isOwner: false,
            status: VendorEmployeeStatus.ACTIVE,
            branchScope: VendorBranchScope.ASSIGNED_BRANCHES,
            vendorRole: {
              slug: 'custom',
              permissions: ['vendor.invoices.view', 'vendor.payments.confirm'],
            },
            branches: [{ locationId: 'loc-a' }],
          }),
        },
      };
      const guard = new VendorPermissionGuard(new Reflector(), prisma);

      // Allowed to view invoices
      await expect(
        guard.canActivate(makeContext(['vendor.invoices.view'], { id: 'u1', role: UserRole.ORG_STAFF }).context),
      ).resolves.toBe(true);

      // Denied submitting invoices
      await expect(
        guard.canActivate(makeContext(['vendor.invoices.submit'], { id: 'u1', role: UserRole.ORG_STAFF }).context),
      ).rejects.toThrow(ForbiddenException);

      // Allowed to confirm payments
      await expect(
        guard.canActivate(makeContext(['vendor.payments.confirm'], { id: 'u1', role: UserRole.ORG_STAFF }).context),
      ).resolves.toBe(true);

      // Denied disputing payments
      await expect(
        guard.canActivate(makeContext(['vendor.payments.dispute'], { id: 'u1', role: UserRole.ORG_STAFF }).context),
      ).rejects.toThrow(ForbiddenException);

      // Denied module without access (credit_sales)
      await expect(
        guard.canActivate(makeContext(['vendor.credit_sales.view'], { id: 'u1', role: UserRole.ORG_STAFF }).context),
      ).rejects.toThrow(ForbiddenException);
    });

    it('blocks deactivated and unaccepted invited employees immediately', async () => {
      const prisma: any = {
        vendorEmployee: {
          findFirst: jest.fn().mockResolvedValue({
            id: 'emp-deact',
            isOwner: false,
            status: VendorEmployeeStatus.DEACTIVATED,
            vendorRole: { slug: 'employee', permissions: ['vendor.overview.view'] },
            branches: [],
          }),
        },
      };
      const guard = new VendorPermissionGuard(new Reflector(), prisma);
      await expect(
        guard.canActivate(makeContext(['vendor.overview.view'], { id: 'u-deact', role: UserRole.ORG_STAFF }).context),
      ).rejects.toThrow(ForbiddenException);
    });

    it('preserves backward-compatible access for legacy OrgStaff ADMIN without VendorEmployee rows', async () => {
      const prisma: any = {
        vendorEmployee: { findFirst: jest.fn().mockResolvedValue(null) },
      };
      const guard = new VendorPermissionGuard(new Reflector(), prisma);
      const { context, request } = makeContext(['vendor.invoices.view'], ownerUser);
      await expect(guard.canActivate(context)).resolves.toBe(true);
      expect(request.vendorAccessContext.isOwner).toBe(true);
    });
  });

  describe('Branch-Level Isolation in Controllers', () => {
    it('filters locations and orders to assigned branches and rejects modification of unassigned branch', async () => {
      const locationsService: any = {
        listLocations: jest.fn().mockResolvedValue([
          { id: 'loc-a', name: 'Branch A' },
          { id: 'loc-b', name: 'Branch B' },
        ]),
        updateLocation: jest.fn(),
      };
      const profilesController = new VendorProfilesController(
        {} as any,
        locationsService,
        {} as any,
      );

      const restrictedCtx = {
        isOwner: false,
        permissions: ['vendor.branches.view', 'vendor.branches.update'],
        branchScope: VendorBranchScope.ASSIGNED_BRANCHES,
        assignedLocationIds: ['loc-a'],
      };

      const visible = await profilesController.listLocations('prof-1', {
        user: ownerUser,
        vendorAccessContext: restrictedCtx,
      });
      expect(visible.map((l: any) => l.id)).toEqual(['loc-a']);

      await expect(
        profilesController.updateLocation(
          'prof-1',
          'loc-b',
          { user: ownerUser, vendorAccessContext: restrictedCtx },
          { name: 'Hijack' },
        ),
      ).rejects.toThrow(ForbiddenException);

      const ordersService: any = {
        listVendorOrders: jest.fn().mockResolvedValue({
          items: [
            { id: 'ord-a', locationId: 'loc-a' },
            { id: 'ord-b', locationId: 'loc-b' },
          ],
          total: 2,
        }),
        getVendorOrder: jest.fn().mockResolvedValue({ id: 'ord-b', locationId: 'loc-b' }),
      };
      const ordersController = new VendorOrdersController(ordersService);
      await ordersController.listOrders(
        {
          user: ownerUser,
          vendorAccount: vendorAccount as any,
          vendorAccessContext: restrictedCtx,
        },
        {} as any,
      );
      expect(ordersService.listVendorOrders).toHaveBeenCalledWith(
        ownerUser,
        vendorAccount.id,
        {},
        restrictedCtx,
      );

      await expect(
        ordersController.getOrder(
          {
            user: ownerUser,
            vendorAccount: vendorAccount as any,
            vendorAccessContext: restrictedCtx,
          },
          'ord-b',
        ),
      ).rejects.toThrow(ForbiddenException);
    });
  });

  describe('VendorEmployeesService Security, Invitations & Role Lifecycle', () => {
    function makePrisma(overrides: Record<string, any> = {}) {
      const base: any = {
        vendorAccount: {
          findUnique: jest.fn().mockResolvedValue(vendorAccount),
        },
        vendorRole: {
          upsert: jest.fn().mockResolvedValue({ id: 'role-1' }),
          findUnique: jest.fn(),
          findFirst: jest.fn(),
          findMany: jest.fn().mockResolvedValue([]),
          create: jest.fn(),
          update: jest.fn(),
          delete: jest.fn(),
        },
        vendorEmployee: {
          findFirst: jest.fn().mockResolvedValue({
            id: 'emp-owner',
            isOwner: true,
            status: VendorEmployeeStatus.ACTIVE,
            vendorRole: { permissions: ['*'] },
          }),
          findUnique: jest.fn(),
          findMany: jest.fn().mockResolvedValue([]),
          create: jest.fn(),
          update: jest.fn(),
          upsert: jest.fn(),
        },
        vendorEmployeeBranch: {
          deleteMany: jest.fn(),
          createMany: jest.fn(),
        },
        vendorLocation: {
          findMany: jest.fn().mockResolvedValue([]),
        },
        orgStaff: {
          findFirst: jest.fn().mockResolvedValue(null),
          upsert: jest.fn().mockResolvedValue({ id: 'staff-new' }),
          update: jest.fn(),
          updateMany: jest.fn(),
        },
        session: {
          updateMany: jest.fn(),
        },
        auditLog: {
          create: jest.fn().mockResolvedValue({ id: 'audit-1' }),
          findMany: jest.fn().mockResolvedValue([]),
        },
        ...overrides,
      };
      base.$transaction = jest.fn(async (cb: any) => cb(base));
      return base;
    }

    it('prevents privilege escalation when non-owner creates a role with permissions they lack or owner-only permissions', async () => {
      const prisma = makePrisma();
      prisma.vendorEmployee.findFirst.mockResolvedValue({
        id: 'emp-mgr',
        isOwner: false,
        status: VendorEmployeeStatus.ACTIVE,
        vendorRole: { permissions: ['vendor.roles.create', 'vendor.orders.view'] },
      });
      const service = new VendorEmployeesService(prisma);

      await expect(
        service.createRole(
          { id: 'u-mgr', role: UserRole.ORG_STAFF, organizationId: 'org-1' },
          { name: 'Escalated', permissions: ['vendor.invoices.submit'] },
        ),
      ).rejects.toThrow(ForbiddenException);

      await expect(
        service.createRole(
          { id: 'u-mgr', role: UserRole.ORG_STAFF, organizationId: 'org-1' },
          { name: 'Owner Hijack', permissions: ['vendor.account.security'] },
        ),
      ).rejects.toThrow(ForbiddenException);
    });

    it('prevents deleting system roles or roles assigned to employees', async () => {
      const prisma = makePrisma();
      const service = new VendorEmployeesService(prisma);

      prisma.vendorRole.findUnique.mockResolvedValueOnce({
        id: 'role-sys',
        vendorAccountId: 'va-1',
        isSystem: true,
        isProtected: false,
        _count: { employees: 0 },
      });
      await expect(service.deleteRole(ownerUser, 'role-sys')).rejects.toThrow(
        ForbiddenException,
      );

      prisma.vendorRole.findUnique.mockResolvedValueOnce({
        id: 'role-in-use',
        vendorAccountId: 'va-1',
        isSystem: false,
        isProtected: false,
        _count: { employees: 2 },
      });
      await expect(service.deleteRole(ownerUser, 'role-in-use')).rejects.toThrow(
        ConflictException,
      );
    });

    it('enforces cross-VendorAccount isolation and blocks deactivating Owner', async () => {
      const prisma = makePrisma();
      const service = new VendorEmployeesService(prisma);

      prisma.vendorEmployee.findUnique.mockResolvedValueOnce({
        id: 'emp-foreign',
        vendorAccountId: 'va-other',
      });
      await expect(service.getEmployee(ownerUser, 'emp-foreign')).rejects.toThrow(
        NotFoundException,
      );

      prisma.vendorEmployee.findUnique.mockResolvedValueOnce({
        id: 'emp-owner',
        vendorAccountId: 'va-1',
        isOwner: true,
        userId: 'user-owner',
      });
      await expect(
        service.deactivateEmployee(
          { ...ownerUser, id: 'other-admin' },
          'emp-owner',
          'Attempted takeover',
        ),
      ).rejects.toThrow(ForbiddenException);
    });

    it('revokes sessions immediately on employee deactivation and validates invite expiry/email', async () => {
      const prisma = makePrisma();
      const service = new VendorEmployeesService(prisma);

      prisma.vendorEmployee.findUnique.mockResolvedValueOnce({
        id: 'emp-2',
        vendorAccountId: 'va-1',
        isOwner: false,
        userId: 'user-2',
        orgStaffId: 'staff-2',
        email: 'emp2@vendor.demo',
      });
      prisma.vendorEmployee.update.mockResolvedValueOnce({
        id: 'emp-2',
        status: VendorEmployeeStatus.DEACTIVATED,
      });

      await service.deactivateEmployee(ownerUser, 'emp-2', 'Left company');
      expect(prisma.session.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ userId: 'user-2', isRevoked: false }),
          data: expect.objectContaining({ isRevoked: true }),
        }),
      );

      // Expired invitation
      const rawToken = 'a'.repeat(32);
      const tokenHash = createHash('sha256').update(rawToken).digest('hex');
      prisma.vendorEmployee.findUnique.mockResolvedValueOnce({
        id: 'emp-inv',
        email: 'invitee@vendor.demo',
        status: VendorEmployeeStatus.INVITED,
        inviteTokenHash: tokenHash,
        inviteExpiresAt: new Date(Date.now() - 60000),
        vendorAccount: { id: 'va-1', organizationId: 'org-1' },
        vendorRole: { id: 'r1', permissions: ['vendor.overview.view'] },
      });

      await expect(
        service.acceptInvitation(
          { id: 'u-inv', email: 'invitee@vendor.demo', role: UserRole.STUDENT },
          rawToken,
        ),
      ).rejects.toThrow(BadRequestException);
    });
  });

  describe('Activity Logs Actor Name Resolution', () => {
    it('resolves actor names for multiple users, omits raw actorId, and falls back to Unknown User for deleted/missing/null actors', async () => {
      const prisma: any = {
        vendorAccount: {
          findUnique: jest.fn().mockResolvedValue({ id: 'va-1', organizationId: 'org-1' }),
        },
        vendorEmployee: {
          findMany: jest.fn().mockResolvedValue([
            { id: 'emp-1', userId: 'u-1' },
            { id: 'emp-2', userId: 'u-2' },
          ]),
        },
        vendorRole: {
          findMany: jest.fn().mockResolvedValue([{ id: 'role-1' }]),
        },
        auditLog: {
          findMany: jest.fn().mockResolvedValue([
            { id: 'l-1', action: 'vendor.employee.invite', resourceType: 'VendorEmployee', resourceId: 'emp-1', actorId: 'u-1', createdAt: new Date() },
            { id: 'l-2', action: 'vendor.role.update', resourceType: 'VendorRole', resourceId: 'role-1', actorId: 'u-2', createdAt: new Date() },
            { id: 'l-3', action: 'vendor.employee.deactivate', resourceType: 'VendorEmployee', resourceId: 'emp-1', actorId: 'u-deleted', createdAt: new Date() },
            { id: 'l-4', action: 'vendor.employee.activate', resourceType: 'VendorEmployee', resourceId: 'emp-1', actorId: 'u-missing', createdAt: new Date() },
            { id: 'l-5', action: 'vendor.system.sync', resourceType: 'VendorAccount', resourceId: 'va-1', actorId: null, createdAt: new Date() },
          ]),
        },
        user: {
          findMany: jest.fn().mockResolvedValue([
            { id: 'u-1', firstName: 'Olivia', lastName: 'Owner', email: 'olivia@vendor.demo', deletedAt: null },
            { id: 'u-2', firstName: null, lastName: null, email: 'staff@vendor.demo', deletedAt: null },
            { id: 'u-deleted', firstName: 'Ghost', lastName: 'User', email: 'ghost@vendor.demo', deletedAt: new Date() },
          ]),
        },
      };

      const service = new VendorEmployeesService(prisma);
      const res = await service.listActivityLogs({
        id: 'u-1',
        role: UserRole.ORG_STAFF,
        organizationId: 'org-1',
      });

      expect(res.total).toBe(5);
      expect(res.items.map((i: any) => i.actorName)).toEqual([
        'Olivia Owner',
        'staff@vendor.demo',
        'Unknown User',
        'Unknown User',
        'Unknown User',
      ]);
      for (const item of res.items) {
        expect((item as any).actorId).toBeUndefined();
      }
      expect(prisma.user.findMany).toHaveBeenCalledWith({
        where: { id: { in: ['u-1', 'u-2', 'u-deleted', 'u-missing'] } },
        select: { id: true, firstName: true, lastName: true, email: true, deletedAt: true },
      });
    });
  });
});
