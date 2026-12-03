import { randomUUID } from 'node:crypto';
import { Test, TestingModule } from '@nestjs/testing';
import {
  INestApplication,
  ValidationPipe,
  BadRequestException,
  ForbiddenException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';
import request from 'supertest';
import { AppointmentsController } from '../src/modules/appointments/controllers/appointments.controller';
import { BusinessAppointmentsController } from '../src/modules/appointments/controllers/business-appointments.controller';
import { JwtStrategy } from '../src/modules/auth/strategies/jwt.strategy';
import { PrismaModule } from '../src/modules/prisma/prisma.module';
import { PrismaService } from '../src/modules/prisma/prisma.service';
import { AppointmentsService } from '../src/modules/appointments/services/appointments.service';
import { AvailabilityService } from '../src/modules/appointments/services/availability.service';
import { NotificationsService } from '../src/modules/notifications/notifications.service';
import { AppointmentWhatsAppService } from '../src/modules/appointments/services/appointment-whatsapp.service';
import { AppointmentEmailService } from '../src/modules/appointments/services/appointment-email.service';
import { BusinessCategory, OrgType, UserRole } from '@prisma/client';

describe('Phase 5: Availability Management & Offline Work (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let appointmentsService: AppointmentsService;
  let availabilityService: AvailabilityService;

  let orgAId: string;
  let orgBId: string;
  let branchAId: string;
  let staffAId: string;
  let staffUserIdA: string;
  let staffBId: string;
  let serviceAId: string;
  let managerAId: string;
  const previousAppointmentSlotSecret = process.env.APPOINTMENT_SLOT_SECRET;

  beforeAll(async () => {
    // The test API must issue and verify signed availability slots without
    // depending on a deployment-provided signing secret.
    process.env.APPOINTMENT_SLOT_SECRET =
      'availability-time-off-e2e-slot-secret';
    jest.useFakeTimers({
      now: new Date('2026-10-01T00:00:00Z'),
      doNotFake: [
        'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval',
        'setImmediate', 'clearImmediate', 'nextTick', 'queueMicrotask', 'hrtime', 'performance',
      ],
    });
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [PrismaModule, PassportModule],
      controllers: [BusinessAppointmentsController, AppointmentsController],
      providers: [
        JwtStrategy,
        AppointmentsService,
        AvailabilityService,
        {
          provide: NotificationsService,
          useValue: { createNotification: jest.fn().mockResolvedValue(undefined) },
        },
        {
          provide: AppointmentWhatsAppService,
          useValue: {
            notifyBookingRequestReceived: jest.fn().mockResolvedValue({ sent: true }),
            notifyAppointmentRequestReceived: jest.fn().mockResolvedValue({ sent: true }),
            notifyAppointmentConfirmed: jest.fn().mockResolvedValue({ sent: true }),
            notifyAppointmentCancelled: jest.fn().mockResolvedValue({ sent: true }),
            notifyAppointmentRescheduled: jest.fn().mockResolvedValue({ sent: true }),
            notifyProviderNewAppointment: jest.fn().mockResolvedValue({ sent: true }),
          },
        },
        {
          provide: AppointmentEmailService,
          useValue: {
            notifyAppointmentRequestReceived: jest.fn().mockResolvedValue({ sent: true }),
            notifyAppointmentConfirmed: jest.fn().mockResolvedValue({ sent: true }),
            notifyAppointmentCancelled: jest.fn().mockResolvedValue({ sent: true }),
            notifyAppointmentRescheduled: jest.fn().mockResolvedValue({ sent: true }),
            notifyProviderNewAppointment: jest.fn().mockResolvedValue({ sent: true }),
          },
        },
      ],
    }).compile();

    app = moduleFixture.createNestApplication();
    app.setGlobalPrefix('api/v1');
    app.useGlobalPipes(new ValidationPipe({ transform: true, whitelist: true, forbidNonWhitelisted: true }));
    await app.init();

    prisma = app.get<PrismaService>(PrismaService);
    appointmentsService = app.get<AppointmentsService>(AppointmentsService);
    availabilityService = app.get<AvailabilityService>(AvailabilityService);

    const suffix = randomUUID();

    // 1. Create Org A
    const orgA = await prisma.organization.create({
      data: {
        name: `Org A Mechanics ${suffix}`,
        type: OrgType.RETAIL,
        businessCategory: BusinessCategory.MECHANICS,
        timezone: 'UTC',
      },
    });
    orgAId = orgA.id;

    // 2. Create Branch A
    const branchA = await prisma.retailBranch.create({
      data: {
        name: `Branch A ${suffix}`,
        organizationId: orgAId,
      },
    });
    branchAId = branchA.id;

    // 3. Create Manager User A
    const managerA = await prisma.user.create({
      data: {
        email: `manager_${suffix}@test.com`,
        firstName: 'Manager',
        lastName: 'A',
        role: UserRole.ORG_STAFF,
        accountStatus: 'ACTIVE',
        password: 'hash',
        orgStaffRoles: {
          create: { organizationId: orgAId, role: UserRole.ADMIN },
        },
      },
    });
    managerAId = managerA.id;

    // 4. Create Staff A in Org A
    const staffUserA = await prisma.user.create({
      data: {
        email: `staffA_${suffix}@test.com`,
        firstName: 'John',
        lastName: 'Mechanic',
        role: UserRole.ORG_STAFF,
        accountStatus: 'ACTIVE',
        password: 'hash',
        orgStaffRoles: {
          create: {
            organizationId: orgAId,
            role: UserRole.ORG_STAFF,
            retailBranchId: branchAId,
          },
        },
      },
      include: { orgStaffRoles: true },
    });
    staffAId = staffUserA.orgStaffRoles[0].id;
    staffUserIdA = staffUserA.id;

    // 5. Create Service A in Org A (60 min)
    const serviceA = await prisma.businessService.create({
      data: {
        name: `Major Service ${suffix}`,
        durationMins: 60,
        price: 15000,
        organizationId: orgAId,
        branchId: branchAId,
      },
    });
    serviceAId = serviceA.id;

    // Assign Staff A to Service A
    await prisma.staffServiceAssignment.create({
      data: {
        staffId: staffAId,
        serviceId: serviceAId,
      },
    });

    // Set working hours for Staff A (Monday & Tuesday 09:00 - 17:00)
    await prisma.staffWorkingHours.createMany({
      data: [
        {
          staffId: staffAId,
          dayOfWeek: 1, // Monday
          startTime: '09:00',
          endTime: '17:00',
        },
        {
          staffId: staffAId,
          dayOfWeek: 2, // Tuesday
          startTime: '09:00',
          endTime: '17:00',
        },
      ],
    });

    // 6. Create Org B (Different Tenant)
    const orgB = await prisma.organization.create({
      data: {
        name: `Org B Services ${suffix}`,
        type: OrgType.RETAIL,
        businessCategory: BusinessCategory.SERVICES,
      },
    });
    orgBId = orgB.id;

    const branchB = await prisma.retailBranch.create({
      data: {
        name: `Branch B ${suffix}`,
        organizationId: orgBId,
      },
    });

    const staffUserB = await prisma.user.create({
      data: {
        email: `staffB_${suffix}@test.com`,
        firstName: 'Bob',
        lastName: 'Plumber',
        role: UserRole.ORG_STAFF,
        accountStatus: 'ACTIVE',
        password: 'hash',
        orgStaffRoles: {
          create: {
            organizationId: orgBId,
            role: UserRole.ORG_STAFF,
            retailBranchId: branchB.id,
          },
        },
      },
      include: { orgStaffRoles: true },
    });
    staffBId = staffUserB.orgStaffRoles[0].id;
  });

  afterAll(async () => {
    if (previousAppointmentSlotSecret === undefined) {
      delete process.env.APPOINTMENT_SLOT_SECRET;
    } else {
      process.env.APPOINTMENT_SLOT_SECRET = previousAppointmentSlotSecret;
    }
    jest.useRealTimers();
    await prisma.appointmentStatusHistory.deleteMany({
      where: {
        appointment: { organizationId: { in: [orgAId, orgBId] } },
      },
    });
    await prisma.appointment.deleteMany({
      where: { organizationId: { in: [orgAId, orgBId] } },
    });
    await prisma.staffTimeOff.deleteMany({
      where: { organizationId: { in: [orgAId, orgBId] } },
    });
    await prisma.staffWorkingHours.deleteMany({
      where: { staffId: { in: [staffAId, staffBId] } },
    });
    await prisma.staffServiceAssignment.deleteMany({
      where: { staffId: { in: [staffAId, staffBId] } },
    });
    await prisma.businessService.deleteMany({
      where: { organizationId: { in: [orgAId, orgBId] } },
    });
    await prisma.retailBranch.deleteMany({
      where: { organizationId: { in: [orgAId, orgBId] } },
    });
    await prisma.orgStaff.deleteMany({
      where: { organizationId: { in: [orgAId, orgBId] } },
    });
    await prisma.organization.deleteMany({
      where: { id: { in: [orgAId, orgBId] } },
    });
    await app.close();
  });

  const jwt = new JwtService({ secret: process.env.JWT_SECRET || 'fallback-secret-for-dev' });
  const bearer = (sub: string) => 'Bearer ' + jwt.sign({ sub });
  const appointmentRoutes = '/api/v1/business-appointments';

  it('enforces real branch memberships for scheduling writes and honors secondary branches', async () => {
    const branch = await prisma.retailBranch.create({
      data: { organizationId: orgAId, name: 'Secondary scheduling branch' },
    });
    await prisma.orgStaffBranch.create({
      data: { staffId: staffAId, branchId: branch.id },
    });
    const actor = await prisma.user.create({
      data: {
        email: `branch_actor_${randomUUID()}@test.com`,
        firstName: 'Branch',
        lastName: 'Actor',
        role: UserRole.ORG_STAFF,
        accountStatus: 'ACTIVE',
        password: 'hash',
        orgStaffRoles: {
          create: { organizationId: orgAId, role: UserRole.ORG_STAFF, retailBranchId: branchAId },
        },
      },
      include: { orgStaffRoles: true },
    });
    const actorStaff = actor.orgStaffRoles[0];
    const server = request(app.getHttpServer());
    const startTime = '2026-11-05T10:00:00Z';
    const endTime = '2026-11-05T11:00:00Z';
    const body = { staffId: staffAId, startTime, endTime };
    const hours = { operatingHours: [{ dayOfWeek: 4, isOpen: false }] };
    const block = await appointmentsService.createTimeOffBlock(
      { organizationId: orgAId, userId: managerAId }, body,
    );
    try {
      await server.post(appointmentRoutes + '/time-off')
        .set('Authorization', bearer(actor.id)).send(body).expect(403);
      await server.put(appointmentRoutes + '/time-off/' + block.id)
        .set('Authorization', bearer(actor.id)).send({ reason: 'denied' }).expect(403);
      await server.post(appointmentRoutes + '/time-off/' + block.id + '/delete')
        .set('Authorization', bearer(actor.id)).expect(403);
      await server.put(appointmentRoutes + '/staff/' + staffAId + '/working-hours')
        .set('Authorization', bearer(actor.id))
        .send({ workingHours: [], serviceIds: [] }).expect(403);
      await server.put(appointmentRoutes + '/branches/' + branch.id + '/operating-hours')
        .set('Authorization', bearer(actor.id)).send(hours).expect(403);

      const unchanged = await prisma.staffTimeOff.findUniqueOrThrow({ where: { id: block.id } });
      expect(unchanged).toMatchObject({ reason: null, deletedAt: null });
      expect(await prisma.staffServiceAssignment.count({ where: { staffId: staffAId } })).toBe(1);

      await prisma.orgStaffBranch.create({ data: { staffId: actorStaff.id, branchId: branch.id } });
      await server.put(appointmentRoutes + '/branches/' + branch.id + '/operating-hours')
        .set('Authorization', bearer(actor.id)).send(hours).expect(200);
      await server.put(appointmentRoutes + '/time-off/' + block.id)
        .set('Authorization', bearer(actor.id)).send({ reason: 'secondary allowed' }).expect(200);
      await server.post(appointmentRoutes + '/time-off/' + block.id + '/delete')
        .set('Authorization', bearer(managerAId)).expect(201);
    } finally {
      await prisma.orgStaffBranch.deleteMany({ where: { branchId: branch.id } });
      await prisma.orgStaff.delete({ where: { id: actorStaff.id } });
      await prisma.user.delete({ where: { id: actor.id } });
    }
  });

  async function createTestAppointment(startTime: string, endTime: string, confirmed = false) {
    return prisma.appointment.create({
      data: {
        organizationId: orgAId, branchId: branchAId, serviceId: serviceAId,
        customerId: staffUserIdA, staffId: confirmed ? staffAId : null,
        serviceName: 'Major Service', durationMins: 60, price: 15000,
        status: confirmed ? 'CONFIRMED' : 'PENDING_APPROVAL',
        startTime: new Date(startTime), endTime: new Date(endTime), timezone: 'UTC',
      },
    });
  }

  it('loads contact fields only after establishing an authorized appointment relationship', async () => {
    const booking = await createTestAppointment('2026-11-16T09:00:00Z', '2026-11-16T10:00:00Z');
    const server = request(app.getHttpServer());
    const path = appointmentRoutes + '/customers/';
    const other = await prisma.orgStaff.findUniqueOrThrow({ where: { id: staffBId } });
    try {
      for (const caller of [staffUserIdA, managerAId]) {
        const allowed = await server.get(path + staffUserIdA + '/history')
          .set('Authorization', bearer(caller)).expect(200);
        expect(allowed.body.customer).toHaveProperty('email');
      }
      const unrelated = await server.get(path + other.userId + '/history')
        .set('Authorization', bearer(managerAId)).expect(404);
      const missing = await server.get(path + randomUUID() + '/history')
        .set('Authorization', bearer(managerAId)).expect(404);
      expect(unrelated.body).toEqual(missing.body);
      await server.get(path + staffUserIdA + '/history')
        .set('Authorization', bearer(other.userId)).expect(404);
    } finally {
      await prisma.appointment.delete({ where: { id: booking.id } });
    }
  });

  it('rejects approval when the branch closes after a request and when its start has passed', async () => {
    const future = await createTestAppointment('2026-11-16T09:00:00Z', '2026-11-16T10:00:00Z');
    const past = await createTestAppointment('2026-09-28T09:00:00Z', '2026-09-28T10:00:00Z');
    const actor = { organizationId: orgAId, userId: managerAId };
    try {
      await appointmentsService.updateBranchOperatingHours(actor, branchAId, [{ dayOfWeek: 1, isOpen: false }]);
      await expect(appointmentsService.approveAppointment(future.id, actor, staffAId)).rejects.toThrow(/closed/);
      await expect(appointmentsService.approveAppointment(past.id, actor, staffAId)).rejects.toThrow(/start time/);
      expect(await prisma.appointmentStatusHistory.count({ where: { appointmentId: { in: [future.id, past.id] } } })).toBe(0);
    } finally {
      await appointmentsService.updateBranchOperatingHours(actor, branchAId, []);
      await prisma.appointment.deleteMany({ where: { id: { in: [future.id, past.id] } } });
    }
  });

  it('serializes approval of an existing reservation with a competing booking', async () => {
    const pending = await createTestAppointment('2026-11-16T09:00:00Z', '2026-11-16T10:00:00Z');
    try {
      const [approval, competitor] = await Promise.allSettled([
        appointmentsService.approveAppointment(pending.id, { organizationId: orgAId, userId: managerAId }, staffAId),
        appointmentsService.createPendingAppointment({
          customerId: staffUserIdA, serviceId: serviceAId, branchId: branchAId,
          startTime: pending.startTime, endTime: pending.endTime, timezone: 'UTC',
        }),
      ]);
      expect(approval).toMatchObject({ status: 'fulfilled', value: { status: 'CONFIRMED' } });
      expect(competitor).toMatchObject({ status: 'rejected', reason: expect.any(BadRequestException) });
    } finally {
      await prisma.notificationOutbox.deleteMany({ where: { aggregateId: pending.id } });
      await prisma.appointmentStatusHistory.deleteMany({ where: { appointmentId: pending.id } });
      await prisma.appointment.delete({ where: { id: pending.id } });
    }
  });

  it('rejects approval when the service buffer of an earlier booking occupies the requested slot', async () => {
    const booked = await createTestAppointment('2026-11-16T09:00:00Z', '2026-11-16T10:00:00Z', true);
    const pending = await createTestAppointment('2026-11-16T10:00:00Z', '2026-11-16T11:00:00Z');
    await prisma.businessService.update({ where: { id: serviceAId }, data: { bufferAfterMins: 15 } });
    try {
      await expect(appointmentsService.approveAppointment(
        pending.id, { organizationId: orgAId, userId: managerAId }, staffAId,
      )).rejects.toThrow(/available/);
      expect(await prisma.appointment.findUnique({ where: { id: pending.id } }))
        .toMatchObject({ status: 'PENDING_APPROVAL', staffId: null });
    } finally {
      await prisma.businessService.update({ where: { id: serviceAId }, data: { bufferAfterMins: 0 } });
      await prisma.appointment.deleteMany({ where: { id: { in: [booked.id, pending.id] } } });
    }
  });

  it('keeps recorded timezone on reschedule and filters history on business-local days', async () => {
    const booking = await createTestAppointment('2026-11-15T22:00:00Z', '2026-11-15T23:00:00Z');
    await prisma.organization.update({ where: { id: orgAId }, data: { timezone: 'Australia/Sydney' } });
    const actor = { organizationId: orgAId, userId: managerAId, kind: 'business' as const };
    try {
      const history = await appointmentsService.getCustomerAppointmentHistory(actor, staffUserIdA, {
        startDate: '2026-11-16', endDate: '2026-11-16',
      });
      expect(history.appointments.map(({ id }) => id)).toContain(booking.id);
      const moved = await appointmentsService.rescheduleAppointment({
        appointmentId: booking.id, actor,
        newStartTime: new Date('2026-11-15T23:00:00Z'), newEndTime: new Date('2026-11-16T00:00:00Z'),
      });
      expect(moved.timezone).toBe('UTC');
    } finally {
      await prisma.organization.update({ where: { id: orgAId }, data: { timezone: 'UTC' } });
      await prisma.notificationOutbox.deleteMany({ where: { aggregateId: booking.id } });
      await prisma.appointmentStatusHistory.deleteMany({ where: { appointmentId: booking.id } });
      await prisma.appointment.delete({ where: { id: booking.id } });
    }
  });

  it('rechecks offline qualifications after waiting for the staff schedule lock', async () => {
    const key = { staffId: staffAId, serviceId: serviceAId };
    let requestFinished: Promise<PromiseSettledResult<unknown>[]> | undefined;
    try {
      await prisma.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${staffAId}))`;
        requestFinished = Promise.allSettled([
          appointmentsService.createOfflineAppointment(
            { organizationId: orgAId, userId: managerAId },
            { branchId: branchAId, serviceId: serviceAId, staffId: staffAId,
              startTime: '2026-11-16T10:00:00Z', endTime: '2026-11-16T11:00:00Z' },
          ),
        ]);
        await tx.staffServiceAssignment.delete({ where: { staffId_serviceId: key } });
      });
      const [result] = await (requestFinished ?? []);
      expect(result).toMatchObject({ status: 'rejected', reason: expect.any(BadRequestException) });
    } finally {
      await prisma.staffServiceAssignment.upsert({ where: { staffId_serviceId: key }, create: key, update: {} });
    }
  });

  it('serializes partial leave edits and rejects a recurring overlap with a later confirmed appointment', async () => {
    const actor = { organizationId: orgAId, userId: managerAId };
    const booking = await createTestAppointment('2026-11-16T10:00:00Z', '2026-11-16T11:00:00Z', true);
    const leave = { staffId: staffAId, startTime: '2026-11-09T09:00:00Z', endTime: '2026-11-09T17:00:00Z' };
    const block = await appointmentsService.createTimeOffBlock(actor, leave);
    try {
      await expect(appointmentsService.updateTimeOffBlock(actor, block.id, { recurrence: 'WEEKLY' }))
        .rejects.toThrow(/conflicting appointment/);
      const decisions = await Promise.allSettled([
        appointmentsService.updateTimeOffBlock(actor, block.id, { startTime: '2026-11-09T16:00:00Z' }),
        appointmentsService.updateTimeOffBlock(actor, block.id, { endTime: '2026-11-09T10:00:00Z' }),
      ]);
      expect(decisions.map(({ status }) => status).sort()).toEqual(['fulfilled', 'rejected']);
      const current = await prisma.staffTimeOff.findUniqueOrThrow({ where: { id: block.id } });
      expect(current.startTime.getTime()).toBeLessThan(current.endTime.getTime());
      expect(current.recurrence).toBe('NONE');
      expect(await prisma.appointment.findUnique({ where: { id: booking.id } })).toMatchObject({ status: 'CONFIRMED' });
    } finally {
      await prisma.staffTimeOff.delete({ where: { id: block.id } });
      await prisma.appointment.delete({ where: { id: booking.id } });
    }
  });

  it('requires a canonical signed slot and rejects legacy, altered or stale booking submissions', async () => {
    const server = request(app.getHttpServer());
    const path = '/api/v1/appointments';
    const response = await server
      .get(path + '/availability')
      .query({ serviceId: serviceAId, date: '2026-11-23' })
      .expect(200);
    const availability = response.body as {
      availableSlots: Array<{
        startsAt: string;
        endsAt: string;
        slotToken: string;
      }>;
    };
    const selected = availability.availableSlots[0];
    const other = availability.availableSlots[1];
    expect(selected.slotToken).toEqual(expect.any(String));
    const base = {
      branchId: branchAId,
      serviceId: serviceAId,
      timezone: 'UTC',
    };
    const submit = (data: object) =>
      server
        .post(path + '/request')
        .set('Authorization', bearer(staffUserIdA))
        .send({ ...base, ...data });
    const denied = await submit({
      startTime: selected.startsAt,
      endTime: selected.endsAt,
    }).expect(409);
    expect(denied.body).toMatchObject({ code: 'REFRESH_APPOINTMENT_SLOT' });
    await submit({
      startTime: other.startsAt,
      endTime: other.endsAt,
      slotToken: selected.slotToken,
    }).expect(409);
    const canonical = {
      startTime: selected.startsAt,
      endTime: selected.endsAt,
      slotToken: selected.slotToken,
    };
    const booked = await submit(canonical).expect(201);
    const booking = booked.body as { id: string };
    try {
      const row = await prisma.appointment.findUniqueOrThrow({
        where: { id: booking.id },
      });
      expect(row.startTime.toISOString()).toBe(selected.startsAt);
      expect(row.status).toBe('PENDING_APPROVAL');
      await submit(canonical).expect(409);
    } finally {
      await prisma.notificationOutbox.deleteMany({
        where: { aggregateId: booking.id },
      });
      await prisma.appointmentStatusHistory.deleteMany({
        where: { appointmentId: booking.id },
      });
      await prisma.appointment.delete({ where: { id: booking.id } });
    }
  });

  it('rejects a direct reschedule across the Sydney repeated hour', async () => {
    const booking = await createTestAppointment('2027-04-05T09:00:00Z', '2027-04-05T10:00:00Z');
    const hours = await prisma.staffWorkingHours.create({
      data: { staffId: staffAId, dayOfWeek: 0, startTime: '00:00', endTime: '05:00' },
    });
    await prisma.organization.update({ where: { id: orgAId }, data: { timezone: 'Australia/Sydney' } });
    await prisma.appointment.update({ where: { id: booking.id }, data: { durationMins: 30 } });
    try {
      await request(app.getHttpServer()).post('/api/v1/appointments/request')
        .set('Authorization', bearer(staffUserIdA))
        .send({ branchId: branchAId, serviceId: serviceAId, timezone: 'Australia/Sydney',
          startTime: '2027-04-04T02:50:00+11:00', endTime: '2027-04-04T02:50:00+10:00' })
        .expect(409);
      const response = await request(app.getHttpServer())
        .post(appointmentRoutes + '/' + booking.id + '/reschedule')
        .set('Authorization', bearer(managerAId))
        .send({ newStartTime: '2027-04-04T02:50:00+11:00', newEndTime: '2027-04-04T02:20:00+10:00' })
        .expect(400);
      expect(response.body).toMatchObject({ message: expect.stringContaining('ambiguous') });
      expect(await prisma.appointment.findUnique({ where: { id: booking.id } }))
        .toMatchObject({ startTime: booking.startTime, scheduleVersion: 1 });
    } finally {
      await prisma.organization.update({ where: { id: orgAId }, data: { timezone: 'UTC' } });
      await prisma.staffWorkingHours.delete({ where: { id: hours.id } });
      await prisma.appointment.delete({ where: { id: booking.id } });
    }
  });

  it('returns branch-visible leave intervals while redacting details from ordinary staff', async () => {
    const [secondary, outside] = await Promise.all(
      ['Secondary leave branch', 'Restricted leave branch'].map((name) =>
        prisma.retailBranch.create({ data: { organizationId: orgAId, name } }),
      ),
    );
    const branchStaff = await Promise.all(
      [secondary, outside].map(({ id }, index) =>
        prisma.user.create({
          data: {
            email: `leave_${index}_${randomUUID()}@test.com`,
            firstName: 'Leave',
            lastName: 'Staff',
            role: UserRole.ORG_STAFF,
            accountStatus: 'ACTIVE',
            password: 'hash',
            orgStaffRoles: {
              create: {
                organizationId: orgAId,
                role: UserRole.ORG_STAFF,
                retailBranchId: id,
              },
            },
          },
          include: { orgStaffRoles: true },
        }),
      ),
    );
    const staffIds = [
      staffAId,
      ...branchStaff.map((user) => user.orgStaffRoles[0].id),
    ];
    const leaveIds: string[] = [];
    const server = request(app.getHttpServer());
    const path = appointmentRoutes + '/time-off';
    try {
      await prisma.orgStaffBranch.create({
        data: { staffId: staffAId, branchId: secondary.id },
      });
      for (const [index, staffId] of staffIds.entries()) {
        const row = await appointmentsService.createTimeOffBlock(
          { organizationId: orgAId, userId: managerAId },
          {
            staffId,
            startTime: '2026-12-03T10:00:00Z',
            endTime: '2026-12-03T11:00:00Z',
            reason: 'Leave reason ' + index,
          },
        );
        leaveIds.push(row.id);
      }

      const own = await server
        .get(path)
        .set('Authorization', bearer(staffUserIdA))
        .expect(200);
      const ordinaryRows = own.body as Array<{
        id: string;
        branchIds: string[];
        startTime: string;
        endTime: string;
        reason?: string;
        type?: string;
      }>;
      const sharedLeave = ordinaryRows.find(({ id }) => id === leaveIds[0]);
      const secondaryLeave = ordinaryRows.find(({ id }) => id === leaveIds[1]);
      expect(ordinaryRows).toHaveLength(2);
      expect(sharedLeave).toMatchObject({
        startTime: '2026-12-03T10:00:00.000Z',
        endTime: '2026-12-03T11:00:00.000Z',
      });
      expect(sharedLeave?.branchIds).toEqual(
        expect.arrayContaining([branchAId, secondary.id]),
      );
      expect(secondaryLeave).toMatchObject({
        startTime: '2026-12-03T10:00:00.000Z',
        endTime: '2026-12-03T11:00:00.000Z',
      });
      expect(sharedLeave).not.toHaveProperty('reason');
      expect(sharedLeave).not.toHaveProperty('type');
      expect(secondaryLeave).not.toHaveProperty('reason');
      expect(secondaryLeave).not.toHaveProperty('type');
      expect(own.text).not.toContain('"reason"');
      expect(own.text).not.toContain('"type"');
      expect(own.text).not.toContain(branchStaff[0].email);
      expect(own.text).not.toContain(branchStaff[1].email);
      expect(own.text).not.toContain('Leave reason 2');
      const roster = await server
        .get(appointmentRoutes + '/staff')
        .set('Authorization', bearer(staffUserIdA))
        .expect(200);
      expect(roster.text).toContain(branchStaff[0].email);
      expect(roster.text).not.toContain(branchStaff[1].email);
      await server
        .get(path)
        .query({ staffId: staffIds[2] })
        .set('Authorization', bearer(staffUserIdA))
        .expect(200, []);
      const all = await server
        .get(path)
        .set('Authorization', bearer(managerAId))
        .expect(200);
      expect(all.body).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            id: leaveIds[2],
            reason: 'Leave reason 2',
            type: 'LEAVE',
          }),
        ]),
      );
    } finally {
      await prisma.staffTimeOff.deleteMany({ where: { id: { in: leaveIds } } });
      await prisma.orgStaffBranch.deleteMany({
        where: { staffId: staffAId, branchId: secondary.id },
      });
      await prisma.orgStaff.deleteMany({
        where: { id: { in: staffIds.slice(1) } },
      });
      await prisma.user.deleteMany({
        where: { id: { in: branchStaff.map(({ id }) => id) } },
      });
      await prisma.retailBranch.deleteMany({
        where: { id: { in: [secondary.id, outside.id] } },
      });
    }
  });

  it.each([
    [
      'rollback crossing',
      '2027-04-04T02:50:00+11:00',
      '2027-04-04T02:20:00+10:00',
      400,
    ],
    ['AEDT', '2027-02-15T09:00:00+11:00', '2027-02-15T10:00:00+11:00', 201],
    ['AEST', '2027-06-14T09:00:00+10:00', '2027-06-14T10:00:00+10:00', 201],
    [
      'ordinary spring day',
      '2027-10-04T09:00:00+11:00',
      '2027-10-04T10:00:00+11:00',
      201,
    ],
  ])(
    'checks DST for a direct offline %s booking',
    async (_label, startTime, endTime, status) => {
      await prisma.organization.update({
        where: { id: orgAId },
        data: { timezone: 'Australia/Sydney' },
      });
      let appointmentId: string | undefined;
      const testsRollbackCrossing = _label === 'rollback crossing';
      const originalDuration = testsRollbackCrossing
        ? (
            await prisma.businessService.findUniqueOrThrow({
              where: { id: serviceAId },
            })
          ).durationMins
        : undefined;
      try {
        if (testsRollbackCrossing) {
          // The canonical instants span 30 elapsed minutes; match the service
          // duration so the request reaches DST ambiguity validation.
          await prisma.businessService.update({
            where: { id: serviceAId },
            data: { durationMins: 30 },
          });
        }
        const response = await request(app.getHttpServer())
          .post(appointmentRoutes + '/offline')
          .set('Authorization', bearer(managerAId))
          .send({
            branchId: branchAId,
            serviceId: serviceAId,
            staffId: staffAId,
            startTime,
            endTime,
          })
          .expect(status);
        if (status === 400) {
          const error = response.body as { message: string };
          expect(error.message).toContain('ambiguous');
        } else {
          const booking = response.body as {
            id: string;
            startTime: string;
            timezone: string;
          };
          appointmentId = booking.id;
          expect(booking).toMatchObject({
            timezone: 'Australia/Sydney',
            startTime: new Date(startTime).toISOString(),
          });
        }
      } finally {
        if (appointmentId) {
          await prisma.appointmentStatusHistory.deleteMany({
            where: { appointmentId },
          });
          await prisma.appointment.delete({ where: { id: appointmentId } });
        }
        await prisma.organization.update({
          where: { id: orgAId },
          data: { timezone: 'UTC' },
        });
        if (originalDuration !== undefined) {
          await prisma.businessService.update({
            where: { id: serviceAId },
            data: { durationMins: originalDuration },
          });
        }
      }
    },
  );

  describe('Workflow A: Time Off / Availability Blocks', () => {
    let createdBlockId: string;

    it('should create a time off block with type, timezone, and reason', async () => {
      const block = await appointmentsService.createTimeOffBlock(
        { organizationId: orgAId, userId: managerAId },
        {
          staffId: staffAId,
          startTime: '2026-10-12T12:00:00.000Z',
          endTime: '2026-10-12T13:00:00.000Z',
          type: 'BREAK',
          reason: 'Lunch break',
        },
      );

      expect(block).toBeDefined();
      expect(block.id).toBeDefined();
      expect(block.staffId).toBe(staffAId);
      expect(block.organizationId).toBe(orgAId);
      expect(block.type).toBe('BREAK');
      expect(block.reason).toBe('Lunch break');
      createdBlockId = block.id;
    });

    it('should enforce start < end constraint', async () => {
      await expect(
        appointmentsService.createTimeOffBlock({ organizationId: orgAId, userId: managerAId }, {
          staffId: staffAId,
          startTime: '2026-10-12T15:00:00.000Z',
          endTime: '2026-10-12T14:00:00.000Z', // start > end
          type: 'COMMITMENT',
        }),
      ).rejects.toThrow(BadRequestException);
    });

    it('should reject creating time off for a staff member of another organization (tenant isolation)', async () => {
      await expect(
        appointmentsService.createTimeOffBlock({ organizationId: orgAId, userId: managerAId }, {
          staffId: staffBId, // Belongs to Org B!
          startTime: '2026-10-12T14:00:00.000Z',
          endTime: '2026-10-12T15:00:00.000Z',
          type: 'LEAVE',
        }),
      ).rejects.toThrow(ForbiddenException);
    });

    it('should list time off blocks filtered by organization', async () => {
      const blocks = await appointmentsService.getTimeOffBlocks({ organizationId: orgAId });
      expect(blocks.length).toBeGreaterThanOrEqual(1);
      expect(blocks.every((b) => b.organizationId === orgAId)).toBe(true);

      const orgBBlocks = await appointmentsService.getTimeOffBlocks({ organizationId: orgBId });
      expect(orgBBlocks.length).toBe(0);
    });

    it('should update a time off block', async () => {
      const updated = await appointmentsService.updateTimeOffBlock(
        { organizationId: orgAId },
        createdBlockId,
        {
          reason: 'Extended lunch break',
          type: 'BREAK',
        },
      );

      expect(updated.reason).toBe('Extended lunch break');
    });

    it('should safely soft-delete a time off block', async () => {
      const result = await appointmentsService.deleteTimeOffBlock(
        { organizationId: orgAId },
        createdBlockId,
      );
      expect(result.success).toBe(true);

      const activeBlocks = await appointmentsService.getTimeOffBlocks({ organizationId: orgAId });
      expect(activeBlocks.some((b) => b.id === createdBlockId)).toBe(false);
    });
  });

  describe('Conflict Protection: Time Off vs Confirmed Appointments', () => {
    let existingApptId: string;

    beforeAll(async () => {
      // Create a confirmed appointment for Staff A on 2026-10-12 between 14:00 and 15:00 UTC
      const appt = await prisma.appointment.create({
        data: {
          organizationId: orgAId,
          branchId: branchAId,
          serviceId: serviceAId,
          staffId: staffAId,
          customerId: managerAId,
          startTime: new Date('2026-10-12T14:00:00.000Z'),
          endTime: new Date('2026-10-12T15:00:00.000Z'),
          timezone: 'Australia/Sydney',
          status: 'CONFIRMED',
          serviceName: 'Major Service',
          durationMins: 60,
          price: 15000,
        },
      });
      existingApptId = appt.id;
    });

    it('should reject blocking time off when a confirmed appointment already exists in that window', async () => {
      await expect(
        appointmentsService.createTimeOffBlock({ organizationId: orgAId, userId: managerAId }, {
          staffId: staffAId,
          startTime: '2026-10-12T13:30:00.000Z',
          endTime: '2026-10-12T14:30:00.000Z', // Overlaps with 14:00-15:00
          type: 'OFFLINE_WORK',
          reason: 'Workshop inventory check',
        }),
      ).rejects.toThrow(BadRequestException);
    });
  });

  describe('Workflow B: Offline Appointment Booking', () => {
    it('should create an immediately confirmed offline appointment for walk-in customer', async () => {
      const offlineAppt = await appointmentsService.createOfflineAppointment(
        { organizationId: orgAId, userId: managerAId },
        {
          branchId: branchAId,
          serviceId: serviceAId,
          staffId: staffAId,
          startTime: '2026-10-12T10:00:00.000Z',
          endTime: '2026-10-12T11:00:00.000Z',
          customerName: 'Sam Walkin',
          customerPhone: '0412 999 888',
          notes: 'Walk-in emergency repair',
        },
      );

      expect(offlineAppt).toBeDefined();
      expect(offlineAppt.status).toBe('CONFIRMED');
      expect(offlineAppt.staffId).toBe(staffAId);
      expect(offlineAppt.serviceName).toContain('Major Service');
    });

    it('should reject offline appointment if staff has overlapping confirmed appointment', async () => {
      await expect(
        appointmentsService.createOfflineAppointment({ organizationId: orgAId, userId: managerAId }, {
          branchId: branchAId,
          serviceId: serviceAId,
          staffId: staffAId,
          startTime: '2026-10-12T10:30:00.000Z', // Overlaps with 10:00-11:00
          endTime: '2026-10-12T11:30:00.000Z',
          customerName: 'Conflict Walkin',
        }),
      ).rejects.toThrow(BadRequestException);
    });

    it('should reject offline appointment if staff is on time off block', async () => {
      // Create time off block 15:00 - 16:00
      await appointmentsService.createTimeOffBlock({ organizationId: orgAId, userId: managerAId }, {
        staffId: staffAId,
        startTime: '2026-10-12T15:00:00.000Z',
        endTime: '2026-10-12T16:00:00.000Z',
        type: 'BREAK',
      });

      await expect(
        appointmentsService.createOfflineAppointment({ organizationId: orgAId, userId: managerAId }, {
          branchId: branchAId,
          serviceId: serviceAId,
          staffId: staffAId,
          startTime: '2026-10-12T15:15:00.000Z',
          endTime: '2026-10-12T16:15:00.000Z',
        }),
      ).rejects.toThrow(BadRequestException);
    });
  });

  describe('Public Booking Integration: Slot Exclusion', () => {
    it('should exclude slots that fall inside a staff time-off block', async () => {
      // 2026-10-12 is Monday. Working hours: 09:00 to 17:00 (slots every 60 min)
      // Confirmed appts: 10:00-11:00, 14:00-15:00
      // Time-off block: 15:00-16:00
      const availability = await availabilityService.getAvailability(
        serviceAId,
        '2026-10-12',
        'Australia/Sydney',
      );

      const slotTimes = availability.availableSlots.map((s) => s.startTime);

      // 09:00 should be available
      expect(slotTimes).toContain('09:00');

      // 10:00 (offline appt) should NOT be available
      expect(slotTimes).not.toContain('10:00');

      // 14:00 (confirmed appt) should NOT be available
      expect(slotTimes).not.toContain('14:00');

      // 15:00 (time off block) should NOT be available
      expect(slotTimes).not.toContain('15:00');
    });

    it('should exclude slots for recurring daily and weekly time-off blocks on future dates', async () => {
      // Create a recurring daily lunch block 12:00-13:00 starting on 2026-10-12
      await appointmentsService.createTimeOffBlock({ organizationId: orgAId, userId: managerAId }, {
        staffId: staffAId,
        startTime: '2026-10-12T12:00:00.000Z',
        endTime: '2026-10-12T13:00:00.000Z',
        recurrence: 'DAILY',
        type: 'BREAK',
        reason: 'Daily lunch break',
      });

      // Check next day (2026-10-13 Tuesday)
      const nextDayAvailability = await availabilityService.getAvailability(
        serviceAId,
        '2026-10-13',
        'Australia/Sydney',
      );
      const nextDaySlots = nextDayAvailability.availableSlots.map(
        (s) => s.startTime,
      );

      // 09:00, 10:00, 11:00 should be available
      expect(nextDaySlots).toContain('09:00');
      expect(nextDaySlots).toContain('10:00');
      // 12:00 should be excluded by the recurring daily time-off block
      expect(nextDaySlots).not.toContain('12:00');
      // 13:00 should be available
      expect(nextDaySlots).toContain('13:00');
    });

    it('applies a weekly block through recurrenceEnd', async () => {
      // In NSW/Sydney, daylight saving starts 1st Sunday in October (e.g. 2026-10-04)
      // Create a recurring weekly block with recurrenceEnd set to 2026-10-20
      await appointmentsService.createTimeOffBlock({ organizationId: orgAId, userId: managerAId }, {
        staffId: staffAId,
        startTime: '2026-10-12T16:00:00.000Z',
        endTime: '2026-10-12T17:00:00.000Z',
        recurrence: 'WEEKLY',
        recurrenceEnd: '2026-10-20T00:00:00.000Z',
        type: 'COMMITMENT',
        reason: 'Weekly team review',
      });

      // 2026-10-19 is next Monday (within recurrenceEnd)
      const oct19Availability = await availabilityService.getAvailability(
        serviceAId,
        '2026-10-19',
        'Australia/Sydney',
      );
      const oct19Slots = oct19Availability.availableSlots.map(
        (s) => s.startTime,
      );
      expect(oct19Slots).toContain('09:00');
      // 16:00 should be excluded by the recurring block
      expect(oct19Slots).not.toContain('16:00');

      // 2026-10-26 is Monday AFTER recurrenceEnd (expired)
      const oct26Availability = await availabilityService.getAvailability(
        serviceAId,
        '2026-10-26',
        'Australia/Sydney',
      );
      const oct26Slots = oct26Availability.availableSlots.map(
        (s) => s.startTime,
      );
      expect(oct26Slots).toContain('09:00');
      // 16:00 should now be restored because recurrence has ended
      expect(oct26Slots).toContain('16:00');
    });

    it('should explicitly reject unsupported CUSTOM recurrence with clear validation error', async () => {
      await expect(
        appointmentsService.createTimeOffBlock({ organizationId: orgAId, userId: managerAId }, {
          staffId: staffAId,
          startTime: '2026-10-12T16:00:00.000Z',
          endTime: '2026-10-12T17:00:00.000Z',
          recurrence: 'CUSTOM' as any,
          type: 'COMMITMENT',
        }),
      ).rejects.toThrow(BadRequestException);
    });

    it('returns the configured opening hour on a later Monday', async () => {
      // In NSW/Sydney, daylight saving ends on the first Sunday in April (e.g. 2027-04-04).
      // Monday 2027-04-12 is in standard time (AEST UTC+10).
      // Working hours are configured for Monday 09:00-17:00.
      const aprilAvailability = await availabilityService.getAvailability(
        serviceAId,
        '2027-04-12',
        'Australia/Sydney',
      );
      const aprilSlots = aprilAvailability.availableSlots.map(
        (s) => s.startTime,
      );
      // Working hours local slots: 09:00 to 16:00
      expect(aprilSlots).toContain('09:00');
      expect(aprilSlots).toContain('10:00');
      expect(aprilSlots).toContain('15:00');
    });
  });

  describe('Priority 2: Concurrent Race Condition Protection', () => {
    it('should serialize concurrent offline booking and time-off block creation for the same staff', async () => {
      // Monday is inside this fixture professional's configured working hours.
      const raceSlotStart = '2026-10-12T09:00:00.000Z';
      const raceSlotEnd = '2026-10-12T10:00:00.000Z';

      // Launch both simultaneously: an offline appointment and a time-off block for the exact same staff member and time slot
      const promises = [
        appointmentsService.createOfflineAppointment(
          { organizationId: orgAId, userId: managerAId },
          {
            branchId: branchAId,
            serviceId: serviceAId,
            staffId: staffAId,
            startTime: raceSlotStart,
            endTime: raceSlotEnd,
            customerName: 'Racer Walkin',
          },
        ),
        appointmentsService.createTimeOffBlock(
          { organizationId: orgAId, userId: managerAId },
          {
            staffId: staffAId,
            startTime: raceSlotStart,
            endTime: raceSlotEnd,
            type: 'OFFLINE_WORK',
            reason: 'Scheduled maintenance block',
          },
        ),
      ];

      const results = await Promise.allSettled(promises);
      const successful = results.filter((r) => r.status === 'fulfilled');
      const failed = results.filter((r) => r.status === 'rejected');

      // Exactly one operation may persist. The loser must observe the winner
      // after acquiring the same staff schedule lock.
      expect(successful.length).toBe(1);
      expect(failed.length).toBe(1);

      const [bookingResult, leaveResult] = results;
      const failureReason: unknown = failed[0].reason;
      expect(failureReason).toBeInstanceOf(BadRequestException);
      if (!(failureReason instanceof BadRequestException)) {
        throw new Error(
          'Schedule race did not reject with a BadRequestException',
        );
      }
      expect(failureReason.message).toMatch(
        /conflicting appointment|not eligible or available/i,
      );

      const interval = {
        startTime: new Date(raceSlotStart),
        endTime: new Date(raceSlotEnd),
      };
      if (bookingResult.status === 'fulfilled') {
        expect(leaveResult.status).toBe('rejected');
        expect(
          await prisma.appointment.findFirst({
            where: {
              organizationId: orgAId,
              branchId: branchAId,
              staffId: staffAId,
              ...interval,
              status: 'CONFIRMED',
            },
          }),
        ).not.toBeNull();
        expect(
          await prisma.staffTimeOff.count({
            where: { organizationId: orgAId, staffId: staffAId, ...interval },
          }),
        ).toBe(0);
      } else {
        expect(leaveResult.status).toBe('fulfilled');
        expect(
          await prisma.staffTimeOff.findFirst({
            where: { organizationId: orgAId, staffId: staffAId, ...interval },
          }),
        ).not.toBeNull();
        expect(
          await prisma.appointment.count({
            where: {
              organizationId: orgAId,
              branchId: branchAId,
              staffId: staffAId,
              ...interval,
            },
          }),
        ).toBe(0);
      }
    });
  });
});
