import { DateTime } from 'luxon';

/**
 * Canonical date and time helpers for Jesmond 2.0 Business Availability and Appointments.
 * Provides timezone-resilient date string formatting and parsing.
 */

/**
 * Returns a local date in YYYY-MM-DD format regardless of UTC offset.
 */
export const formatLocalDate = (d: Date): string => {
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
};

/**
 * Extracts the calendar date (YYYY-MM-DD) from an ISO timestamp string.
 */
export const getItemDateString = (isoString: string): string => {
  if (!isoString) return "";
  if (isoString.includes("T")) {
    return isoString.split("T")[0];
  }
  return formatLocalDate(new Date(isoString));
};

/**
 * Extracts the time of day (HH:mm) from an ISO timestamp string.
 */
export const getItemTimeString = (isoString: string): string => {
  if (!isoString) return "";
  if (isoString.includes("T")) {
    const timePart = isoString.split("T")[1];
    return timePart.substring(0, 5);
  }
  const d = new Date(isoString);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
};

/**
 * Formats an ISO string into an Australian localized date: "Fri, 20 Nov 2026".
 */
export const formatDisplayDate = (isoString: string): string => {
  const dateStr = getItemDateString(isoString);
  if (!dateStr) return "";
  const [y, m, d] = dateStr.split("-").map(Number);
  const dateObj = new Date(y, m - 1, d);
  return dateObj.toLocaleDateString("en-AU", {
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric",
  });
};

export const DEFAULT_APPOINTMENT_TIMEZONE = "Australia/Sydney";

export function businessDate(value: string | Date, timezone = DEFAULT_APPOINTMENT_TIMEZONE): string {
  const date = typeof value === "string" ? new Date(value) : value;
  return DateTime.fromJSDate(date, { zone: timezone }).toISODate() ?? "";
}

export function businessTime(value: string, timezone = DEFAULT_APPOINTMENT_TIMEZONE): string {
  return DateTime.fromISO(value, { zone: timezone }).toFormat("HH:mm");
}

export function businessWallTimeToIso(date: string, time: string, timezone: string): string {
  const wall = date + "T" + time;
  const format = time.length === 5 ? "yyyy-MM-dd'T'HH:mm" : "yyyy-MM-dd'T'HH:mm:ss";
  const zoned = DateTime.fromISO(wall, { zone: timezone });
  if (!zoned.isValid || zoned.toFormat(format) !== wall || zoned.getPossibleOffsets().length !== 1) {
    throw new Error("Choose a valid, unambiguous time in " + timezone);
  }
  return zoned.toJSDate().toISOString();
}

export function formatAppointmentTime(
  value: string | Date,
  timezone: string | null | undefined,
  options: Intl.DateTimeFormatOptions,
): string {
  const date = typeof value === "string" ? new Date(value) : value;
  return date.toLocaleString("en-AU", {
    ...options,
    timeZone: timezone || DEFAULT_APPOINTMENT_TIMEZONE,
  });
}
