import { Temporal } from 'temporal-polyfill';

/**
 * All instants are stored as epoch milliseconds (UTC). Rules such as opening
 * hours and working hours are expressed in the location's local wall-clock time
 * and expanded with Temporal, so DST transitions are handled correctly.
 */

/** ISO date `YYYY-MM-DD` + minutes after local midnight → epoch ms. */
export function localToEpoch(date: string, minutesOfDay: number, timeZone: string): number {
  // Wall-clock arithmetic: 09:00 means 09:00 on the clock, also on DST days.
  const days = Math.floor(minutesOfDay / 1440);
  const rest = minutesOfDay - days * 1440;
  const d = Temporal.PlainDate.from(date).add({ days });
  const plainTime = new Temporal.PlainTime(Math.floor(rest / 60), rest % 60);
  return d.toZonedDateTime({ timeZone, plainTime }).epochMilliseconds;
}

/** Wall-clock start (local midnight) of a date as epoch ms. */
export function startOfLocalDay(date: string, timeZone: string): number {
  return Temporal.PlainDate.from(date).toZonedDateTime({ timeZone }).epochMilliseconds;
}

/** Epoch ms → local date and minutes after local midnight. */
export function epochToLocal(epochMs: number, timeZone: string): { date: string; minutes: number } {
  const zdt = Temporal.Instant.fromEpochMilliseconds(epochMs).toZonedDateTimeISO(timeZone);
  return { date: zdt.toPlainDate().toString(), minutes: zdt.hour * 60 + zdt.minute };
}

/** ISO weekday, Monday = 1 … Sunday = 7. */
export function isoWeekday(date: string): number {
  return Temporal.PlainDate.from(date).dayOfWeek;
}

export function addDays(date: string, days: number): string {
  return Temporal.PlainDate.from(date).add({ days }).toString();
}

export function todayIn(timeZone: string, nowMs: number = Date.now()): string {
  return Temporal.Instant.fromEpochMilliseconds(nowMs).toZonedDateTimeISO(timeZone).toPlainDate().toString();
}

export const MINUTE = 60_000;
