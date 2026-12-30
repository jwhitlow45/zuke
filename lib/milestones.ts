import { duration, plural, together } from "./format";
import { apart } from "./goalMath";
import { languageName } from "./languages";
import { periodBefore } from "./periods";
import { addDays } from "./time";

/**
 * Round numbers somebody reached, and the next ones ahead. Worked out from the
 * log each time and never stored, so a milestone moves to another day, or goes,
 * when entries are added, edited, or deleted later.
 */

export type MilestoneKind = "hours" | "days" | "words";
export type Milestone = { kind: MilestoneKind; count: number; /** For hours only. */ language?: string; day: string };
/** `left` is in the same unit as `count`, and `share` is how much of it is done. */
export type Ahead = Omit<Milestone, "day"> & { left: number; share: number };

export const milestoneName = ({ kind, count, language }: Omit<Milestone, "day">) =>
  kind === "hours" ? `${together(plural(count, "hour"))} ${together(`of ${languageName(language)}`)}` : kind === "days" ? `${together(plural(count, "day"))} ${together("in a row")}` : `${together(plural(count, "word"))} saved`;

/** "46h to go". Together with the time that is shown there, the hours make the number on the badge. */
export const leftOf = ({ kind, count, left }: Ahead) =>
  together(`${kind === "hours" ? duration(apart((count - left) * 3600, count)) : kind === "days" ? plural(left, "day") : left.toLocaleString("en")} to go`);

/** Past the last one it goes on in even steps, so there is always a next one. */
const STEPS: Record<MilestoneKind, { first: number[]; then: number }> = {
  hours: { first: [10, 25, 50, 100, 250, 500, 1000, 1500, 2000], then: 1000 },
  days: { first: [7, 30, 100, 365], then: 365 },
  words: { first: [50, 100, 250, 500, 1000], then: 1000 },
};
function step(kind: MilestoneKind, i: number): number {
  const { first, then } = STEPS[kind];
  return first[i] ?? first.at(-1)! + (i + 1 - first.length) * then;
}

/** How much there is to a badge, from 1 to 9. A year without a day missed is worth more than the fourth step of the hours. */
const LEVELS: Record<MilestoneKind, number[]> = { hours: [1, 2, 3, 4, 5, 6, 7, 8, 9], days: [1, 3, 5, 7, 8, 9], words: [1, 2, 3, 5, 6, 7, 8, 9] };
export function levelOf(kind: MilestoneKind, count: number): number {
  let i = 0;
  while (step(kind, i) < count) i++;
  return LEVELS[kind][i] ?? 9;
}

/** Goes through how high something stood on each day. */
function climb(kind: MilestoneKind, heights: { day: string; at: number }[], now: number, language?: string): { reached: Milestone[]; ahead: Ahead } {
  const reached: Milestone[] = [];
  for (const { day, at } of heights) while (at >= step(kind, reached.length)) reached.push({ kind, count: step(kind, reached.length), language, day });
  const count = step(kind, reached.length);
  return { reached, ahead: { kind, count, language, left: count - now, share: now / count } };
}

const soFar = ({ count, left }: Ahead) => count - left;

/**
 * `time` and `words` are in the order of their days, and `streak` is how many
 * days in a row it is now. Of several languages, only the one with the most
 * hours is ahead, because its badge is the one on top.
 */
export function milestones(time: { day: string; language: string; seconds: number }[], words: { day: string; count: number }[], streak: number): { reached: Milestone[]; ahead: Ahead[] } {
  const hours = [...Map.groupBy(time, (t) => t.language)].map(([language, rows]) => {
    let sum = 0;
    // In whole minutes, as every page shows it, so that nobody reads "100h" and is still told that some are missing.
    const heights = rows.map(({ day, seconds }) => ({ day, at: Math.round((sum += seconds) / 60) / 60 }));
    return climb("hours", heights, heights.at(-1)!.at, language);
  });
  const runs: { day: string; at: number }[] = [];
  for (const { day, seconds } of time) {
    const last = runs.at(-1);
    if (seconds > 0 && last?.day !== day) runs.push({ day, at: last && addDays(last.day, 1) === day ? last.at + 1 : 1 });
  }
  let saved = 0;
  const heights = words.map(({ day, count }) => ({ day, at: (saved += count) }));
  const all = [...hours.sort((a, b) => soFar(b.ahead) - soFar(a.ahead)), climb("days", runs, streak), climb("words", heights, saved)];
  return {
    reached: all.flatMap((c) => c.reached).sort((a, b) => a.day.localeCompare(b.day)),
    ahead: [...hours.slice(0, 1), ...all.slice(hours.length)].map((c) => c.ahead),
  };
}

export type Pile = { kind: MilestoneKind; /** Lowest first, so the last one lies on top. */ badges: Milestone[]; /** Missing for a month that is over. */ next: Ahead | null };
/** One pile of badges for each kind, with those it never had. Two languages can both have reached 10 hours, so equal numbers lie together, the older one below. */
export const pilesOf = (reached: Milestone[], ahead: Ahead[]): Pile[] =>
  (["days", "hours", "words"] as const).map((kind) => ({
    kind, badges: reached.filter((m) => m.kind === kind).sort((a, b) => a.count - b.count || a.day.localeCompare(b.day)), next: ahead.find((a) => a.kind === kind) ?? null,
  }));

/** The first number of a kind, for a pile that is still empty. */
export const firstOf = (kind: MilestoneKind) => step(kind, 0);

/** What Today says in one line: a milestone reached today, or the month or year that has just ended. */
export type News = { milestone: Milestone } | { ended: string };

const NEWS_FOR_DAYS = 3;
const RANK: MilestoneKind[] = ["hours", "days", "words"];

/** `days` are the ones with any time. */
export function newsOf(reached: Milestone[], days: string[], today: string): News | null {
  const [milestone] = reached.filter((m) => m.day === today).sort((a, b) => RANK.indexOf(a.kind) - RANK.indexOf(b.kind) || b.count - a.count);
  if (milestone) return { milestone };
  const month = periodBefore(today.slice(0, 7));
  if (Number(today.slice(8)) > NEWS_FOR_DAYS || !days.some((d) => d.startsWith(month))) return null;
  // In January it is the whole year, unless December was all there was of it.
  const year = month.slice(0, 4);
  return { ended: month.endsWith("-12") && days.some((d) => d.startsWith(year) && d < month) ? year : month };
}
