import { BadRequestException } from '@nestjs/common';
import { DateTime, IANAZone } from 'luxon';

export const DEFAULT_APPOINTMENT_TIMEZONE = 'Australia/Sydney';
const WALL_FORMAT = "yyyy-MM-dd'T'HH:mm:ss.SSS";

export function appointmentTimezone(configured?: string | null): string {
  const zone = configured || DEFAULT_APPOINTMENT_TIMEZONE;
  if (!IANAZone.isValidZone(zone)) {
    throw new BadRequestException(
      'Business timezone must be a valid IANA timezone',
    );
  }
  return zone;
}

/** Interpret the fields of a UTC calendar placeholder as wall time in zone. */
export function wallTimeCandidates(wall: DateTime, zone: string): DateTime[] {
  const value = wall.toFormat(WALL_FORMAT);
  const zoned = DateTime.fromISO(value, { zone });
  if (!zoned.isValid || zoned.toFormat(WALL_FORMAT) !== value) return [];
  return zoned.getPossibleOffsets().sort((a, b) => a.toMillis() - b.toMillis());
}

export function businessDate(date: string, zone: string): DateTime {
  const day = DateTime.fromISO(date, { zone });
  if (!day.isValid || day.toISODate() !== date) {
    throw new BadRequestException('Invalid date format. Expected YYYY-MM-DD');
  }
  return day.startOf('day');
}

export function localScheduleWindow(start: Date, end: Date, zone: string) {
  const localStart = DateTime.fromJSDate(start, { zone });
  const localEnd = DateTime.fromJSDate(end, { zone });
  const days = localEnd
    .startOf('day')
    .diff(localStart.startOf('day'), 'days').days;
  return {
    dayOfWeek: localStart.weekday % 7,
    startMins: localStart.hour * 60 + localStart.minute,
    endMins: days * 1440 + localEnd.hour * 60 + localEnd.minute,
  };
}

/** Appointment writes and the picker exclude repeated endpoints and rollback crossings. */
export function isUnambiguousScheduleInterval(
  start: Date,
  end: Date,
  zone: string,
): boolean {
  const localStart = DateTime.fromJSDate(start, { zone });
  const localEnd = DateTime.fromJSDate(end, { zone });
  return (
    start < end &&
    localStart.offset <= localEnd.offset &&
    localStart.getPossibleOffsets().length === 1 &&
    localEnd.getPossibleOffsets().length === 1
  );
}
