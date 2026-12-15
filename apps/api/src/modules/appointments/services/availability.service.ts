import { Injectable, BadRequestException } from '@nestjs/common';
import { DateTime } from 'luxon';
import { signSlot } from './appointment-slot';
import {
  appointmentTimezone,
  businessDate,
  isUnambiguousScheduleInterval,
  localScheduleWindow,
  wallTimeCandidates,
} from './appointment-time';
import { PrismaService } from '../../prisma/prisma.service';
import { AccountStatus, Prisma } from '@prisma/client';

interface SlotTime {
  startTime: string;
  endTime: string;
  startsAt: string;
  endsAt: string;
  slotToken?: string;
}

export interface SlotInfo extends SlotTime {
  isAvailable: boolean;
  reason?: string;
  availableStaffCount?: number;
}

export interface AvailabilityResult {
  serviceId: string;
  date: string;
  timezone: string;
  isBranchOpen: boolean;
  availableSlots: SlotTime[];
  slots: SlotInfo[];
}

export interface BranchOperatingHoursDay {
  dayOfWeek: number; // 0 = Sunday, 1 = Monday, ..., 6 = Saturday
  isOpen: boolean;
  openTime?: string; // "09:00"
  closeTime?: string; // "17:00"
  periods?: Array<{ openTime: string; closeTime: string }>;
}

export function staffBelongsToBranch(
  staff: { retailBranchId: string | null; branches: { branchId: string }[] },
  branchId: string,
): boolean {
  return (
    staff.retailBranchId === branchId ||
    staff.branches.some((branch) => branch.branchId === branchId)
  );
}

export function activeBranchStaff(
  organizationId: string,
  branchId: string,
): Prisma.OrgStaffWhereInput {
  return {
    organizationId,
    deletedAt: null,
    user: { deletedAt: null, accountStatus: AccountStatus.ACTIVE },
    OR: [{ retailBranchId: branchId }, { branches: { some: { branchId } } }],
  };
}

@Injectable()
export class AvailabilityService {
  constructor(private readonly prisma: PrismaService) {}

  async getAvailability(
    serviceId: string,
    date: string,
    _legacyTimezone?: string,
    tx: Prisma.TransactionClient = this.prisma,
  ): Promise<AvailabilityResult> {
    // 1. Fetch the service with branch, organization and qualified staff assignments
    const businessService = await tx.businessService.findUnique({
      where: { id: serviceId, isActive: true },
      include: {
        organization: {
          select: {
            id: true,
            isPubliclyVisible: true,
            deletedAt: true,
            timezone: true,
          },
        },
        branch: {
          select: { id: true, operatingHours: true },
        },
      },
    });

    if (
      !businessService ||
      (businessService.organization &&
        (businessService.organization.deletedAt ||
          businessService.organization.isPubliclyVisible === false))
    ) {
      throw new BadRequestException('Service not found or inactive');
    }

    const timezone = appointmentTimezone(businessService.organization.timezone);
    const queryDate = businessDate(date, timezone);
    const dayOfWeek = queryDate.weekday % 7;
    const staffIds = await this.qualifiedStaffIds(
      tx,
      businessService.organizationId,
      businessService.branchId,
      serviceId,
    );
    if (staffIds.length === 0) {
      return {
        serviceId,
        date,
        timezone,
        isBranchOpen: false,
        availableSlots: [],
        slots: [],
      };
    }

    // 2. Resolve Branch Operating Hours for this weekday
    const branchHoursConfig = this.resolveBranchHoursForDay(
      businessService.branch?.operatingHours as any,
      dayOfWeek,
    );

    // If branch is explicitly marked closed on this day, no slots available
    if (branchHoursConfig && !branchHoursConfig.isOpen) {
      return {
        serviceId,
        date,
        timezone,
        isBranchOpen: false,
        availableSlots: [],
        slots: [],
      };
    }

    // 3. Fetch Working Hours for qualified staff for this day
    const workingHours = await tx.staffWorkingHours.findMany({
      where: {
        staffId: { in: staffIds },
        dayOfWeek: dayOfWeek,
      },
    });

    // 4. Determine schedule window: from branch hours or union of staff working hours
    let scheduleOpenMins: number;
    let scheduleCloseMins: number;

    if (
      branchHoursConfig &&
      branchHoursConfig.isOpen &&
      branchHoursConfig.openTime &&
      branchHoursConfig.closeTime
    ) {
      const [oH, oM] = branchHoursConfig.openTime.split(':').map(Number);
      const [cH, cM] = branchHoursConfig.closeTime.split(':').map(Number);
      scheduleOpenMins = oH * 60 + oM;
      scheduleCloseMins = cH * 60 + cM;
    } else if (dayOfWeek >= 1 && dayOfWeek <= 5) {
      // Default business hours Mon-Fri 09:00 - 17:00, or union with staff working hours if wider
      let minStart = 9 * 60;
      let maxEnd = 17 * 60;
      for (const wh of workingHours) {
        const [sH, sM] = wh.startTime.split(':').map(Number);
        const [eH, eM] = wh.endTime.split(':').map(Number);
        const sMins = sH * 60 + sM;
        const eMins = eH * 60 + eM;
        if (sMins < minStart) minStart = sMins;
        if (eMins > maxEnd) maxEnd = eMins;
      }
      scheduleOpenMins = minStart;
      scheduleCloseMins = maxEnd;
    } else {
      // Weekend: open only if staff have working hours scheduled
      if (workingHours.length === 0) {
        return {
          serviceId,
          date,
          timezone,
          isBranchOpen: false,
          availableSlots: [],
          slots: [],
        };
      }
      let minStart = 24 * 60;
      let maxEnd = 0;
      for (const wh of workingHours) {
        const [sH, sM] = wh.startTime.split(':').map(Number);
        const [eH, eM] = wh.endTime.split(':').map(Number);
        const sMins = sH * 60 + sM;
        const eMins = eH * 60 + eM;
        if (sMins < minStart) minStart = sMins;
        if (eMins > maxEnd) maxEnd = eMins;
      }
      scheduleOpenMins = minStart;
      scheduleCloseMins = maxEnd;
    }

    // 5. Fetch Time Off for qualified staff on this date
    const startOfDay = queryDate.toJSDate();
    const endOfDay = queryDate.plus({ days: 1 }).startOf('day').toJSDate();
    const wallDay = DateTime.utc(
      queryDate.year,
      queryDate.month,
      queryDate.day,
    );

    const timeOffs = await tx.staffTimeOff.findMany({
      where: {
        staffId: { in: staffIds },
        deletedAt: null,
        OR: [
          {
            recurrence: 'NONE',
            startTime: { lt: endOfDay },
            endTime: { gt: startOfDay },
          },
          {
            recurrence: { in: ['DAILY', 'WEEKLY', 'CUSTOM'] },
            startTime: { lt: endOfDay },
            OR: [
              { recurrenceEnd: null },
              { recurrenceEnd: { gte: startOfDay } },
            ],
          },
        ],
      },
    });

    const appointments = await this.overlappingBookings(
      tx,
      businessService.branchId,
      serviceId,
      staffIds,
      startOfDay,
      endOfDay,
    );

    // 7. Generate slots within the schedule window
    const totalSlotMins =
      businessService.durationMins +
      businessService.bufferBeforeMins +
      businessService.bufferAfterMins;

    if (totalSlotMins <= 0)
      throw new BadRequestException('Invalid service duration');
    const allSlots: SlotInfo[] = [];
    const availableSlots: SlotTime[] = [];

    let currentMins = scheduleOpenMins;

    while (currentMins + totalSlotMins <= scheduleCloseMins) {
      const wallStart = wallDay.plus({
        minutes: currentMins + businessService.bufferBeforeMins,
      });
      const candidates = wallTimeCandidates(wallStart, timezone);
      currentMins += totalSlotMins;
      // The time-only labels cannot identify a repeated wall time. Exclude both instances.
      if (candidates.length !== 1) continue;

      const bookedStart = candidates[0];
      const bookedEnd = bookedStart.plus({
        minutes: businessService.durationMins,
      });
      const endWall = bookedEnd.setZone('UTC', { keepLocalTime: true });
      if (wallTimeCandidates(endWall, timezone).length !== 1) continue;

      const slotStart = bookedStart
        .minus({ minutes: businessService.bufferBeforeMins })
        .toJSDate();
      const slotEnd = bookedEnd
        .plus({ minutes: businessService.bufferAfterMins })
        .toJSDate();
      if (!isUnambiguousScheduleInterval(slotStart, slotEnd, timezone))
        continue;
      const { startMins: slotStartMins, endMins: slotEndMins } =
        localScheduleWindow(slotStart, slotEnd, timezone);
      const slot = {
        startTime: bookedStart.toFormat('HH:mm'),
        endTime: bookedEnd.toFormat('HH:mm'),
        startsAt: bookedStart.toJSDate().toISOString(),
        endsAt: bookedEnd.toJSDate().toISOString(),
      };

      // Check if slot falls within branch operating hours
      const isWithinBranchHours = this.checkWithinBranchHours(
        branchHoursConfig,
        slotStartMins,
        slotEndMins,
      );

      if (!isWithinBranchHours) {
        allSlots.push({
          ...slot,
          isAvailable: false,
          reason: 'OUTSIDE_BRANCH_HOURS',
        });
        continue;
      }

      // Check each qualified staff member
      const freeStaffForSlot: string[] = [];

      for (const staffId of staffIds) {
        // A. Staff Working Hours covering the complete slot duration
        const staffHours = workingHours.filter((wh) => wh.staffId === staffId);
        const isStaffScheduled = staffHours.some((wh) => {
          const [sH, sM] = wh.startTime.split(':').map(Number);
          const [eH, eM] = wh.endTime.split(':').map(Number);
          const whStart = sH * 60 + sM;
          const whEnd = eH * 60 + eM;
          return slotStartMins >= whStart && slotEndMins <= whEnd;
        });

        if (!isStaffScheduled) {
          continue; // Staff not working or shift does not cover entire slot
        }

        // B. Staff Time Off / Offline Work / Break
        const hasTimeOff = timeOffs.some((to) => {
          if (to.staffId !== staffId) return false;
          return this.checkTimeOffConflict(to, slotStart, slotEnd, timezone);
        });

        if (hasTimeOff) {
          continue; // Staff is on time off
        }

        // C. Staff Conflicting Assigned Appointment
        const hasAssignedConflict = appointments.some(
          (a) =>
            a.staffId === staffId &&
            a.startTime < slotEnd &&
            a.endTime > slotStart,
        );

        if (hasAssignedConflict) {
          continue; // Staff has an existing assigned appointment
        }

        // Staff is free and eligible
        freeStaffForSlot.push(staffId);
      }

      // D. Pending Generic (unassigned) appointments consuming capacity
      const overlappingAppointments = appointments.filter(
        (a) => a.startTime < slotEnd && a.endTime > slotStart,
      );
      const pendingGeneric = overlappingAppointments.filter(
        (a) => !a.staffId,
      ).length;

      const effectiveCapacity = Math.max(
        0,
        freeStaffForSlot.length - pendingGeneric,
      );

      if (effectiveCapacity >= 1) {
        const slotToken = signSlot(
          businessService,
          timezone,
          businessService.branch?.operatingHours ?? null,
          slot.startsAt,
          slot.endsAt,
        );
        availableSlots.push({ ...slot, slotToken });
        allSlots.push({
          ...slot,
          slotToken,
          isAvailable: true,
          availableStaffCount: effectiveCapacity,
        });
      } else {
        const reason =
          freeStaffForSlot.length === 0
            ? 'ALL_STAFF_UNAVAILABLE'
            : 'OVERBOOKED_PENDING_REQUESTS';
        allSlots.push({
          ...slot,
          isAvailable: false,
          reason,
          availableStaffCount: 0,
        });
      }
    }

    return {
      serviceId,
      date,
      timezone,
      isBranchOpen: true,
      availableSlots,
      slots: allSlots,
    };
  }

  /**
   * Reusable validation method executed within booking transactions.
   * Ensures at least one eligible staff member is available for the complete duration.
   */
  async validateBookingSlot(
    tx: Prisma.TransactionClient,
    params: {
      branchId: string;
      serviceId: string;
      startTime: Date;
      endTime: Date;
      timezone?: string;
      requiredStaffId?: string;
      excludeAppointmentId?: string;
      existingPendingReservation?: boolean;
      allowBranchHoursOverride?: boolean;
      allowStaffHoursOverride?: boolean;
    },
  ): Promise<{
    isAvailable: boolean;
    reason?: string;
    effectiveCapacity?: number;
    overriddenRestrictions?: string[];
  }> {
    const {
      branchId,
      serviceId,
      startTime,
      endTime,
      requiredStaffId,
      excludeAppointmentId,
    } = params;

    // 1. Fetch Service & Branch with operating hours
    const service = await tx.businessService.findUnique({
      where: { id: serviceId },
      include: {
        organization: { select: { timezone: true } },
        branch: {
          select: { id: true, operatingHours: true },
        },
      },
    });

    if (!service || !service.isActive || service.branchId !== branchId) {
      return { isAvailable: false, reason: 'Service is not active or found' };
    }

    const timezone = appointmentTimezone(service.organization.timezone);
    const occupiedStart = new Date(
      startTime.getTime() - service.bufferBeforeMins * 60000,
    );
    const occupiedEnd = new Date(
      endTime.getTime() + service.bufferAfterMins * 60000,
    );
    if (
      !isUnambiguousScheduleInterval(startTime, endTime, timezone) ||
      !isUnambiguousScheduleInterval(occupiedStart, occupiedEnd, timezone)
    ) {
      return {
        isAvailable: false,
        reason: 'Slot falls within an ambiguous local time',
      };
    }
    const { dayOfWeek, startMins, endMins } = localScheduleWindow(
      occupiedStart,
      occupiedEnd,
      timezone,
    );

    // 2. Check Branch Operating Hours
    const branchHoursConfig = this.resolveBranchHoursForDay(
      service.branch?.operatingHours as any,
      dayOfWeek,
    );

    const overriddenRestrictions: string[] = [];
    if (branchHoursConfig) {
      if (!branchHoursConfig.isOpen) {
        if (params.allowBranchHoursOverride) {
          overriddenRestrictions.push('BRANCH_CLOSED');
        } else {
          return {
            isAvailable: false,
            reason: 'Business is closed on this day',
          };
        }
      } else if (
        !this.checkWithinBranchHours(branchHoursConfig, startMins, endMins)
      ) {
        if (params.allowBranchHoursOverride) {
          overriddenRestrictions.push('BRANCH_OPERATING_HOURS');
        } else {
          return {
            isAvailable: false,
            reason: 'Requested time is outside business operating hours',
          };
        }
      }
    }

    // 3. Resolve Qualified Staff
    const staffIds = await this.qualifiedStaffIds(
      tx,
      service.organizationId,
      branchId,
      serviceId,
    );
    if (staffIds.length === 0) {
      return {
        isAvailable: false,
        reason: 'No staff qualified for this service',
      };
    }

    // 4. Fetch Staff Working Hours for this weekday
    const workingHours = await tx.staffWorkingHours.findMany({
      where: {
        staffId: { in: staffIds },
        dayOfWeek,
      },
    });

    // 5. Fetch Time Off for qualified staff overlapping this window
    const timeOffs = await tx.staffTimeOff.findMany({
      where: {
        staffId: { in: staffIds },
        deletedAt: null,
        OR: [
          {
            recurrence: 'NONE',
            startTime: { lt: occupiedEnd },
            endTime: { gt: occupiedStart },
          },
          {
            recurrence: { in: ['DAILY', 'WEEKLY', 'CUSTOM'] },
            startTime: { lt: occupiedEnd },
            OR: [
              { recurrenceEnd: null },
              { recurrenceEnd: { gte: occupiedStart } },
            ],
          },
        ],
      },
    });

    const appointments = await this.overlappingBookings(
      tx,
      branchId,
      serviceId,
      staffIds,
      occupiedStart,
      occupiedEnd,
      excludeAppointmentId,
    );

    // 7. Evaluate each qualified staff member
    const freeStaff: string[] = [];

    for (const staffId of staffIds) {
      // Must have working hours covering the complete requested duration
      const staffHours = workingHours.filter((wh) => wh.staffId === staffId);
      const coversDuration = staffHours.some((wh) => {
        const [sH, sM] = wh.startTime.split(':').map(Number);
        const [eH, eM] = wh.endTime.split(':').map(Number);
        const whStart = sH * 60 + sM;
        const whEnd = eH * 60 + eM;
        return startMins >= whStart && endMins <= whEnd;
      });

      if (!coversDuration) {
        if (params.allowStaffHoursOverride && staffId === requiredStaffId) {
          overriddenRestrictions.push('PROFESSIONAL_WORKING_HOURS');
        } else {
          continue; // Not working or requested time extends beyond availability
        }
      }

      // Check conflicting time off
      const hasTimeOff = timeOffs.some((to) => {
        if (to.staffId !== staffId) return false;
        return this.checkTimeOffConflict(
          to,
          occupiedStart,
          occupiedEnd,
          timezone,
        );
      });

      if (hasTimeOff) {
        continue;
      }

      // Check conflicting assigned appointment
      const hasAssignedConflict = appointments.some(
        (a) =>
          a.staffId === staffId &&
          a.startTime < occupiedEnd &&
          a.endTime > occupiedStart,
      );

      if (hasAssignedConflict) {
        continue;
      }

      freeStaff.push(staffId);
    }

    if (requiredStaffId && !freeStaff.includes(requiredStaffId)) {
      return {
        isAvailable: false,
        reason: 'Assigned professional is not eligible or available',
      };
    }

    // 8. Subtract unassigned pending appointments
    const pendingGeneric = params.existingPendingReservation
      ? 0
      : appointments.filter((a) => !a.staffId).length;
    const effectiveCapacity = Math.max(0, freeStaff.length - pendingGeneric);

    if (effectiveCapacity < 1) {
      const reason =
        freeStaff.length === 0
          ? 'Time slot is no longer available (all eligible staff are occupied or on leave/offline)'
          : 'Time slot is no longer available (overbooked by pending requests)';
      return { isAvailable: false, reason, effectiveCapacity: 0 };
    }

    return {
      isAvailable: true,
      effectiveCapacity,
      ...(overriddenRestrictions.length ? { overriddenRestrictions } : {}),
    };
  }

  // ─── Internal Helper Methods ───────────────────────────────────────────────

  private resolveBranchHoursForDay(
    rawHours: any,
    dayOfWeek: number,
  ): BranchOperatingHoursDay | null {
    if (!rawHours || !Array.isArray(rawHours)) return null;
    const dayConfig = rawHours.find((d: any) => d.dayOfWeek === dayOfWeek);
    return dayConfig || null;
  }

  private checkWithinBranchHours(
    config: BranchOperatingHoursDay | null,
    startMins: number,
    endMins: number,
  ): boolean {
    if (!config) return true; // No explicit branch restriction
    if (!config.isOpen) return false;

    // Check split shift periods if defined
    if (config.periods && config.periods.length > 0) {
      return config.periods.some((p) => {
        const [oH, oM] = p.openTime.split(':').map(Number);
        const [cH, cM] = p.closeTime.split(':').map(Number);
        return startMins >= oH * 60 + oM && endMins <= cH * 60 + cM;
      });
    }

    if (!config.openTime || !config.closeTime) return true;

    const [oH, oM] = config.openTime.split(':').map(Number);
    const [cH, cM] = config.closeTime.split(':').map(Number);
    const openMins = oH * 60 + oM;
    let closeMins = cH * 60 + cM;

    // Handle overnight shifts (e.g. 20:00 to 02:00)
    if (closeMins <= openMins) {
      closeMins += 1440;
    }

    return startMins >= openMins && endMins <= closeMins;
  }

  private overlappingBookings(
    tx: Prisma.TransactionClient,
    branchId: string,
    serviceId: string,
    staffIds: string[],
    start: Date,
    end: Date,
    excludeAppointmentId?: string,
  ) {
    return tx.$queryRaw<
      Array<{ staffId: string | null; startTime: Date; endTime: Date }>
    >`
      SELECT a."staffId",
        a."startTime" - s."bufferBeforeMins" * interval '1 minute' AS "startTime",
        a."endTime" + s."bufferAfterMins" * interval '1 minute' AS "endTime"
      FROM "Appointment" a
      JOIN "BusinessService" s ON s.id = a."serviceId"
      WHERE a."deletedAt" IS NULL
        AND a.status IN ('PENDING_APPROVAL', 'CONFIRMED', 'IN_PROGRESS')
        AND (a."branchId" = ${branchId} OR a."serviceId" = ${serviceId}
          OR a."staffId" IN (${Prisma.join(staffIds)}))
        AND a."startTime" - s."bufferBeforeMins" * interval '1 minute' < (${end}::timestamptz AT TIME ZONE 'UTC')
        AND a."endTime" + s."bufferAfterMins" * interval '1 minute' > (${start}::timestamptz AT TIME ZONE 'UTC')
        ${excludeAppointmentId ? Prisma.sql`AND a.id <> ${excludeAppointmentId}` : Prisma.empty}
    `;
  }

  private async qualifiedStaffIds(
    tx: Prisma.TransactionClient,
    organizationId: string,
    branchId: string,
    serviceId: string,
  ): Promise<string[]> {
    const assignments = await tx.staffServiceAssignment.findMany({
      where: { serviceId, staff: activeBranchStaff(organizationId, branchId) },
      select: { staffId: true },
    });
    return assignments.map(({ staffId }) => staffId);
  }

  checkTimeOffConflict(
    block: {
      startTime: Date;
      endTime: Date;
      recurrence: string;
      recurrenceEnd: Date | null;
      timezone: string;
    },
    slotStart: Date,
    slotEnd: Date,
    timezone: string,
  ): boolean {
    if (block.recurrence === 'NONE') {
      return block.startTime < slotEnd && block.endTime > slotStart;
    }

    const until = block.recurrenceEnd?.getTime() ?? Infinity;
    if (slotEnd <= block.startTime || slotStart.getTime() >= until)
      return false;

    const zone = appointmentTimezone(block.timezone || timezone);
    const templateStart = DateTime.fromJSDate(block.startTime, { zone });
    const templateEnd = DateTime.fromJSDate(block.endTime, { zone });
    const daysSpanned = templateEnd
      .startOf('day')
      .diff(templateStart.startOf('day'), 'days').days;
    const localSlotStart = DateTime.fromJSDate(slotStart, { zone });
    const localSlotEnd = DateTime.fromJSDate(slotEnd, { zone });
    const firstDay = localSlotStart.startOf('day').minus({ days: daysSpanned });
    for (let day = firstDay; day <= localSlotEnd; day = day.plus({ days: 1 })) {
      if (
        block.recurrence === 'WEEKLY' &&
        day.weekday !== templateStart.weekday
      )
        continue;

      const wall = DateTime.utc(day.year, day.month, day.day);
      const startWall = wall.set({
        hour: templateStart.hour,
        minute: templateStart.minute,
        second: templateStart.second,
      });
      const endWall = wall.plus({ days: daysSpanned }).set({
        hour: templateEnd.hour,
        minute: templateEnd.minute,
        second: templateEnd.second,
      });
      // A repeated leave window covers both occurrences. A gap advances the missing boundary
      // by the offset change, using Luxon's calendar conversion.
      const occurrenceStart =
        wallTimeCandidates(startWall, zone)[0] ??
        startWall.setZone(zone, { keepLocalTime: true });
      const occurrenceEnd =
        wallTimeCandidates(endWall, zone).at(-1) ??
        endWall.setZone(zone, { keepLocalTime: true });
      const start = Math.max(
        occurrenceStart.toMillis(),
        block.startTime.getTime(),
      );
      const end = Math.min(occurrenceEnd.toMillis(), until);
      if (start < end && start < slotEnd.getTime() && end > slotStart.getTime())
        return true;
    }
    return false;
  }
}
