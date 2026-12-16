import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { AccountStatus, ActorType, UserRole } from '@prisma/client';
import request from 'supertest';
import { ApplicationsService } from '../applications/applications.service';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import { PropertyEmailService } from '../properties/core/property-email.service';
import { PropertyWhatsAppService } from '../properties/core/property-whatsapp.service';
import { AdminController } from './admin.controller';
import { AdminService } from './admin.service';
import { CONFIRM_PHRASE, runBootstrapOrgAdminCli } from './bootstrap-org-admin.cli';
import { AppointmentsService } from '../appointments/services/appointments.service';
import { EmployeesService } from '../retail/employees/employees.service';

describe('AdminController — Organization ADMIN Bootstrap', () => {
  let app: INestApplication;
  let currentUser: any;
  let prisma: any;
  let orgRecord: any;
  let staffRecords: any[];
  let auditLogs: any[];

  const ORG_ID = '14f9a57a-a209-4e8e-b4f6-4ed86d5f86fb';
  const TARGET_USER_ID = 'c883d2d9-5fc4-4482-abfe-23c8b57c46d4';
  const MEMBERSHIP_ID = 'c921ebfb-7a57-496c-ac7b-3a68c176ff98';
  const BRANCH_ID = '2772e0a5-12d5-4703-85ff-512e4133a02e';
  const SUPER_ADMIN_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

  beforeEach(async () => {
    currentUser = {
      id: SUPER_ADMIN_ID,
      email: 'superadmin@jesmond.com.au',
      role: UserRole.SUPER_ADMIN,
    };

    orgRecord = {
      id: ORG_ID,
      name: 'Jesmond Demo Retail Store',
      status: 'VERIFIED',
      deletedAt: null,
    };

    staffRecords = [
      {
        id: MEMBERSHIP_ID,
        organizationId: ORG_ID,
        userId: TARGET_USER_ID,
        role: UserRole.ORG_STAFF,
        permissions: ['RETAIL_DASHBOARD_VIEW', 'buyer.orders.create'],
        retailBranchId: BRANCH_ID,
        deletedAt: null,
        updatedAt: new Date(),
        user: {
          id: TARGET_USER_ID,
          email: 'shikharshaurya.01@gmail.com',
          accountStatus: AccountStatus.ACTIVE,
        },
      },
    ];
    auditLogs = [];

    prisma = {
      $transaction: jest.fn((fn: any) => fn(prisma)),
      $queryRaw: jest.fn().mockResolvedValue([]),
      organization: {
        findUnique: jest.fn(({ where }: any) =>
          Promise.resolve(orgRecord && orgRecord.id === where.id ? orgRecord : null),
        ),
      },
      orgStaff: {
        count: jest.fn(({ where }: any) =>
          Promise.resolve(
            staffRecords.filter(
              (s) =>
                s.organizationId === where.organizationId &&
                s.role === where.role &&
                s.deletedAt === null,
            ).length,
          ),
        ),
        findFirst: jest.fn(({ where }: any) =>
          Promise.resolve(
            staffRecords.find(
              (s) =>
                s.id === where.id &&
                s.organizationId === where.organizationId &&
                s.userId === where.userId &&
                s.deletedAt === null,
            ) ?? null,
          ),
        ),
        update: jest.fn(({ where, data }: any) => {
          const rec = staffRecords.find((s) => s.id === where.id);
          if (rec) {
            rec.role = data.role;
            rec.updatedAt = new Date();
          }
          return Promise.resolve({
            id: rec.id,
            userId: rec.userId,
            organizationId: rec.organizationId,
            role: rec.role,
            permissions: rec.permissions,
            retailBranchId: rec.retailBranchId,
            updatedAt: rec.updatedAt,
          });
        }),
      },
      auditLog: {
        create: jest.fn(({ data }: any) => {
          const entry = { id: `audit-${auditLogs.length + 1}`, ...data };
          auditLogs.push(entry);
          return Promise.resolve(entry);
        }),
      },
    };

    const moduleRef = await Test.createTestingModule({
      controllers: [AdminController],
      providers: [
        Reflector,
        RolesGuard,
        AdminService,
        { provide: PrismaService, useValue: prisma },
        { provide: ApplicationsService, useValue: {} },
        { provide: NotificationsService, useValue: {} },
        { provide: PropertyWhatsAppService, useValue: {} },
        { provide: PropertyEmailService, useValue: {} },
      ],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue({
        canActivate: (ctx: any) => {
          ctx.switchToHttp().getRequest().user = currentUser;
          return true;
        },
      })
      .compile();

    app = moduleRef.createNestApplication();
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
      }),
    );
    await app.init();
  });

  afterEach(async () => {
    await app.close();
  });

  const validBody = {
    userId: TARGET_USER_ID,
    membershipId: MEMBERSHIP_ID,
    reason: 'One-time bootstrap for organization with no active ADMIN',
  };

  it('rejects non-SUPER_ADMIN callers (ORG_STAFF, platform ADMIN, STUDENT) with 403', async () => {
    for (const role of [UserRole.ORG_STAFF, UserRole.ADMIN, UserRole.STUDENT]) {
      currentUser = { id: 'other-user', role };
      await request(app.getHttpServer())
        .post(`/admin/organizations/${ORG_ID}/bootstrap-admin`)
        .send(validBody)
        .expect(403);
    }
    expect(staffRecords[0].role).toBe(UserRole.ORG_STAFF);
    expect(auditLogs).toHaveLength(0);
  });

  it('rejects self-promotion even when operator is SUPER_ADMIN', async () => {
    currentUser = { id: TARGET_USER_ID, role: UserRole.SUPER_ADMIN };
    await request(app.getHttpServer())
      .post(`/admin/organizations/${ORG_ID}/bootstrap-admin`)
      .send(validBody)
      .expect(403);
    expect(staffRecords[0].role).toBe(UserRole.ORG_STAFF);
    expect(auditLogs).toHaveLength(0);
  });

  it('rejects when an active ADMIN already exists in the organization (409) and prevents replay', async () => {
    staffRecords.push({
      id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
      organizationId: ORG_ID,
      userId: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
      role: UserRole.ADMIN,
      permissions: [],
      retailBranchId: null,
      deletedAt: null,
    });

    await request(app.getHttpServer())
      .post(`/admin/organizations/${ORG_ID}/bootstrap-admin`)
      .send(validBody)
      .expect(409);
    expect(staffRecords[0].role).toBe(UserRole.ORG_STAFF);
    expect(auditLogs).toHaveLength(0);
  });

  it('rejects mismatched organization, mismatched user, deleted membership, or invalid UUID', async () => {
    await request(app.getHttpServer())
      .post('/admin/organizations/not-a-uuid/bootstrap-admin')
      .send(validBody)
      .expect(400);

    await request(app.getHttpServer())
      .post('/admin/organizations/dddddddd-dddd-4ddd-8ddd-dddddddddddd/bootstrap-admin')
      .send(validBody)
      .expect(404);

    await request(app.getHttpServer())
      .post(`/admin/organizations/${ORG_ID}/bootstrap-admin`)
      .send({
        ...validBody,
        userId: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',
      })
      .expect(404);

    staffRecords[0].deletedAt = new Date();
    await request(app.getHttpServer())
      .post(`/admin/organizations/${ORG_ID}/bootstrap-admin`)
      .send(validBody)
      .expect(404);
    expect(auditLogs).toHaveLength(0);
  });

  it('locks Organization and OrgStaff, promotes only the target membership, preserves identity/branch/permissions, writes AuditLog, and blocks repeated calls', async () => {
    const res = await request(app.getHttpServer())
      .post(`/admin/organizations/${ORG_ID}/bootstrap-admin`)
      .send(validBody)
      .expect(201);

    expect(prisma.$queryRaw).toHaveBeenCalledTimes(2);
    expect(res.body.membership).toMatchObject({
      id: MEMBERSHIP_ID,
      userId: TARGET_USER_ID,
      organizationId: ORG_ID,
      role: UserRole.ADMIN,
      retailBranchId: BRANCH_ID,
      permissions: ['RETAIL_DASHBOARD_VIEW', 'buyer.orders.create'],
    });
    expect(auditLogs).toHaveLength(1);
    expect(auditLogs[0]).toMatchObject({
      actorId: SUPER_ADMIN_ID,
      actorType: ActorType.USER,
      action: 'admin.organization.admin_bootstrapped',
      resourceType: 'OrgStaff',
      resourceId: MEMBERSHIP_ID,
      changes: expect.objectContaining({
        organizationId: ORG_ID,
        targetUserId: TARGET_USER_ID,
        membershipId: MEMBERSHIP_ID,
        previousRole: UserRole.ORG_STAFF,
        newRole: UserRole.ADMIN,
        reason: validBody.reason,
      }),
    });

    // Repeated execution fails safely with 409 Conflict
    await request(app.getHttpServer())
      .post(`/admin/organizations/${ORG_ID}/bootstrap-admin`)
      .send(validBody)
      .expect(409);
    expect(auditLogs).toHaveLength(1);
  });
});

describe('Organization ADMIN Bootstrap — Concurrency Lock Parity with EmployeesService', () => {
  const ORG_ID = '14f9a57a-a209-4e8e-b4f6-4ed86d5f86fb';
  const REQUESTER_USER_ID = '11111111-1111-4111-8111-111111111111';
  const TARGET_USER_ID = '22222222-2222-4222-8222-222222222222';
  const EMPLOYEE_ID = '33333333-3333-4333-8333-333333333333';

  it('acquires Organization FOR UPDATE before creating or promoting an ADMIN in EmployeesService', async () => {
    const queryLog: string[] = [];
    const ADMIN_REQUESTER_USER_ID = '99999999-9999-4999-8999-999999999999';
    const orgStaffRecords: any[] = [
      {
        id: 'req-staff-1',
        userId: REQUESTER_USER_ID,
        organizationId: ORG_ID,
        role: UserRole.ORG_STAFF,
        permissions: ['*'],
        retailBranchId: null,
        deletedAt: null,
      },
      {
        id: 'req-admin-1',
        userId: ADMIN_REQUESTER_USER_ID,
        organizationId: ORG_ID,
        role: UserRole.ADMIN,
        permissions: ['*'],
        retailBranchId: null,
        deletedAt: null,
      },
      {
        id: EMPLOYEE_ID,
        userId: TARGET_USER_ID,
        organizationId: ORG_ID,
        role: UserRole.ORG_STAFF,
        permissions: [],
        retailBranchId: null,
        deletedAt: null,
        user: {
          id: TARGET_USER_ID,
          email: 'staff@jesmond.demo',
          firstName: 'Staff',
          lastName: 'Member',
          accountStatus: AccountStatus.ACTIVE,
        },
        branches: [],
      },
    ];

    const mockPrisma: any = {
      orgStaff: {
        findUnique: jest.fn(async ({ where }: any) => {
          return (
            orgStaffRecords.find(
              (s) => s.id === where.id && s.deletedAt === null,
            ) ?? null
          );
        }),
        findFirst: jest.fn(async ({ where }: any) => {
          return (
            orgStaffRecords.find(
              (s) =>
                s.id === where.id &&
                s.organizationId === where.organizationId &&
                s.deletedAt === null,
            ) ?? null
          );
        }),
      },
      user: {
        findUnique: jest.fn(async () => null),
      },
      $transaction: jest.fn(async (cb: any) => {
        const tx = {
          $queryRaw: jest.fn(async (strings: TemplateStringsArray) => {
            const sql = strings.join('?');
            queryLog.push(sql);
            return [{ id: ORG_ID }];
          }),
          user: {
            create: jest.fn(async ({ data }: any) => ({
              id: '44444444-4444-4444-8444-444444444444',
              ...data,
            })),
          },
          orgStaff: {
            findUnique: jest.fn(async ({ where }: any) => {
              return (
                orgStaffRecords.find(
                  (s) =>
                    s.userId === where.userId_organizationId.userId &&
                    s.organizationId === where.userId_organizationId.organizationId,
                ) ?? null
              );
            }),
            create: jest.fn(async ({ data }: any) => {
              queryLog.push(`orgStaff.create:${data.role}`);
              const created = { id: 'new-admin-staff', ...data, deletedAt: null };
              orgStaffRecords.push(created);
              return created;
            }),
            update: jest.fn(async ({ where, data }: any) => {
              queryLog.push(`orgStaff.update:${data.role}`);
              const target = orgStaffRecords.find((s) => s.id === where.id);
              Object.assign(target, data);
              return target;
            }),
          },
        };
        return cb(tx);
      }),
    };

    const employeesService = new EmployeesService(
      mockPrisma,
      { forgotPassword: jest.fn() } as any,
    );

    // 1. Creating an ORG_STAFF does NOT require Organization FOR UPDATE
    await employeesService.createEmployee(ORG_ID, REQUESTER_USER_ID, {
      email: 'regular@jesmond.demo',
      firstName: 'Regular',
      role: 'ORG_STAFF',
    });
    expect(queryLog).toEqual(['orgStaff.create:ORG_STAFF']);

    // 1b. Ordinary ORG_STAFF with wildcard ['*'] CANNOT create ADMIN or promote to ADMIN
    await expect(
      employeesService.createEmployee(ORG_ID, REQUESTER_USER_ID, {
        email: 'blocked-admin@jesmond.demo',
        firstName: 'Blocked',
        role: 'ADMIN',
      }),
    ).rejects.toThrow('Only ADMIN can create ADMIN employees');

    await expect(
      employeesService.updateEmployee(
        ORG_ID,
        REQUESTER_USER_ID,
        EMPLOYEE_ID,
        { role: UserRole.ADMIN },
      ),
    ).rejects.toThrow('Only ADMIN can modify employee roles');

    // 2. Active ADMIN creating an ADMIN acquires Organization FOR UPDATE BEFORE orgStaff.create
    queryLog.length = 0;
    await employeesService.createEmployee(ORG_ID, ADMIN_REQUESTER_USER_ID, {
      email: 'new-admin@jesmond.demo',
      firstName: 'NewAdmin',
      role: 'ADMIN',
    });
    expect(queryLog[0]).toContain('SELECT id FROM "Organization" WHERE id =');
    expect(queryLog[0]).toContain('FOR UPDATE');
    expect(queryLog[1]).toBe('orgStaff.create:ADMIN');

    // 3. Active ADMIN promoting ORG_STAFF -> ADMIN acquires Organization FOR UPDATE BEFORE orgStaff.update
    queryLog.length = 0;
    await employeesService.updateEmployee(
      ORG_ID,
      ADMIN_REQUESTER_USER_ID,
      EMPLOYEE_ID,
      { role: UserRole.ADMIN },
    );
    expect(queryLog[0]).toContain('SELECT id FROM "Organization" WHERE id =');
    expect(queryLog[0]).toContain('FOR UPDATE');
    expect(queryLog[1]).toBe('orgStaff.update:ADMIN');
  });

  it('serializes concurrent bootstrap, ADMIN creation/promotion, and appointments ADMIN reactivation on the shared Organization lock', async () => {
    const createHarness = (initialStaff: any[]) => {
      let committedStaff = initialStaff.map((s) => ({ ...s }));
      const committedAuditLogs: any[] = [];
      let lockQueue: Promise<void> = Promise.resolve();
      const timeline: string[] = [];
      let resolveFirstLock!: () => void;
      const firstLockPromise = new Promise<void>((resolve) => {
        resolveFirstLock = resolve;
      });

      const acquireOrgLock = async (label: string) => {
        let release!: () => void;
        const prev = lockQueue;
        lockQueue = new Promise<void>((resolve) => {
          release = resolve;
        });
        await prev;
        timeline.push(`lock:${label}`);
        resolveFirstLock();
        return release;
      };

      const prismaMock: any = {
        user: {
          findUnique: jest.fn(async () => null),
        },
        orgStaff: {
          findUnique: jest.fn(async ({ where }: any) => {
            const match = committedStaff.find(
              (s) => s.id === where.id && s.deletedAt === null,
            );
            return match ? { ...match } : null;
          }),
        },
        $transaction: jest.fn(async (cb: any) => {
          const txStaff = committedStaff.map((s) => ({ ...s }));
          const txAuditLogs: any[] = [];
          let releaseLock: (() => void) | null = null;
          let txLabel = 'tx';

          const tx: any = {
            $queryRaw: jest.fn(async (strings: TemplateStringsArray) => {
              const sql = strings.join('?');
              if (sql.includes('FROM "Organization"') && sql.includes('FOR UPDATE')) {
                if (!releaseLock) {
                  txLabel = sql.includes('FOR UPDATE') ? `op-${Date.now()}-${Math.random()}` : 'op';
                  releaseLock = await acquireOrgLock('Organization:FOR_UPDATE');
                }
                // Refresh snapshot to committed state after acquiring row lock (READ COMMITTED semantics)
                txStaff.length = 0;
                committedStaff.forEach((s) => txStaff.push({ ...s }));
              }
              return [{ id: ORG_ID }];
            }),
            organization: {
              findUnique: jest.fn(async ({ where }: any) =>
                where.id === ORG_ID ? { id: ORG_ID, name: 'Test Org', status: 'VERIFIED', deletedAt: null } : null,
              ),
            },
            user: {
              findUnique: jest.fn(async ({ where }: any) => {
                if (where.email === 'deleted-admin@jesmond.demo') {
                  return { id: '55555555-5555-4555-8555-555555555555', email: 'deleted-admin@jesmond.demo' };
                }
                return null;
              }),
              create: jest.fn(async ({ data }: any) => ({
                id: '66666666-6666-4666-8666-666666666666',
                ...data,
              })),
            },
            orgStaff: {
              count: jest.fn(async ({ where }: any) =>
                txStaff.filter(
                  (s) =>
                    s.organizationId === where.organizationId &&
                    s.role === where.role &&
                    s.deletedAt === where.deletedAt,
                ).length,
              ),
              findFirst: jest.fn(async ({ where }: any) => {
                const found = txStaff.find(
                  (s) =>
                    s.id === where.id &&
                    s.organizationId === where.organizationId &&
                    s.userId === where.userId &&
                    s.deletedAt === null,
                );
                return found ? { ...found, user: { id: found.userId, email: 'u@jesmond.demo', accountStatus: AccountStatus.ACTIVE } } : null;
              }),
              findUnique: jest.fn(async ({ where }: any) => {
                if (where.id) {
                  const found = txStaff.find((s) => s.id === where.id);
                  return found ? { ...found, user: { id: found.userId, email: 'u@jesmond.demo' }, services: [], workingHours: [] } : null;
                }
                const found = txStaff.find(
                  (s) =>
                    s.userId === where.userId_organizationId.userId &&
                    s.organizationId === where.userId_organizationId.organizationId,
                );
                return found ? { ...found } : null;
              }),
              create: jest.fn(async ({ data }: any) => {
                timeline.push(`write:create:${data.role}`);
                const created = { id: `staff-${txStaff.length + 1}`, ...data, deletedAt: null };
                txStaff.push(created);
                return { ...created };
              }),
              update: jest.fn(async ({ where, data }: any) => {
                const target = txStaff.find((s) => s.id === where.id);
                Object.assign(target, data);
                timeline.push(`write:update:${target.role}:deletedAt=${String(target.deletedAt)}`);
                return { ...target };
              }),
            },
            auditLog: {
              create: jest.fn(async ({ data }: any) => {
                const row = { id: `audit-${committedAuditLogs.length + 1}`, ...data };
                txAuditLogs.push(row);
                return row;
              }),
            },
          };

          try {
            const result = await cb(tx);
            // Commit tx writes while still holding lock, then release
            committedStaff = txStaff.map((s) => ({ ...s }));
            committedAuditLogs.push(...txAuditLogs);
            timeline.push(`commit:${txLabel}`);
            return result;
          } finally {
            if (releaseLock) {
              releaseLock();
            }
          }
        }),
      };

      const adminService = new AdminService(
        prismaMock,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
      );
      const employeesService = new EmployeesService(
        prismaMock,
        { forgotPassword: jest.fn() } as any,
      );
      const appointmentsService = new AppointmentsService(
        prismaMock,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
      );

      return {
        adminService,
        employeesService,
        appointmentsService,
        getActiveAdmins: () =>
          committedStaff.filter(
            (s) => s.organizationId === ORG_ID && s.role === UserRole.ADMIN && s.deletedAt === null,
          ),
        getAllActiveStaff: () =>
          committedStaff.filter(
            (s) => s.organizationId === ORG_ID && s.deletedAt === null,
          ),
        firstLockPromise,
        timeline,
      };
    };

    const SUPER_ADMIN_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    const baseStaff = [
      {
        id: EMPLOYEE_ID,
        userId: TARGET_USER_ID,
        organizationId: ORG_ID,
        role: UserRole.ORG_STAFF,
        permissions: ['*'],
        retailBranchId: null,
        deletedAt: null,
      },
      {
        id: '77777777-7777-4777-8777-777777777777',
        userId: '88888888-8888-4888-8888-888888888888',
        organizationId: ORG_ID,
        role: UserRole.ORG_STAFF,
        permissions: [],
        retailBranchId: null,
        deletedAt: null,
      },
    ];

    // Scenario A: Two concurrent bootstrapOrganizationAdmin calls -> only 1 active ADMIN
    const hA = createHarness(baseStaff);
    const resA = await Promise.allSettled([
      hA.adminService.bootstrapOrganizationAdmin(
        ORG_ID,
        { userId: '88888888-8888-4888-8888-888888888888', membershipId: '77777777-7777-4777-8777-777777777777', reason: 'Concurrent bootstrap A' },
        { userId: SUPER_ADMIN_ID, role: UserRole.SUPER_ADMIN },
      ),
      hA.adminService.bootstrapOrganizationAdmin(
        ORG_ID,
        { userId: TARGET_USER_ID, membershipId: EMPLOYEE_ID, reason: 'Concurrent bootstrap B' },
        { userId: SUPER_ADMIN_ID, role: UserRole.SUPER_ADMIN },
      ),
    ]);
    expect(resA.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(resA.filter((r) => r.status === 'rejected')).toHaveLength(1);
    expect(hA.getActiveAdmins()).toHaveLength(1);
    expect(hA.getAllActiveStaff()).toHaveLength(2);
    expect(hA.getAllActiveStaff().map((s) => s.role).sort()).toEqual([
      UserRole.ADMIN,
      UserRole.ORG_STAFF,
    ]);

    // Scenario B1: Active ADMIN's createEmployee(ADMIN) acquires lock first vs concurrent bootstrap -> bootstrap rejects, 1 active ADMIN
    const hB1 = createHarness([
      {
        id: 'existing-admin-b1',
        userId: REQUESTER_USER_ID,
        organizationId: ORG_ID,
        role: UserRole.ADMIN,
        permissions: ['*'],
        retailBranchId: null,
        deletedAt: null,
      },
      baseStaff[1],
    ]);
    const createPromiseB1 = hB1.employeesService.createEmployee(ORG_ID, REQUESTER_USER_ID, {
      email: 'concurrent-admin@jesmond.demo',
      firstName: 'Concurrent',
      role: 'ADMIN',
    });
    await hB1.firstLockPromise;
    const bootstrapPromiseB1 = hB1.adminService.bootstrapOrganizationAdmin(
      ORG_ID,
      { userId: '88888888-8888-4888-8888-888888888888', membershipId: '77777777-7777-4777-8777-777777777777', reason: 'Concurrent bootstrap vs create' },
      { userId: SUPER_ADMIN_ID, role: UserRole.SUPER_ADMIN },
    );
    const resB1 = await Promise.allSettled([createPromiseB1, bootstrapPromiseB1]);
    expect(resB1[0].status).toBe('fulfilled');
    expect(resB1[1].status).toBe('rejected');
    expect(hB1.getActiveAdmins()).toHaveLength(2);
    expect(hB1.getAllActiveStaff()).toHaveLength(3);
    expect(hB1.getAllActiveStaff().filter((s) => s.role === UserRole.ORG_STAFF)).toHaveLength(1);

    // Scenario B2: Bootstrap followed by normal authorized ADMIN creation -> BOTH succeed, 2 active ADMINs allowed
    const hB2 = createHarness(baseStaff);
    const bootstrapPromiseB2 = hB2.adminService.bootstrapOrganizationAdmin(
      ORG_ID,
      { userId: TARGET_USER_ID, membershipId: EMPLOYEE_ID, reason: 'Initial bootstrap before multi-admin creation' },
      { userId: SUPER_ADMIN_ID, role: UserRole.SUPER_ADMIN },
    );
    await hB2.firstLockPromise;
    const createPromiseB2 = hB2.employeesService.createEmployee(ORG_ID, TARGET_USER_ID, {
      email: 'second-admin@jesmond.demo',
      firstName: 'SecondAdmin',
      role: 'ADMIN',
    });
    const resB2 = await Promise.allSettled([bootstrapPromiseB2, createPromiseB2]);
    expect(resB2[0].status).toBe('fulfilled');
    expect(resB2[1].status).toBe('fulfilled');
    expect(hB2.getActiveAdmins()).toHaveLength(2);
    expect(hB2.getAllActiveStaff()).toHaveLength(3);
    expect(hB2.getAllActiveStaff().map((s) => s.role).sort()).toEqual([
      UserRole.ADMIN,
      UserRole.ADMIN,
      UserRole.ORG_STAFF,
    ]);

    // Scenario C: Active ADMIN's updateEmployee(ADMIN) acquires lock first vs concurrent bootstrap -> bootstrap rejects
    const hC = createHarness([
      {
        id: 'existing-admin-c',
        userId: REQUESTER_USER_ID,
        organizationId: ORG_ID,
        role: UserRole.ADMIN,
        permissions: ['*'],
        retailBranchId: null,
        deletedAt: null,
      },
      ...baseStaff,
    ]);
    const updatePromiseC = hC.employeesService.updateEmployee(
      ORG_ID,
      REQUESTER_USER_ID,
      '77777777-7777-4777-8777-777777777777',
      { role: UserRole.ADMIN },
    );
    await hC.firstLockPromise;
    const bootstrapPromiseC = hC.adminService.bootstrapOrganizationAdmin(
      ORG_ID,
      { userId: TARGET_USER_ID, membershipId: EMPLOYEE_ID, reason: 'Concurrent bootstrap vs update' },
      { userId: SUPER_ADMIN_ID, role: UserRole.SUPER_ADMIN },
    );
    const resC = await Promise.allSettled([updatePromiseC, bootstrapPromiseC]);
    expect(resC[0].status).toBe('fulfilled');
    expect(resC[1].status).toBe('rejected');
    expect(hC.getActiveAdmins()).toHaveLength(2);

    // Scenario D: AppointmentsService reactivating soft-deleted ADMIN in same tx vs concurrent bootstrap -> only 1 active ADMIN
    const hD = createHarness([
      ...baseStaff,
      {
        id: '99999999-9999-4999-8999-999999999999',
        userId: '55555555-5555-4555-8555-555555555555',
        organizationId: ORG_ID,
        role: UserRole.ADMIN,
        permissions: ['*'],
        retailBranchId: null,
        deletedAt: new Date('2026-01-01T00:00:00Z'),
      },
    ]);
    const reactivatePromiseD = hD.appointmentsService.addBusinessStaff(ORG_ID, {
      email: 'deleted-admin@jesmond.demo',
      firstName: 'Restored',
    });
    await hD.firstLockPromise;
    const bootstrapPromiseD = hD.adminService.bootstrapOrganizationAdmin(
      ORG_ID,
      { userId: '88888888-8888-4888-8888-888888888888', membershipId: '77777777-7777-4777-8777-777777777777', reason: 'Concurrent bootstrap vs reactivation' },
      { userId: SUPER_ADMIN_ID, role: UserRole.SUPER_ADMIN },
    );
    const resD = await Promise.allSettled([reactivatePromiseD, bootstrapPromiseD]);
    expect(resD[0].status).toBe('fulfilled');
    expect(resD[1].status).toBe('rejected');
    expect(hD.getActiveAdmins()).toHaveLength(1);
    expect(hD.timeline[0]).toBe('lock:Organization:FOR_UPDATE');
    expect(hD.timeline[1]).toBe('write:update:ADMIN:deletedAt=null');
    expect(hD.timeline[2]).toMatch(/^commit:/);
  });
});

describe('Organization ADMIN Bootstrap — Server-Side CLI & Transaction Rollback', () => {
  const ORG_ID = '14f9a57a-a209-4e8e-b4f6-4ed86d5f86fb';
  const TARGET_USER_ID = 'c883d2d9-5fc4-4482-abfe-23c8b57c46d4';
  const MEMBERSHIP_ID = 'c921ebfb-7a57-496c-ac7b-3a68c176ff98';
  const BRANCH_ID = '2772e0a5-12d5-4703-85ff-512e4133a02e';

  const makeCliHarness = (opts?: { failAuditLog?: boolean }) => {
    let staffRecords = [
      {
        id: MEMBERSHIP_ID,
        organizationId: ORG_ID,
        userId: TARGET_USER_ID,
        role: UserRole.ORG_STAFF,
        permissions: ['RETAIL_DASHBOARD_VIEW', 'buyer.orders.create'],
        retailBranchId: BRANCH_ID,
        deletedAt: null as Date | null,
        updatedAt: new Date(),
        user: {
          id: TARGET_USER_ID,
          email: 'shikharshaurya.01@gmail.com',
          accountStatus: AccountStatus.ACTIVE,
        },
      },
    ];
    let auditLogs: any[] = [];

    const makeClient = (staffArr: any[], auditArr: any[]) => ({
      $queryRaw: jest.fn(async () => [{ id: ORG_ID }]),
      organization: {
        findUnique: jest.fn(async ({ where }: any) =>
          where.id === ORG_ID
            ? { id: ORG_ID, name: 'Jesmond Demo Retail Store', status: 'VERIFIED', deletedAt: null }
            : null,
        ),
      },
      orgStaff: {
        count: jest.fn(async ({ where }: any) =>
          staffArr.filter(
            (s) =>
              s.organizationId === where.organizationId &&
              s.role === where.role &&
              s.deletedAt === where.deletedAt,
          ).length,
        ),
        findFirst: jest.fn(async ({ where }: any) =>
          staffArr.find(
            (s) =>
              s.id === where.id &&
              s.organizationId === where.organizationId &&
              s.userId === where.userId &&
              s.deletedAt === null,
          ) ?? null,
        ),
        update: jest.fn(async ({ where, data }: any) => {
          const idx = staffArr.findIndex((s) => s.id === where.id);
          staffArr[idx] = { ...staffArr[idx], ...data, updatedAt: new Date() };
          return staffArr[idx];
        }),
      },
      auditLog: {
        create: jest.fn(async ({ data }: any) => {
          if (opts?.failAuditLog) {
            throw new Error('Simulated AuditLog write failure');
          }
          const row = { id: `audit-cli-${auditArr.length + 1}`, ...data };
          auditArr.push(row);
          return row;
        }),
      },
    });

    const prismaMock: any = {
      $queryRaw: jest.fn(async () => [{ id: ORG_ID }]),
      organization: {
        findUnique: jest.fn(async (args: any) => makeClient(staffRecords, auditLogs).organization.findUnique(args)),
      },
      orgStaff: {
        count: jest.fn(async (args: any) => makeClient(staffRecords, auditLogs).orgStaff.count(args)),
        findFirst: jest.fn(async (args: any) => makeClient(staffRecords, auditLogs).orgStaff.findFirst(args)),
        update: jest.fn(async (args: any) => makeClient(staffRecords, auditLogs).orgStaff.update(args)),
      },
      auditLog: {
        create: jest.fn(async (args: any) => makeClient(staffRecords, auditLogs).auditLog.create(args)),
      },
      $transaction: jest.fn(async (cb: any) => {
        const txStaff = staffRecords.map((s) => ({ ...s }));
        const txAudits = [...auditLogs];
        const res = await cb(makeClient(txStaff, txAudits));
        // Commit only if callback succeeds
        staffRecords = txStaff;
        auditLogs = txAudits;
        return res;
      }),
    };

    const adminService = new AdminService(
      prismaMock,
      undefined as any,
      undefined as any,
      undefined as any,
      undefined as any,
    );

    return {
      adminService,
      getStaff: () => staffRecords,
      getAuditLogs: () => auditLogs,
    };
  };

  it('defaults to --dry-run, rejects wrong confirmation phrase, executes atomically with AuditLog, and blocks repeat execution', async () => {
    const h = makeCliHarness();
    const logs: string[] = [];
    const errs: string[] = [];

    // 1. Default dry-run makes zero mutations
    const dryCode = await runBootstrapOrgAdminCli([], {
      adminService: h.adminService,
      log: (l) => logs.push(l),
      error: (e) => errs.push(e),
      env: {},
    });
    expect(dryCode).toBe(0);
    expect(h.getStaff()[0].role).toBe(UserRole.ORG_STAFF);
    expect(h.getAuditLogs()).toHaveLength(0);

    // 2. --execute without valid confirmation phrase aborts
    const badConfirmCode = await runBootstrapOrgAdminCli(['--execute', '--confirm=WRONG'], {
      adminService: h.adminService,
      log: (l) => logs.push(l),
      error: (e) => errs.push(e),
      env: {},
    });
    expect(badConfirmCode).toBe(1);
    expect(h.getStaff()[0].role).toBe(UserRole.ORG_STAFF);
    expect(h.getAuditLogs()).toHaveLength(0);

    // 3. --execute with exact confirmation phrase promotes target & writes SYSTEM AuditLog
    const execCode = await runBootstrapOrgAdminCli(
      ['--execute', `--confirm=${CONFIRM_PHRASE}`],
      {
        adminService: h.adminService,
        log: (l) => logs.push(l),
        error: (e) => errs.push(e),
        env: {},
      },
    );
    expect(execCode).toBe(0);
    expect(h.getStaff()[0]).toMatchObject({
      id: MEMBERSHIP_ID,
      userId: TARGET_USER_ID,
      organizationId: ORG_ID,
      role: UserRole.ADMIN,
      retailBranchId: BRANCH_ID,
      permissions: ['RETAIL_DASHBOARD_VIEW', 'buyer.orders.create'],
    });
    expect(h.getAuditLogs()).toHaveLength(1);
    expect(h.getAuditLogs()[0]).toMatchObject({
      actorId: 'vps-cli-bootstrap',
      actorType: ActorType.SYSTEM,
      action: 'admin.organization.admin_bootstrapped',
      resourceType: 'OrgStaff',
      resourceId: MEMBERSHIP_ID,
      changes: expect.objectContaining({
        organizationId: ORG_ID,
        targetUserId: TARGET_USER_ID,
        membershipId: MEMBERSHIP_ID,
        previousRole: UserRole.ORG_STAFF,
        newRole: UserRole.ADMIN,
        source: 'SERVER_CLI',
      }),
    });

    // 4. Repeated execution is rejected cleanly
    const repeatCode = await runBootstrapOrgAdminCli(
      ['--execute', `--confirm=${CONFIRM_PHRASE}`],
      {
        adminService: h.adminService,
        log: (l) => logs.push(l),
        error: (e) => errs.push(e),
        env: {},
      },
    );
    expect(repeatCode).toBe(1);
    expect(h.getAuditLogs()).toHaveLength(1);
  });

  it('rolls back OrgStaff update if AuditLog insertion fails inside the transaction', async () => {
    const h = makeCliHarness({ failAuditLog: true });

    await expect(
      h.adminService.bootstrapOrganizationAdminFromCli(
        ORG_ID,
        {
          userId: TARGET_USER_ID,
          membershipId: MEMBERSHIP_ID,
          reason: 'Rollback verification test',
        },
        'vps-cli-bootstrap',
      ),
    ).rejects.toThrow('Simulated AuditLog write failure');

    expect(h.getStaff()[0].role).toBe(UserRole.ORG_STAFF);
    expect(h.getAuditLogs()).toHaveLength(0);
  });

  it('rejects wrong organization, inactive membership, or invalid UUID arguments in CLI', async () => {
    const h = makeCliHarness();
    const errs: string[] = [];

    const badOrgCode = await runBootstrapOrgAdminCli(
      ['--execute', `--confirm=${CONFIRM_PHRASE}`, '--organization-id=dddddddd-dddd-4ddd-8ddd-dddddddddddd'],
      { adminService: h.adminService, log: () => {}, error: (e) => errs.push(e), env: {} },
    );
    expect(badOrgCode).toBe(1);

    h.getStaff()[0].deletedAt = new Date();
    const inactiveCode = await runBootstrapOrgAdminCli(
      ['--execute', `--confirm=${CONFIRM_PHRASE}`],
      { adminService: h.adminService, log: () => {}, error: (e) => errs.push(e), env: {} },
    );
    expect(inactiveCode).toBe(1);

    const badUuidCode = await runBootstrapOrgAdminCli(
      ['--organization-id=not-a-uuid'],
      { adminService: h.adminService, log: () => {}, error: (e) => errs.push(e), env: {} },
    );
    expect(badUuidCode).toBe(2);
    expect(h.getAuditLogs()).toHaveLength(0);
  });
});
