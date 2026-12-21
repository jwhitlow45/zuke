/** Calendar days in the user's time zone, where a day may start after midnight. */

const formatters = new Map<string, Intl.DateTimeFormat>();

function parts(date: Date, timezone: string) {
  let format = formatters.get(timezone);
  if (!format) {
    format = new Intl.DateTimeFormat("en-CA", {
      timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
    });
    formatters.set(timezone, format);
  }
  return Object.fromEntries(format.formatToParts(date).map((p) => [p.type, p.value])) as Record<string, string>;
}

/** The day an instant belongs to, as YYYY-MM-DD. The SQL in lib/stats.ts must agree with this. */
export function localDay(date: Date, timezone: string, dayStartHour: number): string {
  const p = parts(new Date(date.getTime() - dayStartHour * 3600_000), timezone);
  return `${p.year}-${p.month}-${p.day}`;
}

/** Minutes the zone is ahead of UTC at an instant. */
function offsetMinutes(date: Date, timezone: string): number {
  const p = parts(date, timezone);
  const asUtc = Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day), Number(p.hour), Number(p.minute), Number(p.second));
  return Math.round((asUtc - Math.floor(date.getTime() / 1000) * 1000) / 60_000);
}

/** The instant a local wall clock time happened. */
export function zonedTime(day: string, hour: number, minute: number, timezone: string): Date {
  const [y, m, d] = day.split("-").map(Number) as [number, number, number];
  const guess = Date.UTC(y, m - 1, d, hour, minute);
  // Twice, because the offset at the guess can differ from the offset at the answer near a clock change.
  const first = guess - offsetMinutes(new Date(guess), timezone) * 60_000;
  return new Date(guess - offsetMinutes(new Date(first), timezone) * 60_000);
}

export const dayStart = (date: Date, timezone: string, dayStartHour: number) =>
  zonedTime(localDay(date, timezone, dayStartHour), dayStartHour, 0, timezone);

export function addDays(day: string, count: number): string {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + count);
  return date.toISOString().slice(0, 10);
}

export function isTimezone(value: unknown): value is string {
  if (typeof value !== "string" || !value) return false;
  try {
    new Intl.DateTimeFormat("en", { timeZone: value });
    return true;
  } catch {
    return false;
  }
}
