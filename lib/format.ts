/** Durations and dates as text. Safe in the browser and on the server. */

/** Joins words that read as one thing, so a line never breaks between a number and its unit. */
export const together = (text: string) => text.replaceAll(" ", "\u00a0");

export function duration(seconds: number): string {
  return minutesText(Math.round(seconds / 60), seconds > 0);
}

/** Rounds the running total on both sides of some time, so neighbors never round the same half minute twice. */
export const minutesBetween = (before: number, seconds: number) => Math.round((before + seconds) / 60) - Math.round(before / 60);

/** Whole minutes rounded elsewhere, such as rows rounded to add up to their total. `some` says there was any time at all. */
export function minutesText(minutes: number, some = minutes > 0): string {
  if (some && minutes === 0) return "<1m";
  if (minutes < 60) return `${minutes}m`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  // Past ten hours the minutes stop mattering and only make the number harder to read.
  return h >= 10 || m === 0 ? `${h.toLocaleString("en")}h` : together(`${h}h ${m}m`);
}

/** One for each way to write a day. Safari takes so long to make one that a graph of a year stuttered under a finger. */
const formatters = new Map<string, Intl.DateTimeFormat>();

/** "2026-12-21" is a calendar day, not an instant, so it is formatted in UTC to keep it from shifting. */
export function dayLabel(day: string, options: Intl.DateTimeFormatOptions = { month: "short", day: "numeric" }): string {
  const key = JSON.stringify(options);
  let format = formatters.get(key);
  if (!format) formatters.set(key, (format = new Intl.DateTimeFormat("en", { ...options, timeZone: "UTC" })));
  return together(format.format(new Date(`${day}T00:00:00Z`)));
}

export const clock = (seconds: number) => {
  const s = Math.max(0, Math.floor(seconds));
  const h = Math.floor(s / 3600);
  const mm = String(Math.floor((s % 3600) / 60)).padStart(h ? 2 : 1, "0");
  return `${h ? `${h}:` : ""}${mm}:${String(s % 60).padStart(2, "0")}`;
};

export const fileSize = (bytes: number) => together(bytes < 1000 ? `${bytes} bytes` : bytes < 1e6 ? `${Math.round(bytes / 1000)} KB` : bytes < 1e9 ? `${(bytes / 1e6).toFixed(1)} MB` : `${(bytes / 1e9).toFixed(1)} GB`);

export const plural = (count: number, one: string, many = `${one}s`) => together(`${count.toLocaleString("en")} ${count === 1 ? one : many}`);
