import { dayLabel } from "./format";
import { addDays } from "./time";

/** What a page can look back on: a month, written "2026-11", or a whole year, written "2026". Safe in the browser. */

export const isYear = (period: string) => period.length === 4;

/** Its first and last day. */
export function daysOf(period: string): [first: string, last: string] {
  if (isYear(period)) return [`${period}-01-01`, `${period}-12-31`];
  // Four days after the 28th is in the next month, however long this one is.
  return [`${period}-01`, addDays(`${addDays(`${period}-28`, 4).slice(0, 7)}-01`, -1)];
}

/** The month before a month, or the year before a year. */
export const periodBefore = (period: string) => addDays(daysOf(period)[0], -1).slice(0, period.length);

/** Every month and year these days fall in, oldest first. */
export const periodsOf = (days: string[]) => [...new Set(days.flatMap((d) => [d.slice(0, 7), d.slice(0, 4)]))].sort();

/** "November 2026", or "2026" for the year. */
export const periodName = (period: string) => (isYear(period) ? period : dayLabel(`${period}-01`, { month: "long", year: "numeric" }));
/** "November", where the year goes without saying. */
export const shortName = (period: string) => (isYear(period) ? period : dayLabel(`${period}-01`, { month: "long" }));

/** Without a period it opens on the newest month. `play` starts its recap. */
export function recapHref(period: string | null, language: string | null, play = false) {
  const asked = [language && `language=${encodeURIComponent(language)}`, play && "play"].filter(Boolean).join("&");
  return `/recap${period ? `/${period}` : ""}${asked && `?${asked}`}`;
}
