/**
 * Clinic-local time.
 *
 * The server runs in UTC, so plain Date methods (getDay, setHours, getMonth)
 * roll over at 4-5 PM Pacific instead of midnight. Anything that depends on
 * "today", "this month", or the day of the week must use these helpers.
 */
export const CLINIC_TIME_ZONE = "America/Los_Angeles";

const partsFormat = new Intl.DateTimeFormat("en-US", {
  timeZone: CLINIC_TIME_ZONE,
  hourCycle: "h23",
  year: "numeric",
  month: "numeric",
  day: "numeric",
  hour: "numeric",
  minute: "numeric",
  second: "numeric",
});

function clinicParts(date: Date) {
  const parts: Record<string, number> = {};
  for (const { type, value } of partsFormat.formatToParts(date)) {
    if (type !== "literal") parts[type] = Number(value);
  }
  return parts as Record<"year" | "month" | "day" | "hour" | "minute" | "second", number>;
}

/** How far clinic wall-clock time is from UTC at this instant, in ms (negative in the US). */
function clinicOffsetMs(date: Date): number {
  const p = clinicParts(date);
  const wallClock = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  return wallClock - Math.floor(date.getTime() / 1000) * 1000;
}

/** The instant at which the given clinic calendar day begins. `month` is 1-12. */
function clinicMidnight(year: number, month: number, day: number): Date {
  const wallClock = Date.UTC(year, month - 1, day);
  // The first pass can use the wrong side of a daylight-saving change; the
  // second pass re-reads the offset at the corrected instant.
  const guess = wallClock - clinicOffsetMs(new Date(wallClock));
  return new Date(wallClock - clinicOffsetMs(new Date(guess)));
}

export function startOfClinicDay(date: Date = new Date()): Date {
  const { year, month, day } = clinicParts(date);
  return clinicMidnight(year, month, day);
}

export function startOfClinicMonth(date: Date = new Date()): Date {
  const { year, month } = clinicParts(date);
  return clinicMidnight(year, month, 1);
}

/** Day of the week at the clinic: 0 = Sunday ... 6 = Saturday. */
export function clinicDayOfWeek(date: Date = new Date()): number {
  const { year, month, day } = clinicParts(date);
  return new Date(Date.UTC(year, month - 1, day)).getUTCDay();
}

/** e.g. "December" */
export function clinicMonthName(date: Date = new Date()): string {
  return date.toLocaleDateString("en-US", { month: "long", timeZone: CLINIC_TIME_ZONE });
}

/** e.g. "2:14 PM" */
export function formatClinicTime(date: Date): string {
  return date.toLocaleTimeString("en-US", {
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
    timeZone: CLINIC_TIME_ZONE,
  });
}
