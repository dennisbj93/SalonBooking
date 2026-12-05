/** Display helpers. All instants arrive as UTC ISO strings and are shown in the location's time zone. */
export function minutesInZone(iso: string | number, timeZone: string): number {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
    .formatToParts(new Date(iso));
  const h = Number(parts.find((p) => p.type === 'hour')?.value ?? 0);
  const m = Number(parts.find((p) => p.type === 'minute')?.value ?? 0);
  return h * 60 + m;
}

export function fmtTime(iso: string | number, timeZone: string): string {
  return new Intl.DateTimeFormat('da-DK', { timeZone, hour: '2-digit', minute: '2-digit' }).format(new Date(iso));
}

export function fmtLongDate(date: string): string {
  const s = new Intl.DateTimeFormat('da-DK', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' })
    .format(new Date(`${date}T12:00:00Z`));
  return s.charAt(0).toUpperCase() + s.slice(1);
}

export function hhmm(minutes: number): string {
  return `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
}

export function todayInZone(timeZone: string): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone }).format(new Date());
}

export function shiftDate(date: string, days: number): string {
  const d = new Date(`${date}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** "tir. 8. dec." – for narrow screens. */
export function fmtShortDate(date: string): string {
  return new Intl.DateTimeFormat('da-DK', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' })
    .format(new Date(`${date}T12:00:00Z`));
}

/** "5. dec. 2026 kl. 14.32" – for documents such as invoices. */
export function fmtDateTime(iso: string | number, timeZone: string): string {
  return new Intl.DateTimeFormat('da-DK', { timeZone, day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })
    .format(new Date(iso));
}

/** "5. dec." in the given zone. */
export function fmtDay(iso: string | number, timeZone: string): string {
  return new Intl.DateTimeFormat('da-DK', { timeZone, day: 'numeric', month: 'short' }).format(new Date(iso));
}
