import { randomUUID } from 'node:crypto';
import { lockAppointmentSchedule } from '../src/modules/appointments/services/appointment-reminder-lock';
import { AppointmentReminderService } from '../src/modules/appointments/services/appointment-reminder.service';
import { NotificationOutboxService } from '../src/modules/notifications/services/notification-outbox.service';
import { EmailService } from '../src/modules/email/email.service';
import {
  APPOINTMENT_EMAIL_QUEUE_NAME,
  EMAIL_JOB_NAME,
  EmailEvent,
} from '../src/modules/email/constants/email.constants';
import { EmailLogService } from '../src/modules/email/services/email-log.service';
import { EmailTemplateService } from '../src/modules/email/services/email-template.service';
import { NodemailerProvider } from '../src/modules/email/providers/nodemailer.provider';
import { WhatsAppService } from '../src/modules/whatsapp/whatsapp.service';
import { Msg91Provider } from '../src/modules/whatsapp/providers/msg91.provider';
import { WhatsAppLogService } from '../src/modules/whatsapp/services/whatsapp-log.service';
import { WhatsAppTemplateService } from '../src/modules/whatsapp/services/whatsapp-template.service';
import { APPOINTMENT_WHATSAPP_QUEUE_NAME, WhatsAppEvent, WhatsAppTemplateStatus } from '../src/modules/whatsapp/constants/whatsapp.constants';
import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import { AppointmentEmailService } from '../src/modules/appointments/services/appointment-email.service';
import { AppointmentWhatsAppService } from '../src/modules/appointments/services/appointment-whatsapp.service';
import { NotificationsService } from '../src/modules/notifications/notifications.service';
import { PrismaModule } from '../src/modules/prisma/prisma.module';
import { PrismaService } from '../src/modules/prisma/prisma.service';
import { AppointmentsService } from '../src/modules/appointments/services/appointments.service';
import { AvailabilityService } from '../src/modules/appointments/services/availability.service';
import {
  BusinessCategory,
  OrgType,
  AppointmentStatus,
  UserRole,
  Prisma,
} from '@prisma/client';

describe('Appointments & Availability (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let appointmentsService: AppointmentsService;
  let availabilityService: AvailabilityService;

  let testOrgId: string;
  let testBranchId: string;
  let testServiceId: string;
  let testStaffId: string;
  let staffUserId: string;
  let testCustomerId: string;
  let testManagerId: string;

  beforeAll(async () => {
    jest.useFakeTimers({
      now: new Date('2027-03-01T00:00:00Z'),
      doNotFake: [
        'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval',
        'setImmediate', 'clearImmediate', 'nextTick', 'queueMicrotask', 'hrtime', 'performance',
      ],
    });
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [PrismaModule],
      providers: [
        AppointmentsService,
        AvailabilityService,
        { provide: NotificationsService, useValue: { createNotification: jest.fn().mockResolvedValue(undefined) } },
        { provide: AppointmentEmailService, useValue: {} },
        {
          provide: AppointmentWhatsAppService,
          useValue: {
            notifyAppointmentRequestReceived: jest.fn().mockResolvedValue(undefined),
            notifyBookingRequestReceived: jest.fn().mockResolvedValue(undefined),
            notifyProviderNewAppointment: jest.fn().mockResolvedValue(undefined),
            notifyAppointmentConfirmed: jest.fn().mockResolvedValue(undefined),
            notifyAppointmentCancelled: jest.fn().mockResolvedValue(undefined),
            notifyAppointmentRescheduled: jest.fn().mockResolvedValue(undefined),
          },
        },
      ],
    }).compile();

    app = moduleFixture.createNestApplication();
    await app.init();

    prisma = app.get<PrismaService>(PrismaService);
    appointmentsService = app.get<AppointmentsService>(AppointmentsService);
    availabilityService = app.get<AvailabilityService>(AvailabilityService);

    // 1. Setup Test Data
    const uniqueSuffix = randomUUID();

    const org = await prisma.organization.create({
      data: {
        name: `Test Org ${uniqueSuffix}`,
        type: OrgType.RETAIL,
        businessCategory: BusinessCategory.MECHANICS,
        timezone: 'UTC',
      },
    });
    testOrgId = org.id;

    const branch = await prisma.retailBranch.create({
      data: {
        name: `Test Branch ${uniqueSuffix}`,
        organizationId: testOrgId,
      },
    });
    testBranchId = branch.id;

    const manager = await prisma.user.create({
      data: {
        email: `manager_${uniqueSuffix}@test.com`,
        firstName: 'Test',
        lastName: 'Manager',
        role: UserRole.ORG_STAFF,
        accountStatus: 'ACTIVE',
        password: 'hash',
        orgStaffRoles: {
          create: { organizationId: testOrgId, role: UserRole.ADMIN },
        },
      },
    });
    testManagerId = manager.id;

    const staffUser = await prisma.user.create({
      data: {
        email: `staff_${uniqueSuffix}@test.com`,
        firstName: 'Test',
        lastName: 'Staff',
        role: UserRole.ORG_STAFF,
        accountStatus: 'ACTIVE',
        password: 'hash',
        orgStaffRoles: {
          create: {
            organizationId: testOrgId,
            role: UserRole.ORG_STAFF,
            retailBranchId: testBranchId,
          },
        },
      },
      include: { orgStaffRoles: true },
    });
    testStaffId = staffUser.orgStaffRoles[0].id; // OrgStaff ID instead of User ID
    staffUserId = staffUser.id;

    const customer = await prisma.user.create({
      data: {
        email: `customer_${uniqueSuffix}@test.com`,
        firstName: 'Test',
        lastName: 'Customer',
        role: UserRole.STUDENT,
        password: 'hash',
      },
    });
    testCustomerId = customer.id;

    const service = await prisma.businessService.create({
      data: {
        name: 'Oil Change',
        organizationId: testOrgId,
        branchId: testBranchId,
        durationMins: 60,
        price: 50,
        currency: 'USD',
        bufferBeforeMins: 0,
        bufferAfterMins: 0,
      },
    });
    testServiceId = service.id;

    await prisma.staffServiceAssignment.create({
      data: {
        staffId: testStaffId,
        serviceId: testServiceId,
      },
    });

    await prisma.staffWorkingHours.create({
      data: {
        staffId: testStaffId,
        dayOfWeek: 1, // Monday
        startTime: '09:00',
        endTime: '17:00',
      },
    });
  });

  afterAll(async () => {
    jest.useRealTimers();
    // Cleanup
    await prisma.appointmentStatusHistory.deleteMany({
      where: { appointment: { organizationId: testOrgId } },
    });
    await prisma.appointment.deleteMany({
      where: { organizationId: testOrgId },
    });
    await prisma.staffWorkingHours.deleteMany({
      where: { staffId: testStaffId },
    });
    await prisma.staffServiceAssignment.deleteMany({
      where: { serviceId: testServiceId },
    });
    await prisma.businessService.deleteMany({ where: { id: testServiceId } });
    await prisma.orgStaff.deleteMany({ where: { organizationId: testOrgId } });
    await prisma.user.deleteMany({
      where: {
        id: {
          in: [testManagerId, staffUserId, testCustomerId].filter(Boolean),
        },
      },
    });
    await prisma.retailBranch.deleteMany({ where: { id: testBranchId } });
    await prisma.organization.deleteMany({ where: { id: testOrgId } });

    await app.close();
  });

  describe('AvailabilityService', () => {
    it('should calculate available slots based on staff working hours', async () => {
      // Assuming 2027-03-15 is a Monday
      const res = await availabilityService.getAvailability(
        testServiceId,
        '2027-03-15',
        'UTC',
      );
      expect(res.availableSlots.length).toBe(8); // 9am to 5pm, 60 min slots = 8 slots
      expect(res.availableSlots[0].startTime).toBe('09:00');
      expect(res.availableSlots[7].endTime).toBe('17:00');
    });
  });

  function seedPendingAppointment(data: Pick<Prisma.AppointmentUncheckedCreateInput,
    'customerId' | 'branchId' | 'serviceId' | 'startTime' | 'endTime' | 'timezone'
  >) {
    return prisma.appointment.create({
      data: {
        ...data,
        organizationId: testOrgId,
        serviceName: 'Approval fixture',
        durationMins: (new Date(data.endTime).getTime() - new Date(data.startTime).getTime()) / 60000,
      },
    });
  }

  it('detects overlapping appointments when the PostgreSQL session timezone is not UTC', async () => {
    const startTime = new Date('2027-03-15T09:00:00Z');
    const endTime = new Date('2027-03-15T10:00:00Z');
    const pending = await seedPendingAppointment({ customerId: testCustomerId, branchId: testBranchId, serviceId: testServiceId, startTime, endTime, timezone: 'UTC' });
    try {
      const result = await prisma.$transaction(async tx => {
        await tx.$executeRaw`SELECT set_config('TimeZone', 'Asia/Calcutta', true)`;
        return availabilityService.validateBookingSlot(tx, { branchId: testBranchId, serviceId: testServiceId, startTime, endTime, timezone: 'UTC' });
      });
      expect(result.isAvailable).toBe(false);
    } finally {
      await prisma.appointment.delete({ where: { id: pending.id } });
    }
  });

  describe('Concurrency & Locking Protocol', () => {
    it('should prevent double booking via concurrent submissions', async () => {
      const startTime = new Date('2027-03-15T09:00:00Z');
      const endTime = new Date('2027-03-15T10:00:00Z');

      // Attempt 3 concurrent bookings for a slot that only has 1 staff member
      const promises = [
        appointmentsService.createPendingAppointment({
          customerId: testCustomerId,
          branchId: testBranchId,
          serviceId: testServiceId,
          startTime,
          endTime,
          timezone: 'UTC',
        }),
        appointmentsService.createPendingAppointment({
          customerId: testCustomerId,
          branchId: testBranchId,
          serviceId: testServiceId,
          startTime,
          endTime,
          timezone: 'UTC',
        }),
        appointmentsService.createPendingAppointment({
          customerId: testCustomerId,
          branchId: testBranchId,
          serviceId: testServiceId,
          startTime,
          endTime,
          timezone: 'UTC',
        }),
      ];

      const results = await Promise.allSettled(promises);
      const successful = results.filter((r) => r.status === 'fulfilled');
      const failed = results.filter((r) => r.status === 'rejected');

      // Only 1 should succeed due to pg_advisory_xact_lock protecting capacity counts
      expect(successful.length).toBe(1);
      expect(failed.length).toBe(2);

      const errorMsg = failed[0].reason.message;
      expect(errorMsg).toContain(
        'Time slot is no longer available (overbooked by pending requests)',
      );
      const createdIds = successful.map((result) => result.status === 'fulfilled' ? result.value.id : '');
      await prisma.appointmentStatusHistory.deleteMany({ where: { appointmentId: { in: createdIds } } });
      await prisma.appointment.deleteMany({ where: { id: { in: createdIds } } });
    });

    it('should prevent concurrent approvals for overlapping slots for the same staff', async () => {
      // We need to create a second service and assign the same staff
      const service2 = await prisma.businessService.create({
        data: {
          name: 'Tire Rotation',
          organizationId: testOrgId,
          branchId: testBranchId,
          durationMins: 60,
          price: 40,
          currency: 'USD',
          bufferBeforeMins: 0,
          bufferAfterMins: 0,
        },
      });
      await prisma.staffServiceAssignment.create({
        data: { staffId: testStaffId, serviceId: service2.id },
      });

      const startTime = new Date('2027-03-15T10:00:00Z');
      const endTime = new Date('2027-03-15T11:00:00Z');

      // Create two pending requests for different services at the same time
      const appt1 = await appointmentsService.createPendingAppointment({
        customerId: testCustomerId,
        branchId: testBranchId,
        serviceId: testServiceId,
        startTime,
        endTime,
        timezone: 'UTC',
      });
      const appt2 = await seedPendingAppointment({
        customerId: testCustomerId,
        branchId: testBranchId,
        serviceId: service2.id,
        startTime,
        endTime,
        timezone: 'UTC',
      });

      // Attempt concurrent approval
      const promises = [
        appointmentsService.approveAppointment(
          appt1.id,
          { organizationId: testOrgId, userId: testManagerId },
          testStaffId,
        ),
        appointmentsService.approveAppointment(
          appt2.id,
          { organizationId: testOrgId, userId: testManagerId },
          testStaffId,
        ),
      ];

      const results = await Promise.allSettled(promises);
      const successful = results.filter((r) => r.status === 'fulfilled');
      const failed = results.filter((r) => r.status === 'rejected');

      // Only 1 approval should succeed
      expect(successful.length).toBe(1);
      expect(failed.length).toBe(1);

      const errorMsg = failed[0].reason.message;
      expect(errorMsg).toContain('Staff member is not available');

      // These fixtures are used only for this concurrency assertion.
      await prisma.appointmentStatusHistory.deleteMany({
        where: { appointmentId: { in: [appt1.id, appt2.id] } },
      });
      await prisma.notificationOutbox.deleteMany({ where: { aggregateId: { in: [appt1.id, appt2.id] } } });
      await prisma.appointment.deleteMany({
        where: { id: { in: [appt1.id, appt2.id] } },
      });
      await prisma.staffServiceAssignment.deleteMany({
        where: { serviceId: service2.id },
      });
      await prisma.businessService.delete({ where: { id: service2.id } });
    });
  });

  describe('Business Logic & Validations', () => {
    let testApptId: string;

    beforeEach(async () => {
      const startTime = new Date('2027-03-15T14:00:00Z');
      const endTime = new Date('2027-03-15T15:00:00Z');
      const appt = await appointmentsService.createPendingAppointment({
        customerId: testCustomerId,
        branchId: testBranchId,
        serviceId: testServiceId,
        startTime,
        endTime,
        timezone: 'UTC',
      });
      testApptId = appt.id;
    });

    afterEach(async () => {
      await prisma.appointmentStatusHistory.deleteMany({
        where: { appointmentId: testApptId },
      });
      await prisma.appointment.delete({ where: { id: testApptId } });
    });

    it('should prevent assigning unqualified staff to an appointment', async () => {
      // Unqualified staff (random UUID)
      await expect(
        appointmentsService.approveAppointment(
          testApptId,
          { organizationId: testOrgId, userId: testManagerId },
          '123e4567-e89b-12d3-a456-426614174000',
        ),
      ).rejects.toThrow('Staff member is not qualified');
    });

    it('should handle rejection and correctly free up the slot for others', async () => {
      await appointmentsService.rejectAppointment(
        testApptId,
        { organizationId: testOrgId, userId: testManagerId },
        'Too busy',
      );

      const appt = await prisma.appointment.findUnique({
        where: { id: testApptId },
      });
      expect(appt?.status).toBe(AppointmentStatus.REJECTED);
      expect(appt?.rejectionReason).toBe('Too busy');

      // The slot should now be available again for a new booking
      const startTime = new Date('2027-03-15T14:00:00Z');
      const endTime = new Date('2027-03-15T15:00:00Z');
      const newAppt = await appointmentsService.createPendingAppointment({
        customerId: testCustomerId,
        branchId: testBranchId,
        serviceId: testServiceId,
        startTime,
        endTime,
        timezone: 'UTC',
      });
      expect(newAppt).toBeDefined();

      // Clean up the newly created one
      await prisma.appointmentStatusHistory.deleteMany({
        where: { appointmentId: newAppt.id },
      });
      await prisma.appointment.delete({ where: { id: newAppt.id } });
    });

    it('should prevent invalid status transition (e.g. cancelling an already cancelled appt)', async () => {
      await appointmentsService.cancelCustomerAppointment(
        testApptId,
        testCustomerId,
        'Changed mind',
      );

      await expect(
        appointmentsService.cancelCustomerAppointment(
          testApptId,
          testCustomerId,
          'Changed mind again',
        ),
      ).rejects.toThrow('Invalid status transition');
    });

    it('should prevent cross-tenant management', async () => {
      await expect(
        appointmentsService.rejectAppointment(
          testApptId,
          { organizationId: 'fake-org-id', userId: testManagerId },
          'Reason',
        ),
      ).rejects.toThrow('Cannot manage this appointment');
    });
  });

  describe('Rescheduling', () => {
    const time = (hhmm: string) => new Date('2027-03-15T' + hhmm + ':00Z');
    const scope = () => ({ kind: 'business' as const, organizationId: testOrgId, userId: testManagerId });
    let appointmentId: string;
    const extraAppointments: string[] = [];
    const move = (start: Date, end: Date) => appointmentsService.rescheduleAppointment({
      appointmentId, actor: scope(), newStartTime: start, newEndTime: end,
    });

    beforeEach(async () => {
      const pending = await seedPendingAppointment({
        customerId: testCustomerId,
        branchId: testBranchId,
        serviceId: testServiceId,
        startTime: time('09:00'),
        endTime: time('10:00'),
        timezone: 'UTC',
      });
      appointmentId = pending.id;
    });

    afterEach(async () => {
      await prisma.retailBranch.update({
        where: { id: testBranchId }, data: { operatingHours: Prisma.DbNull },
      });
      await prisma.staffTimeOff.deleteMany({ where: { organizationId: testOrgId } });
      const ids = [appointmentId, ...extraAppointments.splice(0)];
      await prisma.appointmentStatusHistory.deleteMany({ where: { appointmentId: { in: ids } } });
      await prisma.appointment.deleteMany({ where: { organizationId: testOrgId, id: { in: ids } } });
    });

    it.each([
      ['invalid', new Date(NaN), time('13:00')],
      ['reversed', time('13:00'), time('12:00')],
      ['past', new Date('2026-09-28T09:00Z'), new Date('2026-09-28T10:00Z')],
      ['wrong duration', time('12:00'), time('12:30')],
    ])('rejects a %s interval with no writes', async (_name, start, end) => {
      await expect(move(start, end)).rejects.toThrow();
      expect(await prisma.appointment.findUniqueOrThrow({
        where: { id: appointmentId }, include: { statusHistory: true, reminders: true },
      })).toMatchObject({ startTime: time('09:00'), statusHistory: [], reminders: [] });
      expect(await prisma.notificationOutbox.count({ where: { aggregateId: appointmentId } })).toBe(0);
    });

    it('excludes the appointment from its own capacity and keeps pending status', async () => {
      await expect(move(time('09:00'), time('10:00'))).resolves.toMatchObject({
        id: appointmentId, status: AppointmentStatus.PENDING_APPROVAL,
      });
      await expect(move(time('10:00'), time('11:00'))).resolves.toMatchObject({
        status: AppointmentStatus.PENDING_APPROVAL, staffId: null, startTime: time('10:00'),
      });
    });

    it.each([
      [{ dayOfWeek: 1, isOpen: false }],
      [{ dayOfWeek: 1, isOpen: true, periods: [
        { openTime: '09:00', closeTime: '12:00' },
        { openTime: '14:00', closeTime: '17:00' },
      ] }],
    ])('rejects moves into a branch closure or a split-shift break', async (hours) => {
      await prisma.retailBranch.update({
        where: { id: testBranchId }, data: { operatingHours: [hours] },
      });
      await expect(move(time('12:00'), time('13:00'))).rejects.toThrow(/closed|hours/);
    });

    it.each(['NONE', 'WEEKLY'] as const)('rejects %s time off', async (recurrence) => {
      const previousWeek = recurrence === 'WEEKLY' ? 7 * 86400000 : 0;
      await prisma.staffTimeOff.create({ data: {
        organizationId: testOrgId, staffId: testStaffId, timezone: 'UTC', recurrence,
        startTime: new Date(time('10:00').getTime() - previousWeek),
        endTime: new Date(time('11:00').getTime() - previousWeek),
      } });
      await expect(move(time('10:00'), time('11:00'))).rejects.toThrow(/unavailable|occupied/);
    });

    it('rejects exhausted pending capacity and a confirmed staff conflict, then allows adjacency', async () => {
      const actor = scope();
      const other = await seedPendingAppointment({
        customerId: testCustomerId, branchId: testBranchId, serviceId: testServiceId,
        startTime: time('10:00'), endTime: time('11:00'), timezone: 'UTC',
      });
      extraAppointments.push(other.id);
      await expect(move(time('10:00'), time('11:00'))).rejects.toThrow(/overbooked/);
      await appointmentsService.approveAppointment(appointmentId, actor, testStaffId);
      await appointmentsService.approveAppointment(other.id, actor, testStaffId);
      await expect(move(time('10:00'), time('11:00'))).rejects.toThrow(/professional/);
      expect(await prisma.appointmentReminder.count({
        where: { appointmentId, status: 'SCHEDULED' },
      })).toBe(4);
      await expect(move(time('11:00'), time('12:00'))).resolves.toMatchObject({
        startTime: time('11:00'), staffId: testStaffId, status: AppointmentStatus.CONFIRMED,
      });
    });

    async function waitForReminderClaim(getWorkerError?: () => unknown): Promise<void> {
      const key = 'appointment:' + appointmentId;
      for (let attempt = 0; attempt < 100; attempt++) {
        const [row] = await prisma.$queryRaw<Array<{ waiting: boolean }>>`
          SELECT EXISTS (
            SELECT FROM pg_locks
            WHERE locktype = 'advisory' AND NOT granted AND objsubid = 1
              AND objid::bigint = (hashtext(${key})::bigint & 4294967295)
          ) AS waiting
        `;
        if (row.waiting) return;
        await new Promise<void>((resolve) => setTimeout(resolve, 20));
      }
      const locks = await prisma.$queryRaw<Array<Record<string, unknown>>>`
        SELECT l.pid, l.granted, l.classid::bigint AS classid, l.objid::bigint AS objid,
               l.objsubid, l.mode, a.state, a.wait_event_type, a.wait_event, a.query
        FROM pg_locks l
        LEFT JOIN pg_stat_activity a ON a.pid = l.pid
        WHERE l.locktype = 'advisory'
      `;
      const sessions = await prisma.$queryRaw<Array<Record<string, unknown>>>`
        SELECT pid, state, wait_event_type, wait_event, query FROM pg_stat_activity
        WHERE datname = current_database() AND pid <> pg_backend_pid()
      `;
      const workerState = getWorkerError?.();
      throw new Error(`Reminder worker did not wait for the appointment schedule lock; workerState=${workerState instanceof Error ? workerState.stack : JSON.stringify(workerState)}; expected hash=${String((await prisma.$queryRaw<Array<{ key: bigint }>>`SELECT hashtext(${'appointment:' + appointmentId})::bigint AS key`)[0].key)}; locks=${JSON.stringify(locks, (_key, value) => typeof value === 'bigint' ? value.toString() : value)}; sessions=${JSON.stringify(sessions)}`);
    }

    function createOutboxEmailHarness() {
      const emailQueue = {
        add: jest.fn().mockResolvedValue({ id: 'general-job' }),
      };
      const appointmentEmailQueue = {
        add: jest.fn().mockResolvedValue({ id: 'appt-job' }),
      };
      const emailService = new EmailService(
        prisma,
        new EmailTemplateService(),
        new EmailLogService(prisma),
        new NodemailerProvider(),
        emailQueue as any,
        appointmentEmailQueue as any,
      );
      const sendEmailAsyncSpy = jest.spyOn(emailService, 'sendEmailAsync');
      const outbox = new NotificationOutboxService(
        prisma,
        emailService,
        { canSendToUser: jest.fn().mockResolvedValue(false) } as any,
      );
      return {
        outbox,
        emailService,
        sendEmailAsyncSpy,
        emailQueue,
        appointmentEmailQueue,
      };
    }

    it('claims due outbox rows using the PostgreSQL clock and leaves future rows pending', async () => {
      const [{ databaseNow }] = await prisma.$queryRaw<Array<{ databaseNow: Date }>>`
        SELECT (NOW() AT TIME ZONE 'UTC') AS "databaseNow"
      `;
      const due = await prisma.notificationOutbox.create({
        data: {
          aggregateId: appointmentId,
          eventType: 'APPOINTMENT_REMINDER_1H',
          scheduledFor: new Date(databaseNow.getTime() - 60_000),
          payload: { appointmentId, fixture: randomUUID() },
        },
      });
      const future = await prisma.notificationOutbox.create({
        data: {
          aggregateId: appointmentId,
          eventType: 'APPOINTMENT_REMINDER_1H',
          scheduledFor: new Date(databaseNow.getTime() + 60_000),
          payload: { appointmentId, fixture: randomUUID() },
        },
      });
      const { outbox } = createOutboxEmailHarness();
      try {
        // Jest's frozen March 2027 clock is ahead of this disposable database's
        // December 2026 clock. Eligibility must use one authoritative clock.
        expect(Date.now()).toBeGreaterThan(databaseNow.getTime() + 60_000);
        const claims = await outbox.claimBatch(250);
        const dueClaim = claims.find(({ id }) => id === due.id);
        expect(dueClaim).toBeDefined();
        expect(claims.some(({ id }) => id === future.id)).toBe(false);
        expect(await prisma.notificationOutbox.findUniqueOrThrow({ where: { id: due.id } }))
          .toMatchObject({ status: 'PROCESSING', lockedBy: dueClaim?.claimId });
        expect(await prisma.notificationOutbox.findUniqueOrThrow({ where: { id: future.id } }))
          .toMatchObject({ status: 'PENDING' });
      } finally {
        await prisma.notificationOutbox.deleteMany({ where: { id: { in: [due.id, future.id] } } });
      }
    });

    it.each(['CANCELLED', 'rescheduled'] as const)(
      'suppresses outbox email enqueue if %s wins an in-progress schedule transaction',
      async (change) => {
        await appointmentsService.approveAppointment(appointmentId, scope(), testStaffId);
        const reminderWorker = new AppointmentReminderService(prisma);
        const {
          outbox,
          sendEmailAsyncSpy,
          emailQueue,
          appointmentEmailQueue,
        } = createOutboxEmailHarness();
        try {
          jest.setSystemTime(time('08:00'));
          await reminderWorker.processDueReminders();
          const claim = (await outbox.claimBatch(250)).find(({ aggregateId, eventType }) =>
            aggregateId === appointmentId && eventType === 'APPOINTMENT_REMINDER_1H');
          if (!claim) throw new Error('Missing reminder claim');

          let sending: Promise<void> | undefined;
          await prisma.$transaction(async (tx) => {
            await lockAppointmentSchedule(tx, appointmentId);
            sending = outbox['processSingleOutboxItem'](claim);
            await waitForReminderClaim();
            await tx.appointment.update({
              where: { id: appointmentId },
              data: change === 'CANCELLED'
                ? { status: 'CANCELLED' }
                : { startTime: time('11:00'), endTime: time('12:00'), scheduleVersion: 2 },
            });
          });
          await sending;
          expect(sendEmailAsyncSpy).not.toHaveBeenCalled();
          expect(appointmentEmailQueue.add).not.toHaveBeenCalled();
          expect(emailQueue.add).not.toHaveBeenCalled();
          expect(await prisma.notificationDelivery.count({
            where: { channel: 'EMAIL', notification: { metadata: { path: ['appointmentId'], equals: appointmentId } } },
          })).toBe(0);
        } finally {
          jest.setSystemTime(new Date('2027-03-01T00:00:00Z'));
        }
      },
    );

    it('dispatches the current schedule once and suppresses queued obsolete reminders', async () => {
      const actor = scope();
      const approved = await appointmentsService.approveAppointment(appointmentId, actor, testStaffId);
      expect(approved.scheduleVersion).toBe(1);
      const firstWorker = new AppointmentReminderService(prisma);
      const secondWorker = new AppointmentReminderService(prisma);
      const {
        outbox,
        sendEmailAsyncSpy,
        emailQueue,
        appointmentEmailQueue,
      } = createOutboxEmailHarness();
      const eventRows = () => prisma.notificationOutbox.findMany({
        where: { aggregateId: appointmentId, eventType: 'APPOINTMENT_REMINDER_1H' },
        orderBy: { createdAt: 'asc' },
      });

      try {
        jest.setSystemTime(time('08:00'));
        const claims = await Promise.all([firstWorker.processDueReminders(), secondWorker.processDueReminders()]);
        expect(claims.reduce((count, result) => count + result.sent, 0)).toBe(2);
        const original = (await eventRows())[0];
        const [{ databaseNow }] = await prisma.$queryRaw<Array<{ databaseNow: Date }>>`
          SELECT (NOW() AT TIME ZONE 'UTC') AS "databaseNow"
        `;
        expect(Math.abs(original.scheduledFor.getTime() - databaseNow.getTime())).toBeLessThan(10_000);
        const duplicate = await prisma.notificationOutbox.create({
          data: {
            aggregateId: original.aggregateId,
            eventType: original.eventType,
            payload: original.payload as Prisma.InputJsonValue,
            scheduledFor: original.scheduledFor,
          },
        });
        const initialClaims = (await outbox.claimBatch(250)).filter(({ aggregateId, eventType }) =>
          aggregateId === appointmentId && eventType === 'APPOINTMENT_REMINDER_1H');
        const duplicateClaim = initialClaims.find(({ id }) => id === duplicate.id);
        const deliverable = initialClaims.find(({ id }) => id === original.id);
        const staleAfterMove = initialClaims.find(({ id }) => id !== original.id && id !== duplicate.id);
        expect(duplicateClaim).toBeDefined();
        if (!duplicateClaim || !deliverable || !staleAfterMove) throw new Error('Missing reminder claim');

        let signalStarted!: () => void;
        let releaseProvider!: () => void;
        const started = new Promise<void>((resolve) => { signalStarted = resolve; });
        const release = new Promise<void>((resolve) => { releaseProvider = resolve; });
        appointmentEmailQueue.add.mockImplementationOnce(async () => {
          signalStarted();
          await release;
          return { id: 'appt-job-1' };
        });
        const sending = outbox['processSingleOutboxItem'](deliverable);
        await started;
        try {
          await outbox['processSingleOutboxItem'](duplicateClaim);
          const deliveriesAfterDuplicate = await prisma.notificationDelivery.findMany({
            where: {
              channel: 'EMAIL',
              notification: { metadata: { path: ['appointmentId'], equals: appointmentId } },
            },
          });
          expect(deliveriesAfterDuplicate).toHaveLength(1);
          const firstDelivery = deliveriesAfterDuplicate[0];
          expect(firstDelivery.status).toBe('QUEUED');
          expect(firstDelivery.queueName).toBe(APPOINTMENT_EMAIL_QUEUE_NAME);
          expect(firstDelivery.bullJobId).toBe(`appointment_email_${firstDelivery.id}`);
          expect(sendEmailAsyncSpy).toHaveBeenCalledWith(
            expect.objectContaining({
              event: expect.stringMatching(/APPOINTMENT_REMINDER/),
              relatedEntityId: appointmentId,
              notificationDeliveryId: firstDelivery.id,
              idempotencyKey: `appointment_email_${firstDelivery.id}`,
              appointmentReminder: expect.objectContaining({
                scheduleVersion: 1,
              }),
            }),
          );
          expect(appointmentEmailQueue.add).toHaveBeenCalledWith(
            EMAIL_JOB_NAME,
            expect.objectContaining({
              options: expect.objectContaining({
                notificationDeliveryId: firstDelivery.id,
                relatedEntityId: appointmentId,
              }),
            }),
            expect.objectContaining({
              jobId: `appointment_email_${firstDelivery.id}`,
            }),
          );
          expect(emailQueue.add).not.toHaveBeenCalled();

          // A queue enqueue in progress must not block the schedule transaction.
          const moved = await move(time('11:00'), time('12:00'));
          expect(moved.scheduleVersion).toBe(2);
        } finally {
          releaseProvider();
          await sending;
        }
        const enqueueCountAfterMove = appointmentEmailQueue.add.mock.calls.length;
        await prisma.notificationOutbox.update({
          where: { id: staleAfterMove.id },
          data: { lockedAt: new Date('2000-01-01T00:00:00Z') },
        });
        await outbox.recoverStaleProcessing();
        const reclaimed = (await outbox.claimBatch(250)).find(({ id }) => id === staleAfterMove.id);
        if (!reclaimed) throw new Error('Reminder claim was not recovered');
        await outbox['processSingleOutboxItem'](staleAfterMove);
        expect(await prisma.notificationOutbox.findUnique({ where: { id: staleAfterMove.id } }))
          .toMatchObject({ status: 'PROCESSING', lockedBy: reclaimed.claimId });
        await outbox['processSingleOutboxItem'](reclaimed);
        expect(appointmentEmailQueue.add).toHaveBeenCalledTimes(enqueueCountAfterMove);
        expect(await prisma.notificationOutbox.findUnique({ where: { id: staleAfterMove.id } }))
          .toMatchObject({ status: 'PROCESSED', errorMessage: 'Appointment reminder is no longer current' });

        jest.setSystemTime(time('10:00'));
        expect((await firstWorker.processDueReminders()).sent).toBe(2);
        const currentRows = (await outbox.claimBatch(250)).filter(({ aggregateId, eventType }) =>
          aggregateId === appointmentId && eventType === 'APPOINTMENT_REMINDER_1H');
        expect(currentRows).toHaveLength(2);
        await outbox['processSingleOutboxItem'](currentRows[0]);
        expect(appointmentEmailQueue.add).toHaveBeenCalledTimes(enqueueCountAfterMove + 1);
        const latestDeliveries = await prisma.notificationDelivery.findMany({
          where: {
            channel: 'EMAIL',
            notification: { metadata: { path: ['appointmentId'], equals: appointmentId } },
          },
          orderBy: { createdAt: 'asc' },
        });
        expect(latestDeliveries).toHaveLength(2);
        const secondDelivery = latestDeliveries[1];
        expect(secondDelivery.queueName).toBe(APPOINTMENT_EMAIL_QUEUE_NAME);
        expect(secondDelivery.bullJobId).toBe(`appointment_email_${secondDelivery.id}`);
        expect(appointmentEmailQueue.add).toHaveBeenLastCalledWith(
          EMAIL_JOB_NAME,
          expect.objectContaining({
            options: expect.objectContaining({
              event: expect.any(String),
              notificationDeliveryId: secondDelivery.id,
              relatedEntityId: appointmentId,
              appointmentReminder: expect.objectContaining({
                scheduleVersion: 2,
              }),
            }),
          }),
          expect.objectContaining({
            jobId: `appointment_email_${secondDelivery.id}`,
          }),
        );
        await appointmentsService.cancelCustomerAppointment(appointmentId, testCustomerId, 'No longer needed');
        await outbox['processSingleOutboxItem'](currentRows[1]);
        expect(appointmentEmailQueue.add).toHaveBeenCalledTimes(enqueueCountAfterMove + 1);
        expect(emailQueue.add).not.toHaveBeenCalled();
        expect(await prisma.appointmentReminder.count({
          where: { appointmentId, status: 'SCHEDULED' },
        })).toBe(0);
      } finally {
        jest.setSystemTime(new Date('2027-03-01T00:00:00Z'));
      }
    });

    it('checks WhatsApp schedule versions and claims delivery once with real database rows', async () => {
      await appointmentsService.approveAppointment(appointmentId, scope(), testStaffId);
      const customerBefore = await prisma.user.findUniqueOrThrow({
        where: { id: testCustomerId }, select: { phone: true, countryCode: true },
      });
      await prisma.user.update({
        where: { id: testCustomerId }, data: { phone: '0412345678', countryCode: '+61' },
      });
      const event = WhatsAppEvent.APPOINTMENT_REMINDER;
      const sendTemplateMessage = jest.fn().mockResolvedValue({ success: true, messageId: 'fixture-msg' });
      const messaging = new WhatsAppService(
        prisma,
        {
          normalizePhoneNumber: () => ({ normalized: '61412345678', isValid: true }),
          sendTemplateMessage,
        } as unknown as Msg91Provider,
        {
          getTemplate: () => ({ status: WhatsAppTemplateStatus.APPROVED }),
          validateVariables: () => ({ isValid: true }),
          formatComponents: () => [],
        } as unknown as WhatsAppTemplateService,
        new WhatsAppLogService(prisma),
      );

      const job = async (scheduleVersion: number) => {
        const log = await prisma.whatsAppNotificationLog.create({
          data: {
            eventType: event,
            recipient: '0412345678',
            templateId: 'appointment-reminder',
            status: 'QUEUED',
            relatedEntityId: appointmentId,
            userId: testCustomerId,
          },
        });
        const deliveryKey = `appointment_whatsapp_${log.id}`;
        const notification = await prisma.notification.create({
          data: {
            recipientId: testCustomerId,
            type: event,
            title: 'Appointment reminder',
            body: 'Reminder fixture',
            metadata: { appointmentId, scheduleVersion },
            deliveries: {
              create: {
                channel: 'WHATSAPP',
                status: 'QUEUED',
                recipientAddress: log.recipient,
                queueName: APPOINTMENT_WHATSAPP_QUEUE_NAME,
                bullJobId: deliveryKey,
              },
            },
          },
          include: { deliveries: true },
        });
        return {
          event, recipient: log.recipient, userId: testCustomerId, logId: log.id,
          relatedEntityId: appointmentId,
          notificationDeliveryId: notification.deliveries[0].id,
          idempotencyKey: deliveryKey,
          appointmentReminder: { appointmentId, scheduleVersion },
        };
      };

      try {
        const oldJob = await job(1);
        let stale: ReturnType<WhatsAppService['executeDelivery']> | undefined;
        let staleError: unknown;
        await prisma.$transaction(async (tx) => {
          await lockAppointmentSchedule(tx, appointmentId);
          stale = messaging.executeDelivery(oldJob, 1, 'appointment');
          void stale.catch((error) => { staleError = error; });
          await waitForReminderClaim(() => staleError);
          await tx.appointment.update({
            where: { id: appointmentId },
            data: { startTime: time('11:00'), endTime: time('12:00'), scheduleVersion: 2 },
          });
        });
        expect(await stale).toMatchObject({ skippedReason: 'REMINDER_NO_LONGER_CURRENT' });
        expect(sendTemplateMessage).not.toHaveBeenCalled();

        const current = await job(2);
        let signalStarted!: () => void;
        let releaseProvider!: () => void;
        const started = new Promise<void>((resolve) => { signalStarted = resolve; });
        const release = new Promise<void>((resolve) => { releaseProvider = resolve; });
        sendTemplateMessage.mockImplementationOnce(async () => {
          signalStarted();
          await release;
          return { success: true, messageId: 'fixture-msg' };
        });
        const sending = messaging.executeDelivery(current, 1, 'appointment');
        await started;
        try {
          expect(await prisma.whatsAppNotificationLog.findUnique({ where: { id: current.logId } }))
            .toMatchObject({ status: 'PENDING', claimToken: expect.any(String), failureReason: null });
          await expect(messaging.executeDelivery(current, 1, 'appointment'))
            .resolves.toMatchObject({ skippedReason: 'REMINDER_ALREADY_CLAIMED' });
          // Cancellation must complete while the provider call is in flight.
          await appointmentsService.cancelCustomerAppointment(appointmentId, testCustomerId, 'No longer needed');
          const cancelled = await job(2);
          await expect(messaging.executeDelivery(cancelled, 1, 'appointment'))
            .resolves.toMatchObject({ skippedReason: 'REMINDER_NO_LONGER_CURRENT' });
        } finally {
          releaseProvider();
          await sending;
        }
        expect(sendTemplateMessage).toHaveBeenCalledTimes(1);
        expect(await prisma.whatsAppNotificationLog.findUnique({ where: { id: current.logId } }))
          .toMatchObject({ status: 'SENT', providerMessageId: 'fixture-msg' });
      } finally {
        await prisma.whatsAppNotificationLog.deleteMany({ where: { relatedEntityId: appointmentId } });
        await prisma.notification.deleteMany({
          where: { recipientId: testCustomerId, metadata: { path: ['appointmentId'], equals: appointmentId } },
        });
        await prisma.user.update({ where: { id: testCustomerId }, data: customerBefore });
      }
    });

    it('orders non-reminder WhatsApp handoff and rescheduling at the real database claim lock', async () => {
      await appointmentsService.approveAppointment(appointmentId, scope(), testStaffId);
      const customerBefore = await prisma.user.findUniqueOrThrow({
        where: { id: testCustomerId }, select: { phone: true, countryCode: true },
      });
      await prisma.user.update({ where: { id: testCustomerId }, data: { phone: '0412345678', countryCode: '+61' } });
      const sendTemplateMessage = jest.fn().mockResolvedValue({ success: true, messageId: 'race-accepted' });
      const messaging = new WhatsAppService(
        prisma,
        { normalizePhoneNumber: () => ({ normalized: '61412345678', isValid: true }), sendTemplateMessage } as unknown as Msg91Provider,
        {
          getTemplate: () => ({ status: WhatsAppTemplateStatus.APPROVED }),
          validateVariables: () => ({ isValid: true }),
          formatComponents: () => [],
        } as unknown as WhatsAppTemplateService,
        new WhatsAppLogService(prisma),
      );
      const makeJob = async (version: number) => {
        const event = WhatsAppEvent.APPOINTMENT_CONFIRMED;
        const log = await prisma.whatsAppNotificationLog.create({ data: {
          eventType: event, recipient: '0412345678', templateId: 'appointment-confirmed',
          status: 'QUEUED', relatedEntityId: appointmentId, userId: testCustomerId,
        } });
        const deliveryKey = `confirmation_${log.id}`;
        const notification = await prisma.notification.create({
          data: {
            recipientId: testCustomerId, type: event, title: 'Appointment confirmed',
            body: 'Confirmation fixture', metadata: { appointmentId, scheduleVersion: version },
            deliveries: { create: {
              channel: 'WHATSAPP', status: 'QUEUED', recipientAddress: log.recipient,
              queueName: APPOINTMENT_WHATSAPP_QUEUE_NAME, bullJobId: deliveryKey,
            } },
          }, include: { deliveries: true },
        });
        return {
          event, recipient: log.recipient, userId: testCustomerId, logId: log.id,
          relatedEntityId: appointmentId, notificationDeliveryId: notification.deliveries[0].id,
          idempotencyKey: deliveryKey, metadata: { appointmentId, scheduleVersion: version },
          variables: { customer_name: 'Customer', service_name: 'Oil Change', appointment_time: '9:00 am' },
        };
      };
      try {
        // Mutation wins: worker passes the initial read, then blocks on the
        // shared lock. Cancellation commits before worker revalidation/claim.
        const beforeCancel = await prisma.appointment.findUniqueOrThrow({ where: { id: appointmentId } });
        const cancelledRace = await makeJob(beforeCancel.scheduleVersion);
        let cancelledSend!: Promise<unknown>;
        await prisma.$transaction(async (tx) => {
          await lockAppointmentSchedule(tx, appointmentId);
          cancelledSend = messaging.executeDelivery(cancelledRace, 1, 'appointment');
          await waitForReminderClaim();
          await tx.appointment.update({ where: { id: appointmentId }, data: { status: AppointmentStatus.CANCELLED } });
        });
        await expect(cancelledSend).resolves.toMatchObject({ skippedReason: 'APPOINTMENT_EVENT_NO_LONGER_CURRENT' });
        const cancelledDelivery = await prisma.notificationDelivery.findUniqueOrThrow({ where: { id: cancelledRace.notificationDeliveryId } });
        const cancelledLog = await prisma.whatsAppNotificationLog.findUniqueOrThrow({ where: { id: cancelledRace.logId } });
        expect(cancelledDelivery).toMatchObject({ status: 'QUEUED', claimToken: null });
        expect(cancelledLog).toMatchObject({ status: 'SKIPPED', failureReason: 'APPOINTMENT_EVENT_NO_LONGER_CURRENT' });
        expect(sendTemplateMessage).not.toHaveBeenCalled();

        // Claim wins: restore a confirmed version, wait until the fake provider
        // has been handed the message, then reschedule while provider I/O runs.
        const restored = await prisma.appointment.update({ where: { id: appointmentId }, data: {
          status: AppointmentStatus.CONFIRMED, startTime: time('10:00'), endTime: time('11:00'), scheduleVersion: beforeCancel.scheduleVersion + 1,
        } });
        const claimedRace = await makeJob(restored.scheduleVersion);
        let providerStarted!: () => void;
        let releaseProvider!: () => void;
        const started = new Promise<void>((resolve) => { providerStarted = resolve; });
        const release = new Promise<void>((resolve) => { releaseProvider = resolve; });
        sendTemplateMessage.mockImplementationOnce(async () => {
          providerStarted(); await release; return { success: true, messageId: 'race-accepted' };
        });
        const sending = messaging.executeDelivery(claimedRace, 1, 'appointment');
        await started;
        try {
          expect(await prisma.notificationDelivery.findUniqueOrThrow({ where: { id: claimedRace.notificationDeliveryId } }))
            .toMatchObject({ status: 'IN_FLIGHT', claimToken: expect.any(String) });
          await prisma.$transaction(async (tx) => {
            await lockAppointmentSchedule(tx, appointmentId);
            await tx.appointment.update({ where: { id: appointmentId }, data: {
              startTime: time('11:00'), endTime: time('12:00'), scheduleVersion: restored.scheduleVersion + 1,
            } });
          });
        } finally {
          releaseProvider();
          await sending;
        }
        expect(await prisma.notificationDelivery.findUniqueOrThrow({ where: { id: claimedRace.notificationDeliveryId } }))
          .toMatchObject({ status: 'SENT', providerMessageId: 'race-accepted', claimToken: null });
        expect(sendTemplateMessage).toHaveBeenCalledTimes(1);
      } finally {
        await prisma.whatsAppNotificationLog.deleteMany({ where: { relatedEntityId: appointmentId } });
        await prisma.notification.deleteMany({
          where: { recipientId: testCustomerId, metadata: { path: ['appointmentId'], equals: appointmentId } },
        });
        await prisma.user.update({ where: { id: testCustomerId }, data: customerBefore });
      }
    });

    it('orders non-reminder email handoff and cancellation at the real database claim lock', async () => {
      await appointmentsService.approveAppointment(appointmentId, scope(), testStaffId);
      const fakeMailer = { sendMail: jest.fn().mockResolvedValue({ success: true, messageId: 'email-race-accepted' }) };
      const email = new EmailService(
        prisma, new EmailTemplateService(), new EmailLogService(prisma), fakeMailer as unknown as NodemailerProvider,
        { add: jest.fn() } as any, { add: jest.fn() } as any,
      );
      const makeJob = async (version: number) => {
        const customer = await prisma.user.findUniqueOrThrow({
          where: { id: testCustomerId }, select: { email: true },
        });
        const log = await prisma.emailNotificationLog.create({ data: {
          eventType: EmailEvent.APPOINTMENT_CONFIRMED, recipient: customer.email,
          userId: testCustomerId, subject: 'Appointment confirmed', status: 'QUEUED',
          relatedEntityId: appointmentId, idempotencyKey: `email_race_${randomUUID()}`,
        } });
        const deliveryKey = `email_delivery_${log.id}`;
        const notification = await prisma.notification.create({
          data: {
            recipientId: testCustomerId, type: EmailEvent.APPOINTMENT_CONFIRMED,
            title: 'Appointment confirmed', body: 'Email confirmation fixture',
            metadata: { appointmentId, scheduleVersion: version },
            deliveries: { create: {
              channel: 'EMAIL', status: 'QUEUED', recipientAddress: log.recipient,
              queueName: APPOINTMENT_EMAIL_QUEUE_NAME, bullJobId: deliveryKey,
            } },
          }, include: { deliveries: true },
        });
        return {
          logId: log.id,
          options: {
            event: EmailEvent.APPOINTMENT_CONFIRMED, recipient: log.recipient,
            userId: testCustomerId, relatedEntityId: appointmentId,
            notificationDeliveryId: notification.deliveries[0].id,
            idempotencyKey: deliveryKey, metadata: { appointmentId, scheduleVersion: version },
            variables: { customer_name: 'Customer', service_name: 'Oil Change', appointment_time: '9:00 am' },
          },
          attempt: 1,
        };
      };
      try {
        // Cancellation wins while the worker is waiting for the same schedule lock.
        const beforeCancel = await prisma.appointment.findUniqueOrThrow({ where: { id: appointmentId } });
        const stale = await makeJob(beforeCancel.scheduleVersion);
        let staleSend!: Promise<unknown>;
        let staleResult: unknown;
        let staleError: unknown;
        await prisma.$transaction(async (tx) => {
          await lockAppointmentSchedule(tx, appointmentId);
          staleSend = email.executeAppointmentQueuedEmail(stale).then((result) => {
            staleResult = result;
            return result;
          }, (error) => {
            staleError = error;
            throw error;
          });
          await waitForReminderClaim(() => staleError ?? staleResult);
          await tx.appointment.update({ where: { id: appointmentId }, data: { status: AppointmentStatus.CANCELLED } });
        });
        await expect(staleSend).resolves.toMatchObject({ success: false, status: 'SKIPPED' });
        expect(await prisma.notificationDelivery.findUniqueOrThrow({ where: { id: stale.options.notificationDeliveryId } }))
          .toMatchObject({ status: 'QUEUED', claimToken: null });
        expect(await prisma.emailNotificationLog.findUniqueOrThrow({ where: { id: stale.logId } }))
          .toMatchObject({ status: 'SKIPPED' });
        expect(fakeMailer.sendMail).not.toHaveBeenCalled();

        const restored = await prisma.appointment.update({ where: { id: appointmentId }, data: {
          status: AppointmentStatus.CONFIRMED, startTime: time('10:00'), endTime: time('11:00'),
          scheduleVersion: beforeCancel.scheduleVersion + 1,
        } });
        const current = await makeJob(restored.scheduleVersion);
        let providerStarted!: () => void;
        let releaseProvider!: () => void;
        const started = new Promise<void>((resolve) => { providerStarted = resolve; });
        const release = new Promise<void>((resolve) => { releaseProvider = resolve; });
        fakeMailer.sendMail.mockImplementationOnce(async () => {
          providerStarted(); await release; return { success: true, messageId: 'email-race-accepted' };
        });
        const sending = email.executeAppointmentQueuedEmail(current);
        await started;
        try {
          expect(await prisma.notificationDelivery.findUniqueOrThrow({ where: { id: current.options.notificationDeliveryId } }))
            .toMatchObject({ status: 'IN_FLIGHT', claimToken: expect.any(String) });
          await prisma.$transaction(async (tx) => {
            await lockAppointmentSchedule(tx, appointmentId);
            await tx.appointment.update({ where: { id: appointmentId }, data: { status: AppointmentStatus.CANCELLED } });
          });
        } finally {
          releaseProvider();
          await sending;
        }
        expect(await prisma.notificationDelivery.findUniqueOrThrow({ where: { id: current.options.notificationDeliveryId } }))
          .toMatchObject({ status: 'SENT', providerMessageId: 'email-race-accepted', claimToken: null });
        expect(fakeMailer.sendMail).toHaveBeenCalledTimes(1);
      } finally {
        await prisma.emailNotificationLog.deleteMany({ where: { relatedEntityId: appointmentId } });
        await prisma.notification.deleteMany({
          where: { recipientId: testCustomerId, metadata: { path: ['appointmentId'], equals: appointmentId } },
        });
      }
    });

    it('preserves valid state when approval and rescheduling overlap', async () => {
      const actor = scope();
      const outcomes = await Promise.allSettled([
        move(time('10:00'), time('11:00')),
        appointmentsService.approveAppointment(appointmentId, actor, testStaffId),
      ]);
      expect(outcomes.some(({ status }) => status === 'fulfilled')).toBe(true);
      const current = await prisma.appointment.findUniqueOrThrow({ where: { id: appointmentId } });
      if (current.status === AppointmentStatus.CONFIRMED) {
        expect(current.staffId).toBe(testStaffId);
      } else {
        expect(current).toMatchObject({ status: AppointmentStatus.PENDING_APPROVAL, startTime: time('10:00') });
      }
    });
  });

  describe('Australian scheduling time', () => {
    afterEach(async () => {
      await prisma.organization.update({ where: { id: testOrgId }, data: { timezone: 'UTC' } });
      await prisma.staffTimeOff.deleteMany({ where: { organizationId: testOrgId } });
    });

    it.each([
      ['Australia/Sydney', '2027-12-06', '2027-12-05T22:00:00.000Z'],
      ['Australia/Sydney', '2027-07-05', '2027-07-04T23:00:00.000Z'],
      ['Australia/Brisbane', '2027-12-06', '2027-12-05T23:00:00.000Z'],
    ])('offers 09:00 in %s on %s as %s', async (timezone, date, expected) => {
      await prisma.organization.update({ where: { id: testOrgId }, data: { timezone } });
      const availability = await availabilityService.getAvailability(testServiceId, date, 'America/Los_Angeles');
      const slot = availability.availableSlots.find((item) => item.startTime === '09:00');
      expect(slot?.startsAt).toBe(expected);
      if (!slot) throw new Error('Expected canonical 09:00 slot');
      const appointment = await appointmentsService.createPendingAppointment({
        customerId: testCustomerId, branchId: testBranchId, serviceId: testServiceId,
        startTime: new Date(slot.startsAt), endTime: new Date(slot.endsAt), timezone: 'UTC',
      });
      try {
        const persisted = await prisma.appointment.findUniqueOrThrow({ where: { id: appointment.id } });
        expect(persisted.startTime.toISOString()).toBe(expected);
        expect(persisted.timezone).toBe(timezone);
        expect(persisted.status).toBe(AppointmentStatus.PENDING_APPROVAL);
        const confirmed = await appointmentsService.approveAppointment(
          appointment.id, { organizationId: testOrgId, userId: testManagerId }, testStaffId,
        );
        expect(confirmed.startTime.toISOString()).toBe(expected);
        const reminders = await prisma.appointmentReminder.findMany({ where: { appointmentId: appointment.id } });
        expect(reminders).toHaveLength(4);
        for (const reminder of reminders) {
          const elapsedHours = reminder.reminderType === 'BEFORE_24_HOURS' ? 24 : 1;
          expect(reminder.timezone).toBe(timezone);
          expect(reminder.scheduledFor.getTime()).toBe(Date.parse(expected) - elapsedHours * 3600000);
        }
      } finally {
        await prisma.notificationOutbox.deleteMany({ where: { aggregateId: appointment.id } });
        await prisma.appointmentStatusHistory.deleteMany({ where: { appointmentId: appointment.id } });
        await prisma.appointment.delete({ where: { id: appointment.id } });
      }
    });

    it('excludes the Sydney spring gap and repeated autumn hour', async () => {
      await prisma.organization.update({ where: { id: testOrgId }, data: { timezone: 'Australia/Sydney' } });
      const hours = await prisma.staffWorkingHours.create({ data: {
        staffId: testStaffId, dayOfWeek: 0, startTime: '01:00', endTime: '05:00',
      } });
      try {
        for (const date of ['2027-10-03', '2027-04-04']) {
          const availability = await availabilityService.getAvailability(testServiceId, date);
          expect(availability.availableSlots.map(({ startTime }) => startTime)).not.toContain('02:00');
          expect(availability.availableSlots.map(({ startTime }) => startTime)).toContain('03:00');
        }
      } finally {
        await prisma.staffWorkingHours.delete({ where: { id: hours.id } });
      }
    });

    it('retains the same weekly leave clock time across Sydney DST changes', async () => {
      await prisma.organization.update({ where: { id: testOrgId }, data: { timezone: 'Australia/Sydney' } });
      await appointmentsService.createTimeOffBlock({ organizationId: testOrgId, userId: testManagerId }, {
        staffId: testStaffId,
        startTime: '2027-03-28T22:00:00Z',
        endTime: '2027-03-28T23:00:00Z',
        timezone: 'UTC',
        recurrence: 'WEEKLY',
        recurrenceEnd: '2027-04-12T00:00:00Z',
      });
      await appointmentsService.createTimeOffBlock({ organizationId: testOrgId, userId: testManagerId }, {
        staffId: testStaffId,
        startTime: '2027-09-26T23:00:00Z',
        endTime: '2027-09-27T00:00:00Z',
        recurrence: 'WEEKLY',
      });
      for (const date of ['2027-03-29', '2027-04-05', '2027-10-04']) {
        const availability = await availabilityService.getAvailability(testServiceId, date);
        const labels = availability.availableSlots.map(({ startTime }) => startTime);
        expect(labels).not.toContain('09:00');
        expect(labels).toContain('10:00');
      }
    });
  });

  describe('Hardening Validations', () => {
    let wrongOrgId: string;
    let wrongBranchId: string;
    let wrongStaffId: string;
    let wrongServiceId: string;
    let inactiveServiceId: string;
    let wrongCategoryBranchId: string;

    beforeAll(async () => {
      const org2 = await prisma.organization.create({
        data: {
          name: 'Wrong Org',
          type: OrgType.RETAIL,
          businessCategory: BusinessCategory.RETAIL,
        },
      });
      wrongOrgId = org2.id;
      const branch2 = await prisma.retailBranch.create({
        data: { name: 'Wrong Branch', organizationId: wrongOrgId },
      });
      wrongBranchId = branch2.id;

      const branch3 = await prisma.retailBranch.create({
        data: { name: 'Another Branch', organizationId: testOrgId },
      });
      wrongCategoryBranchId = branch3.id;

      const user2 = await prisma.user.create({
        data: {
          email: 'wrongstaff@test.com',
          firstName: 'W',
          lastName: 'S',
          role: UserRole.ORG_STAFF,
          accountStatus: 'ACTIVE',
          password: 'hash',
          orgStaffRoles: {
            create: {
              organizationId: wrongOrgId,
              retailBranchId: wrongBranchId,
              role: UserRole.ORG_STAFF,
            },
          },
        },
        include: { orgStaffRoles: true },
      });
      wrongStaffId = user2.orgStaffRoles[0].id;

      const s2 = await prisma.businessService.create({
        data: {
          name: 'WService',
          organizationId: wrongOrgId,
          branchId: wrongBranchId,
          durationMins: 60,
          price: 50,
          currency: 'USD',
        },
      });
      wrongServiceId = s2.id;

      const s3 = await prisma.businessService.create({
        data: {
          name: 'Inactive',
          organizationId: testOrgId,
          branchId: testBranchId,
          durationMins: 60,
          price: 50,
          currency: 'USD',
          isActive: false,
        },
      });
      inactiveServiceId = s3.id;
    });

    afterAll(async () => {
      await prisma.businessService.deleteMany({
        where: { id: { in: [wrongServiceId, inactiveServiceId] } },
      });
      await prisma.orgStaff.deleteMany({ where: { id: wrongStaffId } });
      await prisma.user.deleteMany({ where: { email: 'wrongstaff@test.com' } });
      await prisma.retailBranch.deleteMany({
        where: { id: { in: [wrongBranchId, wrongCategoryBranchId] } },
      });
      await prisma.organization.deleteMany({ where: { id: wrongOrgId } });
    });

    it('should reject booking if service is inactive', async () => {
      const now = new Date();
      const future = new Date(now.getTime() + 86400000);
      const futureEnd = new Date(future.getTime() + 3600000);
      await expect(
        appointmentsService.createPendingAppointment({
          customerId: testCustomerId,
          branchId: testBranchId,
          serviceId: inactiveServiceId,
          startTime: future,
          endTime: futureEnd,
          timezone: 'UTC',
        }),
      ).rejects.toThrow('Service is not active');
    });

    it('should reject booking if branch does not match service branch', async () => {
      const now = new Date();
      const future = new Date(now.getTime() + 86400000);
      const futureEnd = new Date(future.getTime() + 3600000);
      await expect(
        appointmentsService.createPendingAppointment({
          customerId: testCustomerId,
          branchId: wrongCategoryBranchId,
          serviceId: testServiceId,
          startTime: future,
          endTime: futureEnd,
          timezone: 'UTC',
        }),
      ).rejects.toThrow('Service does not belong to this branch');
    });

    it('should reject booking if business category is not eligible', async () => {
      const now = new Date();
      const future = new Date(now.getTime() + 86400000);
      const futureEnd = new Date(future.getTime() + 3600000);
      await expect(
        appointmentsService.createPendingAppointment({
          customerId: testCustomerId,
          branchId: wrongBranchId,
          serviceId: wrongServiceId,
          startTime: future,
          endTime: futureEnd,
          timezone: 'UTC',
        }),
      ).rejects.toThrow('Business is not eligible for appointments');
    });

    it('should reject booking if time is in the past', async () => {
      const past = new Date(Date.now() - 86400000);
      const pastEnd = new Date(past.getTime() + 3600000);
      await expect(
        appointmentsService.createPendingAppointment({
          customerId: testCustomerId,
          branchId: testBranchId,
          serviceId: testServiceId,
          startTime: past,
          endTime: pastEnd,
          timezone: 'UTC',
        }),
      ).rejects.toThrow('Appointment cannot be in the past');
    });

    it('should reject booking if duration does not match service duration', async () => {
      const now = new Date();
      const future = new Date(now.getTime() + 86400000);
      const futureEnd = new Date(future.getTime() + 1800000);
      await expect(
        appointmentsService.createPendingAppointment({
          customerId: testCustomerId,
          branchId: testBranchId,
          serviceId: testServiceId,
          startTime: future,
          endTime: futureEnd,
          timezone: 'UTC',
        }),
      ).rejects.toThrow('Invalid appointment duration');
    });
  });

  describe('Hardening Approval Validations', () => {
    let testApptId: string;
    let crossOrgStaffId: string;
    let crossBranchStaffId: string;
    let tempOrgId: string;

    beforeAll(async () => {
      const future = new Date('2027-03-15T13:00:00Z');
      const futureEnd = new Date('2027-03-15T14:00:00Z');
      const appt = await appointmentsService.createPendingAppointment({
        customerId: testCustomerId,
        branchId: testBranchId,
        serviceId: testServiceId,
        startTime: future,
        endTime: futureEnd,
        timezone: 'UTC',
      });
      testApptId = appt.id;

      const tempOrg = await prisma.organization.create({
        data: { name: 'Temp', type: OrgType.RETAIL },
      });
      tempOrgId = tempOrg.id;

      const userOrg = await prisma.user.create({
        data: {
          email: 'wrongorgstaff@test.com',
          firstName: 'W',
          lastName: 'O',
          role: UserRole.ORG_STAFF,
          accountStatus: 'ACTIVE',
          password: 'hash',
          orgStaffRoles: {
            create: { organizationId: tempOrg.id, role: UserRole.ORG_STAFF },
          },
        },
        include: { orgStaffRoles: true },
      });
      crossOrgStaffId = userOrg.orgStaffRoles[0].id;

      const branchDiff = await prisma.retailBranch.create({
        data: { name: 'Diff', organizationId: testOrgId },
      });
      const userBranch = await prisma.user.create({
        data: {
          email: 'wrongbranchstaff@test.com',
          firstName: 'W',
          lastName: 'B',
          role: UserRole.ORG_STAFF,
          accountStatus: 'ACTIVE',
          password: 'hash',
          orgStaffRoles: {
            create: {
              organizationId: testOrgId,
              retailBranchId: branchDiff.id,
              role: UserRole.ORG_STAFF,
            },
          },
        },
        include: { orgStaffRoles: true },
      });
      crossBranchStaffId = userBranch.orgStaffRoles[0].id;

      await prisma.staffServiceAssignment.createMany({
        data: [
          { staffId: crossOrgStaffId, serviceId: testServiceId },
          { staffId: crossBranchStaffId, serviceId: testServiceId },
        ],
      });
    });

    afterAll(async () => {
      await prisma.appointmentStatusHistory.deleteMany({
        where: { appointmentId: testApptId },
      });
      await prisma.appointment.delete({ where: { id: testApptId } });
      await prisma.staffServiceAssignment.deleteMany({
        where: { staffId: { in: [crossOrgStaffId, crossBranchStaffId] } },
      });
      await prisma.orgStaff.deleteMany({
        where: { id: { in: [crossOrgStaffId, crossBranchStaffId] } },
      });
      await prisma.user.deleteMany({
        where: {
          email: {
            in: ['wrongorgstaff@test.com', 'wrongbranchstaff@test.com'],
          },
        },
      });
      await prisma.retailBranch.deleteMany({
        where: { organizationId: testOrgId, name: 'Diff' },
      });
      await prisma.organization.delete({ where: { id: tempOrgId } });
    });

    it('should reject approval if staff is from a different organization', async () => {
      await expect(
        appointmentsService.approveAppointment(
          testApptId,
          { organizationId: testOrgId, userId: testManagerId },
          crossOrgStaffId,
        ),
      ).rejects.toThrow('Staff member does not belong to this organization');
    });

    it('should reject approval if staff is assigned to a different branch', async () => {
      await expect(
        appointmentsService.approveAppointment(
          testApptId,
          { organizationId: testOrgId, userId: testManagerId },
          crossBranchStaffId,
        ),
      ).rejects.toThrow('Staff member is not assigned to this branch');
    });
  });

  describe('Overlap Detection and Multi-Branch Tests', () => {
    let multiBranchStaffId: string;
    let baseTime: Date;

    beforeAll(async () => {
      baseTime = new Date('2027-03-19T10:00:00Z');

      // Create a staff member assigned to the branch via OrgStaffBranch (multi-branch)
      const userMb = await prisma.user.create({
        data: {
          email: 'multibranchstaff@test.com',
          firstName: 'M',
          lastName: 'B',
          role: UserRole.ORG_STAFF,
          accountStatus: 'ACTIVE',
          password: 'hash',
          orgStaffRoles: {
            create: { organizationId: testOrgId, role: UserRole.ORG_STAFF },
          },
        },
        include: { orgStaffRoles: true },
      });
      multiBranchStaffId = userMb.orgStaffRoles[0].id;

      await prisma.orgStaffBranch.create({
        data: { staffId: multiBranchStaffId, branchId: testBranchId },
      });
      await prisma.staffServiceAssignment.create({
        data: { staffId: multiBranchStaffId, serviceId: testServiceId },
      });
      await prisma.staffWorkingHours.create({
        data: {
          staffId: multiBranchStaffId,
          dayOfWeek: baseTime.getUTCDay(),
          startTime: '00:00',
          endTime: '23:59',
        },
      });
    });

    afterAll(async () => {
      await prisma.staffWorkingHours.deleteMany({
        where: { staffId: multiBranchStaffId },
      });
      await prisma.staffServiceAssignment.deleteMany({
        where: { staffId: multiBranchStaffId },
      });
      await prisma.orgStaffBranch.deleteMany({
        where: { staffId: multiBranchStaffId },
      });
      await prisma.orgStaff.deleteMany({ where: { id: multiBranchStaffId } });
      await prisma.user.deleteMany({
        where: { email: 'multibranchstaff@test.com' },
      });
    });

    it('should approve appointment for multi-branch staff', async () => {
      const startTime = new Date(baseTime.getTime());
      const endTime = new Date(baseTime.getTime() + 60 * 60000);

      const appt = await appointmentsService.createPendingAppointment({
        customerId: testCustomerId,
        branchId: testBranchId,
        serviceId: testServiceId,
        startTime,
        endTime,
        timezone: 'UTC',
      });

      const approved = await appointmentsService.approveAppointment(
        appt.id,
        { organizationId: testOrgId, userId: testManagerId },
        multiBranchStaffId,
      );
      expect(approved.status).toBe(AppointmentStatus.CONFIRMED);

      // We will use this CONFIRMED appointment (baseTime to baseTime + 1h) to test overlaps
    });

    it('should reject when requested fully contains existing', async () => {
      // Existing: 10:00 to 11:00
      // Requested: 09:30 to 11:30 (Duration must match service, so we'll adjust the service temporarily, or test approveAppointment where duration doesn't matter for the staff conflict query)
      // Actually, createPendingAppointment checks service.durationMins. Let's just create a new appointment that overlaps and attempt to approve it for the same staff.
      // Wait, approveAppointment checks staff overlaps regardless of service duration.
      // Let's create a temporary service with 120 mins duration.
      const s120 = await prisma.businessService.create({
        data: {
          name: 'S120',
          organizationId: testOrgId,
          branchId: testBranchId,
          durationMins: 120,
          price: 50,
          currency: 'USD',
        },
      });
      await prisma.staffServiceAssignment.create({
        data: { staffId: multiBranchStaffId, serviceId: s120.id },
      });

      const startTime = new Date(baseTime.getTime() - 30 * 60000); // 09:30
      const endTime = new Date(baseTime.getTime() + 90 * 60000); // 11:30
      const appt = await seedPendingAppointment({
        customerId: testCustomerId,
        branchId: testBranchId,
        serviceId: s120.id,
        startTime,
        endTime,
        timezone: 'UTC',
      });

      await expect(
        appointmentsService.approveAppointment(
          appt.id,
          { organizationId: testOrgId, userId: testManagerId },
          multiBranchStaffId,
        ),
      ).rejects.toThrow('Staff member is not available for this time');

      await prisma.appointmentStatusHistory.deleteMany({
        where: { appointmentId: appt.id },
      });
      await prisma.appointment.delete({ where: { id: appt.id } });
      await prisma.staffServiceAssignment.deleteMany({
        where: { staffId: multiBranchStaffId, serviceId: s120.id },
      });
      await prisma.businessService.delete({ where: { id: s120.id } });
    });

    it('should reject when existing fully contains requested', async () => {
      // Existing: 10:00 to 11:00
      // Requested: 10:15 to 10:45 (Service 30 mins)
      const s30 = await prisma.businessService.create({
        data: {
          name: 'S30',
          organizationId: testOrgId,
          branchId: testBranchId,
          durationMins: 30,
          price: 50,
          currency: 'USD',
        },
      });
      await prisma.staffServiceAssignment.create({
        data: { staffId: multiBranchStaffId, serviceId: s30.id },
      });

      const startTime = new Date(baseTime.getTime() + 15 * 60000); // 10:15
      const endTime = new Date(baseTime.getTime() + 45 * 60000); // 10:45
      const appt = await seedPendingAppointment({
        customerId: testCustomerId,
        branchId: testBranchId,
        serviceId: s30.id,
        startTime,
        endTime,
        timezone: 'UTC',
      });

      await expect(
        appointmentsService.approveAppointment(
          appt.id,
          { organizationId: testOrgId, userId: testManagerId },
          multiBranchStaffId,
        ),
      ).rejects.toThrow('Staff member is not available for this time');

      await prisma.appointmentStatusHistory.deleteMany({
        where: { appointmentId: appt.id },
      });
      await prisma.appointment.delete({ where: { id: appt.id } });
      await prisma.staffServiceAssignment.deleteMany({
        where: { staffId: multiBranchStaffId, serviceId: s30.id },
      });
      await prisma.businessService.delete({ where: { id: s30.id } });
    });

    it('should reject partial overlap at the end', async () => {
      // Existing: 10:00 to 11:00
      // Requested: 10:30 to 11:30
      const startTime = new Date(baseTime.getTime() + 30 * 60000);
      const endTime = new Date(baseTime.getTime() + 90 * 60000);
      const appt = await seedPendingAppointment({
        customerId: testCustomerId,
        branchId: testBranchId,
        serviceId: testServiceId,
        startTime,
        endTime,
        timezone: 'UTC',
      });

      await expect(
        appointmentsService.approveAppointment(
          appt.id,
          { organizationId: testOrgId, userId: testManagerId },
          multiBranchStaffId,
        ),
      ).rejects.toThrow('Staff member is not available for this time');

      await prisma.appointmentStatusHistory.deleteMany({
        where: { appointmentId: appt.id },
      });
      await prisma.appointment.delete({ where: { id: appt.id } });
    });

    it('commits professional assignment and reminder side effects once', async () => {
      const appointment = await seedPendingAppointment({
        customerId: testCustomerId,
        branchId: testBranchId,
        serviceId: testServiceId,
        startTime: new Date('2027-03-19T14:00:00Z'),
        endTime: new Date('2027-03-19T15:00:00Z'),
        timezone: 'UTC',
      });
      expect(appointment.status).toBe(AppointmentStatus.PENDING_APPROVAL);
      expect(appointment.staffId).toBeNull();
      const actor = { organizationId: testOrgId, userId: testManagerId };
      const outcomes = await Promise.allSettled([
        appointmentsService.approveAppointment(appointment.id, actor, testStaffId),
        appointmentsService.approveAppointment(appointment.id, actor, multiBranchStaffId),
      ]);
      expect(outcomes.filter(({ status }) => status === 'fulfilled')).toHaveLength(1);
      const confirmed = await prisma.appointment.findUniqueOrThrow({
        where: { id: appointment.id },
        include: { statusHistory: true, reminders: true },
      });
      expect(confirmed.status).toBe(AppointmentStatus.CONFIRMED);
      expect([testStaffId, multiBranchStaffId]).toContain(confirmed.staffId);
      expect(confirmed.statusHistory).toHaveLength(1);
      expect(confirmed.reminders).toHaveLength(4);
      expect(await prisma.notificationOutbox.count({
        where: { aggregateId: appointment.id, eventType: 'APPOINTMENT_CONFIRMED' },
      })).toBe(1);
      await expect(appointmentsService.approveAppointment(
        appointment.id, actor, testStaffId,
      )).rejects.toThrow();
    });

    it('rejects stale staff assignments and preserves the pending appointment', async () => {
      const appointment = await seedPendingAppointment({
        customerId: testCustomerId,
        branchId: testBranchId,
        serviceId: testServiceId,
        startTime: new Date('2027-03-19T15:00:00Z'),
        endTime: new Date('2027-03-19T16:00:00Z'),
        timezone: 'UTC',
      });
      await prisma.orgStaff.update({ where: { id: testStaffId }, data: { deletedAt: new Date() } });
      try {
        const actor = { organizationId: testOrgId, userId: testManagerId };
        await expect(appointmentsService.approveAppointment(
          appointment.id, actor, testStaffId,
        )).rejects.toThrow('Staff member is not active');
        const eligible = await appointmentsService.getEligibleStaffForAppointment(appointment.id, actor);
        expect(eligible.map(({ staffId }) => staffId)).not.toContain(testStaffId);
        expect(await prisma.appointment.findUnique({ where: { id: appointment.id } }))
          .toMatchObject({ status: AppointmentStatus.PENDING_APPROVAL, staffId: null });
      } finally {
        await prisma.orgStaff.update({ where: { id: testStaffId }, data: { deletedAt: null } });
      }
    });

    it('serializes competing approval and rejection', async () => {
      const appointment = await seedPendingAppointment({
        customerId: testCustomerId,
        branchId: testBranchId,
        serviceId: testServiceId,
        startTime: new Date('2027-03-19T16:00:00Z'),
        endTime: new Date('2027-03-19T17:00:00Z'),
        timezone: 'UTC',
      });
      const actor = { organizationId: testOrgId, userId: testManagerId };
      const outcomes = await Promise.allSettled([
        appointmentsService.approveAppointment(appointment.id, actor, testStaffId),
        appointmentsService.rejectAppointment(appointment.id, actor, 'Unavailable'),
      ]);
      expect(outcomes.filter(({ status }) => status === 'fulfilled')).toHaveLength(1);
      expect(await prisma.appointmentStatusHistory.count({ where: { appointmentId: appointment.id } }))
        .toBe(1);
    });

    it('should allow adjacent appointments without overlap', async () => {
      // Existing: 10:00 to 11:00
      // Requested: 11:00 to 12:00
      const startTime = new Date(baseTime.getTime() + 60 * 60000); // 11:00
      const endTime = new Date(baseTime.getTime() + 120 * 60000); // 12:00
      const appt = await appointmentsService.createPendingAppointment({
        customerId: testCustomerId,
        branchId: testBranchId,
        serviceId: testServiceId,
        startTime,
        endTime,
        timezone: 'UTC',
      });

      const approved = await appointmentsService.approveAppointment(
        appt.id,
        { organizationId: testOrgId, userId: testManagerId },
        multiBranchStaffId,
      );
      expect(approved.status).toBe(AppointmentStatus.CONFIRMED);
    });
  });
});
