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
  const p = parts(date, timezone);
  const day = `${p.year}-${p.month}-${p.day}`;
  return Number(p.hour) < dayStartHour ? addDays(day, -1) : day;
}

/** Minutes the zone is ahead of UTC at an instant. */
function offsetMinutes(date: Date, timezone: string): number {
  const p = parts(date, timezone);
  const asUtc = Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day), Number(p.hour), Number(p.minute), Number(p.second));
  return Math.round((asUtc - Math.floor(date.getTime() / 1000) * 1000) / 60_000);
}

/**
 * The instant a local wall clock time happened: the first one when clocks go back
 * over it, and just as long after the jump when they skip it. So the hour a day
 * starts gives the first moment of that day, as localDay() sees it.
 */
export function zonedTime(day: string, hour: number, minute: number, timezone: string): Date {
  const [y, m, d] = day.split("-").map(Number) as [number, number, number];
  const guess = Date.UTC(y, m - 1, d, hour, minute);
  // The zone's offset a day to each side, which is past any clock change close enough to matter.
  const using = (away: number) => { const offset = offsetMinutes(new Date(guess + away), timezone); return { offset, at: new Date(guess - offset * 60_000) }; };
  const before = using(-86_400_000), after = using(86_400_000);
  return ([before, after].find((c) => offsetMinutes(c.at, timezone) === c.offset) ?? before).at;
}

/** An instant as a browser's date and time box wants it, in the person's own zone rather than the browser's. */
export function wallClock(date: Date, timezone: string): string {
  const p = parts(date, timezone);
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`;
}

/** "7:30 pm" in the person's own zone. Worked out on the server, so the page and the browser never disagree. */
export const timeOfDay = (date: Date, timezone: string): string => date.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: timezone }).toLowerCase();

/** The instant for what a date and time box holds. */
export const fromWallClock = (value: string, timezone: string): Date => {
  const [day, time] = value.split("T") as [string, string];
  const [hour, minute] = time.split(":").map(Number) as [number, number];
  return zonedTime(day, hour, minute, timezone);
};

const isDay = (y: number, m: number, d: number) => { const date = new Date(Date.UTC(y, m - 1, d)); return date.getUTCMonth() === m - 1 && date.getUTCDate() === d; };

/** Reads a date from a spreadsheet, in the person's own zone unless it names another. Null when there is no such day. */
export function readDate(text: string, timezone: string): { at: Date; hasTime: boolean } | null {
  if (/^\d{4}-\d\d-\d\dT.*(Z|[+-]\d\d:?\d\d)$/.test(text)) {
    const at = new Date(text);
    return Number.isNaN(at.getTime()) ? null : { at, hasTime: true };
  }
  const iso = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[T ]+(.+))?$/.exec(text);
  const local = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})(?:[, ]+(.+))?$/.exec(text);
  let y: number, m: number, d: number, clock: string | undefined;
  if (iso) [y, m, d, clock] = [Number(iso[1]), Number(iso[2]), Number(iso[3]), iso[4]];
  else if (local) {
    // Month first, as American spreadsheets write it, unless that cannot be a month.
    const [a, b] = [Number(local[1]), Number(local[2])];
    [m, d] = a > 12 ? [b, a] : [a, b];
    [y, clock] = [Number(local[3]), local[4]];
  } else {
    const named = new Date(text);
    if (Number.isNaN(named.getTime())) return null;
    [y, m, d] = [named.getFullYear(), named.getMonth() + 1, named.getDate()];
    if (named.getHours() || named.getMinutes()) clock = `${named.getHours()}:${named.getMinutes()}`;
  }
  if (!isDay(y, m, d)) return null;
  const day = `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
  // Noon, so a date with no time cannot slide into a neighboring day.
  if (!clock) return { at: zonedTime(day, 12, 0, timezone), hasTime: false };
  const time = /^(\d{1,2}):(\d{1,2})(?::\d{1,2}(?:\.\d+)?)?\s*(am|pm)?$/i.exec(clock);
  const hour = time ? (Number(time[1]) % (time[3] ? 12 : 24)) + (time[3]?.toLowerCase() === "pm" ? 12 : 0) : NaN;
  if (!time || Number(time[1]) > 24 || Number(time[2]) > 59) return null;
  return { at: zonedTime(day, hour, Number(time[2]), timezone), hasTime: true };
}

export const dayStart = (date: Date, timezone: string, dayStartHour: number) =>
  zonedTime(localDay(date, timezone, dayStartHour), dayStartHour, 0, timezone);

export function addDays(day: string, count: number): string {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + count);
  return date.toISOString().slice(0, 10);
}

export function isTimezone(value: unknown): value is string {
  // Postgres reads a bare offset such as "+09:00" the other way round, so its days would differ from localDay().
  if (typeof value !== "string" || !value || /^[+-]/.test(value)) return false;
  try {
    new Intl.DateTimeFormat("en", { timeZone: value });
    return true;
  } catch {
    return false;
  }
}
