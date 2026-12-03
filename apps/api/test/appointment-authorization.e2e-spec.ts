import { INestApplication, ValidationPipe } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';
import { Test } from '@nestjs/testing';
import { AppointmentStatus, BusinessCategory, UserRole } from '@prisma/client';
import request from 'supertest';
import { AppointmentsController } from '../src/modules/appointments/controllers/appointments.controller';
import { BusinessAppointmentsController } from '../src/modules/appointments/controllers/business-appointments.controller';
import { AppointmentsService } from '../src/modules/appointments/services/appointments.service';
import { AvailabilityService } from '../src/modules/appointments/services/availability.service';
import { AppointmentEmailService } from '../src/modules/appointments/services/appointment-email.service';
import { AppointmentWhatsAppService } from '../src/modules/appointments/services/appointment-whatsapp.service';
import { JwtStrategy } from '../src/modules/auth/strategies/jwt.strategy';
import { NotificationsService } from '../src/modules/notifications/notifications.service';
import { PrismaService } from '../src/modules/prisma/prisma.service';

describe('Appointment HTTP authorization', () => {
  const organizationA = { id: 'org-a', businessCategory: BusinessCategory.SERVICES };
  const organizationB = { id: 'org-b', businessCategory: BusinessCategory.SERVICES };
  const membership = (
    organization: typeof organizationA,
    role: UserRole,
    branchIds: string[],
    permissions: string[] = [],
  ) => ({
    organizationId: organization.id,
    organization,
    role,
    retailBranchId: branchIds[0] ?? null,
    branches: branchIds.map((branchId) => ({ branchId })),
    permissions,
  });
  const users = {
    manager: { role: UserRole.ORG_STAFF, orgStaffRoles: [
      membership(organizationA, UserRole.ADMIN, ['a-1']),
      membership(organizationB, UserRole.ORG_STAFF, ['b-1']),
    ] },
    restricted: { role: UserRole.ORG_STAFF, orgStaffRoles: [
      membership(organizationA, UserRole.ORG_STAFF, ['a-1', 'a-2']),
    ] },
    unassignedStaff: { role: UserRole.ORG_STAFF, orgStaffRoles: [
      membership(organizationA, UserRole.ORG_STAFF, []),
    ] },
    adminNoBranch: { role: UserRole.ORG_STAFF, orgStaffRoles: [
      membership(organizationA, UserRole.ADMIN, []),
    ] },
    wildcardStaff: { role: UserRole.ORG_STAFF, orgStaffRoles: [
      membership(organizationA, UserRole.ORG_STAFF, [], ['*']),
    ] },
    owner: { role: UserRole.STUDENT, orgStaffRoles: [] },
    other: { role: UserRole.STUDENT, orgStaffRoles: [] },
  };
  const initial = {
    id: 'appointment',
    organizationId: organizationA.id,
    branchId: 'a-2',
    customerId: 'owner',
    staffId: null,
    serviceName: 'Consultation',
    serviceId: 'service-a',
    durationMins: 60,
    scheduleVersion: 1,
    timezone: 'Australia/Sydney',
    startTime: new Date('2035-06-09T23:00:00Z'),
    endTime: new Date('2035-06-10T00:00:00Z'),
    status: AppointmentStatus.PENDING_APPROVAL,
  };
  let appointment: typeof initial;
  type AppointmentFilter = Partial<{
    id: string;
    organizationId: string;
    branchId: string | { in: string[] };
    customerId: string;
  }>;
  function matches(where: AppointmentFilter) {
    return (!where.id || where.id === appointment.id) &&
      (!where.organizationId || where.organizationId === appointment.organizationId) &&
      (!where.customerId || where.customerId === appointment.customerId) &&
      (!where.branchId || (typeof where.branchId === 'string'
        ? where.branchId === appointment.branchId
        : where.branchId.in.includes(appointment.branchId)));
  }
  const prisma = {
    user: { findUnique: jest.fn(({ where: { id } }: { where: { id: keyof typeof users } }) =>
      users[id] ? { id, email: id + '@example.test', ...users[id] } : null) },
    organization: { findUnique: jest.fn(({ where: { id } }: { where: { id: string } }) =>
      [organizationA, organizationB].find((org) => org.id === id)),
      findUniqueOrThrow: jest.fn().mockResolvedValue({ timezone: 'Australia/Sydney' }),
    },
    featureFlag: { findUnique: jest.fn().mockResolvedValue(null) },
    retailBranch: {
      findUnique: jest.fn(({ where: { id } }: { where: { id: string } }) => {
        const branch = [
          { id: 'a-1', organizationId: organizationA.id, operatingHours: [] },
          { id: 'a-2', organizationId: organizationA.id, operatingHours: [] },
          { id: 'a-3', organizationId: organizationA.id, operatingHours: [] },
          { id: 'b-1', organizationId: organizationB.id, operatingHours: [] },
        ].find((candidate) => candidate.id === id);
        return Promise.resolve(branch ?? null);
      }),
    },
    appointment: {
      findUnique: jest.fn(({ where }: { where: AppointmentFilter }) => matches(where) ? appointment : null),
      findMany: jest.fn(({ where }: { where: AppointmentFilter }) => matches(where) ? [appointment] : []),
      update: jest.fn(({ data }: {
        data: Partial<Omit<typeof initial, 'scheduleVersion'>> & { scheduleVersion?: { increment: number } };
      }) => {
        const { scheduleVersion, ...changes } = data;
        appointment = {
          ...appointment, ...changes,
          scheduleVersion: appointment.scheduleVersion + (scheduleVersion?.increment ?? 0),
        };
        return appointment;
      }),
    },
    appointmentReminder: { updateMany: jest.fn() },
    notificationOutbox: { create: jest.fn() },
    $executeRaw: jest.fn(),
    $transaction: jest.fn((work: (client: unknown) => unknown): unknown => work(prisma)),
  };
  const dates = {
    newStartTime: '2035-06-10T23:00:00Z',
    newEndTime: '2035-06-11T00:00:00Z',
  };
  const jwt = new JwtService({ secret: process.env.JWT_SECRET || 'fallback-secret-for-dev' });
  const auth = (actor: keyof typeof users) => 'Bearer ' + jwt.sign({ sub: actor });
  const base = '/api/v1/business-appointments';

  let app: INestApplication;
  beforeAll(async () => {
    const module = await Test.createTestingModule({
      imports: [PassportModule],
      controllers: [AppointmentsController, BusinessAppointmentsController],
      providers: [
        JwtStrategy,
        AppointmentsService,
        { provide: PrismaService, useValue: prisma },
        { provide: AvailabilityService, useValue: { validateBookingSlot: jest.fn().mockResolvedValue({ isAvailable: true }) } },
        { provide: NotificationsService, useValue: {} },
        { provide: AppointmentEmailService, useValue: {} },
        { provide: AppointmentWhatsAppService, useValue: { notifyAppointmentRescheduled: jest.fn().mockResolvedValue(undefined) } },
      ],
    }).compile();
    app = module.createNestApplication();
    app.setGlobalPrefix('api/v1');
    app.useGlobalPipes(new ValidationPipe({ transform: true, whitelist: true }));
    await app.init();
  });

  beforeEach(() => {
    jest.clearAllMocks();
    appointment = { ...initial };
  });
  afterAll(async () => { await app?.close(); });

  function expectNoWrites() {
    expect(appointment).toEqual(initial);
    expect(prisma.appointment.update).not.toHaveBeenCalled();
    expect(prisma.appointmentReminder.updateMany).not.toHaveBeenCalled();
    expect(prisma.notificationOutbox.create).not.toHaveBeenCalled();
  }

  it('requires explicit tenant selection for a user with multiple memberships', async () => {
    await request(app.getHttpServer()).post(base + '/appointment/reschedule')
      .set('Authorization', auth('manager')).send(dates).expect(403);
    expectNoWrites();
  });

  it('keeps mutations in the selected tenant for a user with multiple memberships', async () => {
    await request(app.getHttpServer()).post(base + '/appointment/reschedule')
      .set('Authorization', auth('manager')).set('X-Organization-Id', organizationB.id)
      .send(dates).expect(403);
    expectNoWrites();
  });

  it('denies appointment writes outside the staff member’s branches', async () => {
    appointment.branchId = 'a-3';
    const server = request(app.getHttpServer());
    await server.post(base + '/appointment/reschedule')
      .set('Authorization', auth('restricted')).send(dates).expect(403);
    await server.put(base + '/appointment/status')
      .set('Authorization', auth('restricted')).send({ status: 'CANCELLED' }).expect(403);
    await server.post(base + '/appointment/reject')
      .set('Authorization', auth('restricted')).send({ reason: 'Unavailable' }).expect(403);
    await server.post(base + '/appointment/approve')
      .set('Authorization', auth('restricted'))
      .send({ staffId: '74ebcf28-7870-4a91-889a-2609b8a8ba9e' }).expect(403);
    expect(prisma.appointment.update).not.toHaveBeenCalled();
    expect(prisma.appointmentReminder.updateMany).not.toHaveBeenCalled();
    expect(prisma.notificationOutbox.create).not.toHaveBeenCalled();
    expect(appointment).toEqual({ ...initial, branchId: 'a-3' });
  });

  it('allows a branch-restricted user to operate in a linked secondary branch', async () => {
    await request(app.getHttpServer()).post(base + '/appointment/reschedule')
      .set('Authorization', auth('restricted')).send(dates).expect(201);
    expect(appointment.startTime.toISOString()).toBe('2035-06-10T23:00:00.000Z');
    expect(prisma.notificationOutbox.create).toHaveBeenCalledTimes(1);
  });

  it('allows an organization-wide manager to operate outside their primary branch', async () => {
    await request(app.getHttpServer()).post(base + '/appointment/reschedule')
      .set('Authorization', auth('manager')).set('X-Organization-Id', organizationA.id)
      .send(dates).expect(201);
    expect(prisma.appointment.update).toHaveBeenCalledTimes(1);
  });

  it('filters lists by branch and rejects an explicitly unauthorized branch', async () => {
    const server = request(app.getHttpServer());
    const restriction = auth('restricted');
    await server.get(base + '?branchId=a-3').set('Authorization', restriction).expect(403);
    appointment.branchId = 'a-3';
    await server.get(base).set('Authorization', restriction).expect(200, []);
    appointment.branchId = 'a-2';
    const response = await server.get(base).set('Authorization', restriction).expect(200);
    expect(response.body).toHaveLength(1);
  });

  it('enforces branch scope when reading operating hours', async () => {
    const server = request(app.getHttpServer());
    const restricted = auth('restricted');
    await server.get(base + '/branches/a-2/operating-hours')
      .set('Authorization', restricted).expect(200);
    await server.get(base + '/branches/a-3/operating-hours')
      .set('Authorization', restricted).expect(403);
    await server.get(base + '/branches/b-1/operating-hours')
      .set('Authorization', restricted).expect(403);
  });

  it('allows ADMIN and explicitly wildcard-authorized operating-hours reads', async () => {
    const server = request(app.getHttpServer());
    await server.get(base + '/branches/a-3/operating-hours')
      .set('Authorization', auth('adminNoBranch')).expect(200);
    await server.get(base + '/branches/a-3/operating-hours')
      .set('Authorization', auth('wildcardStaff')).expect(200);
  });

  it('requires the dedicated approval route and a professional', async () => {
    const server = request(app.getHttpServer());
    const authorization = auth('restricted');
    await server.put(base + '/appointment/status')
      .set('Authorization', authorization).send({ status: 'CONFIRMED' }).expect(400);
    await server.post(base + '/appointment/approve')
      .set('Authorization', authorization).send({}).expect(400);
    expectNoWrites();
  });

  it('requires explicit offsets for submitted schedule dates', async () => {
    const server = request(app.getHttpServer());
    await server.post('/api/v1/appointments/request').set('Authorization', auth('owner')).send({
      branchId: 'a-2', serviceId: 'service-a', timezone: 'Australia/Sydney',
      startTime: '2035-06-10T09:00:00', endTime: '2035-06-10T10:00:00',
    }).expect(400);
    await server.post(base + '/offline').set('Authorization', auth('restricted')).send({
      branchId: 'a-2', serviceId: 'service-a', staffId: 'fixture-professional',
      startTime: '2035-06-10T09:00:00', endTime: '2035-06-10T10:00:00',
    }).expect(400);
    await server.post(base + '/appointment/reschedule').set('Authorization', auth('restricted'))
      .send({ ...dates, newStartTime: '2035-06-10T09:00:00' }).expect(400);
    expectNoWrites();
  });

  it('preserves customer ownership on rescheduling', async () => {
    const path = '/api/v1/appointments/my/appointment/reschedule';
    const server = request(app.getHttpServer());
    await server.post(path).set('Authorization', auth('other')).send(dates).expect(403);
    expectNoWrites();
    await server.post(path).set('Authorization', auth('owner')).send(dates).expect(201);
    expect(prisma.appointment.update).toHaveBeenCalledTimes(1);
  });

  it('denies unassigned non-admin ORG_STAFF org-wide read and mutation access', async () => {
    const server = request(app.getHttpServer());
    const unassigned = auth('unassignedStaff');
    await server.get(base).set('Authorization', unassigned).expect(200, []);
    await server.get(base + '?branchId=a-2').set('Authorization', unassigned).expect(403);
    await server.post(base + '/appointment/reschedule').set('Authorization', unassigned).send(dates).expect(403);
    expectNoWrites();
  });

  it('allows ADMIN with no branch assignments and ORG_STAFF with wildcard * org-wide read and mutation', async () => {
    const server = request(app.getHttpServer());
    const adminAuth = auth('adminNoBranch');
    const adminList = await server.get(base).set('Authorization', adminAuth).expect(200);
    expect(adminList.body).toHaveLength(1);
    await server.post(base + '/appointment/reschedule').set('Authorization', adminAuth).send(dates).expect(201);

    const wildcardAuth = auth('wildcardStaff');
    const wildcardList = await server.get(base).set('Authorization', wildcardAuth).expect(200);
    expect(wildcardList.body).toHaveLength(1);
    await server.post(base + '/appointment/reschedule').set('Authorization', wildcardAuth).send(dates).expect(201);
  });
});

