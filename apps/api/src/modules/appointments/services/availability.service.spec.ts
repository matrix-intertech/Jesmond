import { AvailabilityService } from './availability.service';
import { PrismaService } from '../../prisma/prisma.service';
import { Prisma } from '@prisma/client';
import { DateTime } from 'luxon';
import {
  isUnambiguousScheduleInterval,
  wallTimeCandidates,
} from './appointment-time';

type MockTransaction = {
  businessService: { findUnique: jest.Mock };
  staffServiceAssignment: { findMany: jest.Mock };
  staffWorkingHours: { findMany: jest.Mock };
  staffTimeOff: { findMany: jest.Mock };
  $queryRaw: jest.Mock;
};

describe('AvailabilityService.validateBookingSlot for offline bookings', () => {
  const startTime = new Date('2027-03-01T00:00:00.000Z'); // Monday, 11:00 Sydney
  const endTime = new Date('2027-03-01T01:00:00.000Z');
  const openHours = [
    { dayOfWeek: 1, isOpen: true, openTime: '09:00', closeTime: '17:00' },
  ];
  let service: AvailabilityService;
  let tx: MockTransaction;

  const prepare = (
    overrides: {
      operatingHours?: unknown;
      workingHours?: unknown[];
      timeOff?: unknown[];
      conflicts?: unknown[];
    } = {},
  ) => {
    tx.businessService.findUnique.mockResolvedValue({
      id: 'service-1',
      organizationId: 'org-1',
      branchId: 'branch-1',
      isActive: true,
      bufferBeforeMins: 15,
      bufferAfterMins: 15,
      organization: { timezone: 'Australia/Sydney' },
      branch: {
        id: 'branch-1',
        operatingHours: overrides.operatingHours ?? openHours,
      },
    });
    tx.staffServiceAssignment.findMany.mockResolvedValue([
      { staffId: 'staff-1' },
    ]);
    tx.staffWorkingHours.findMany.mockResolvedValue(
      overrides.workingHours ?? [
        { staffId: 'staff-1', startTime: '09:00', endTime: '17:00' },
      ],
    );
    tx.staffTimeOff.findMany.mockResolvedValue(overrides.timeOff ?? []);
    tx.$queryRaw.mockResolvedValue(overrides.conflicts ?? []);
  };

  beforeEach(() => {
    tx = {
      businessService: { findUnique: jest.fn() },
      staffServiceAssignment: { findMany: jest.fn() },
      staffWorkingHours: { findMany: jest.fn() },
      staffTimeOff: { findMany: jest.fn() },
      $queryRaw: jest.fn(),
    };
    service = new AvailabilityService(tx as unknown as PrismaService);
    prepare();
  });

  const validate = (
    options: {
      allowBranchHoursOverride?: boolean;
      allowStaffHoursOverride?: boolean;
    } = {},
  ) =>
    service.validateBookingSlot(tx as unknown as Prisma.TransactionClient, {
      branchId: 'branch-1',
      serviceId: 'service-1',
      startTime,
      endTime,
      requiredStaffId: 'staff-1',
      ...options,
    });

  it('rejects a closed branch unless the caller explicitly authorizes a branch-hours override', async () => {
    prepare({ operatingHours: [{ dayOfWeek: 1, isOpen: false }] });
    await expect(validate()).resolves.toMatchObject({
      isAvailable: false,
      reason: 'Business is closed on this day',
    });
    await expect(
      validate({ allowBranchHoursOverride: true }),
    ).resolves.toMatchObject({
      isAvailable: true,
      overriddenRestrictions: ['BRANCH_CLOSED'],
    });
  });

  it('rejects professional hours outside the assigned working window unless explicitly overridden', async () => {
    prepare({
      workingHours: [
        { staffId: 'staff-1', startTime: '12:00', endTime: '17:00' },
      ],
    });
    await expect(validate()).resolves.toMatchObject({ isAvailable: false });
    await expect(
      validate({ allowStaffHoursOverride: true }),
    ).resolves.toMatchObject({
      isAvailable: true,
      overriddenRestrictions: ['PROFESSIONAL_WORKING_HOURS'],
    });
  });

  it('rejects a split-shift gap and applies service buffers to branch hours', async () => {
    prepare({
      operatingHours: [
        {
          dayOfWeek: 1,
          isOpen: true,
          periods: [
            { openTime: '09:00', closeTime: '12:00' },
            { openTime: '13:00', closeTime: '17:00' },
          ],
        },
      ],
    });
    await expect(validate()).resolves.toMatchObject({
      isAvailable: false,
      reason: 'Requested time is outside business operating hours',
    });
    prepare({
      operatingHours: [
        { dayOfWeek: 1, isOpen: true, openTime: '11:00', closeTime: '12:00' },
      ],
    });
    await expect(validate()).resolves.toMatchObject({
      isAvailable: false,
      reason: 'Requested time is outside business operating hours',
    });
  });

  it('permits a valid interval within branch and staff hours', async () => {
    await expect(validate()).resolves.toMatchObject({
      isAvailable: true,
      effectiveCapacity: 1,
    });
  });

  it('rejects the Sydney autumn repeated-hour interval even when an hours override is supplied', async () => {
    const result = await service.validateBookingSlot(
      tx as unknown as Prisma.TransactionClient,
      {
        branchId: 'branch-1',
        serviceId: 'service-1',
        startTime: new Date('2027-04-03T15:50:00.000Z'), // 02:50 AEDT
        endTime: new Date('2027-04-03T16:20:00.000Z'), // 02:20 AEST
        requiredStaffId: 'staff-1',
        allowBranchHoursOverride: true,
        allowStaffHoursOverride: true,
      },
    );
    expect(result).toMatchObject({
      isAvailable: false,
      reason: 'Slot falls within an ambiguous local time',
    });
  });

  it('never allows an hours override to bypass time off or an appointment conflict', async () => {
    prepare({
      timeOff: [
        {
          staffId: 'staff-1',
          startTime: new Date('2027-03-01T00:30:00Z'),
          endTime: new Date('2027-03-01T00:45:00Z'),
          recurrence: 'NONE',
          recurrenceEnd: null,
          timezone: 'Australia/Sydney',
        },
      ],
    });
    await expect(
      validate({
        allowBranchHoursOverride: true,
        allowStaffHoursOverride: true,
      }),
    ).resolves.toMatchObject({ isAvailable: false });
    prepare({
      conflicts: [
        {
          staffId: 'staff-1',
          startTime: new Date('2027-03-01T00:30:00Z'),
          endTime: new Date('2027-03-01T00:45:00Z'),
        },
      ],
    });
    await expect(
      validate({
        allowBranchHoursOverride: true,
        allowStaffHoursOverride: true,
      }),
    ).resolves.toMatchObject({ isAvailable: false });
  });
});

describe('appointment local-time DST resolution', () => {
  it('rejects Sydney spring-forward wall times that do not exist', () => {
    const nonexistent = DateTime.fromISO('2027-10-03T02:30:00', {
      zone: 'UTC',
    });
    expect(wallTimeCandidates(nonexistent, 'Australia/Sydney')).toEqual([]);
  });

  it('identifies both Sydney fall-back occurrences and rejects the crossing interval', () => {
    const repeated = DateTime.fromISO('2027-04-04T02:50:00', {
      zone: 'UTC',
    });
    const candidates = wallTimeCandidates(repeated, 'Australia/Sydney');
    expect(candidates.map((candidate) => candidate.toUTC().toISO())).toEqual([
      '2027-04-03T15:50:00.000Z',
      '2027-04-03T16:50:00.000Z',
    ]);
    expect(
      isUnambiguousScheduleInterval(
        new Date('2027-04-03T15:50:00.000Z'),
        new Date('2027-04-03T16:20:00.000Z'),
        'Australia/Sydney',
      ),
    ).toBe(false);
  });
});
