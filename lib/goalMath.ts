import { dayLabel, plural } from "./format";
import { addDays } from "./time";

/** Where somebody's hours are heading, and what a day has to have for a total by a date. Safe in the browser, so a goal can be tried out before it is saved. */

export type Goal = {
  id: string; language: string; name: string; day: string;
  /** The total to have by then, if there is one. */
  hours: number | null;
  /** The day it counts from. Null for the first one in Zuke. */
  since: string | null;
  /** From before that. */
  hours_before: number;
  /** Whether what is left, spread over the days left, is the goal of each day. */
  sets_daily: boolean;
  shows_daily: boolean; shows_graph: boolean;
};

/** One without a total yet, a year from now. */
export const newGoal = (language: string, today: string): Goal => ({ id: "", language, name: "", day: addDays(today, 365), hours: null, since: null, hours_before: 0, sets_daily: false, shows_daily: true, shows_graph: false });

/** Each holds from its day on. */
export type GoalChange = { day: string; minutes: number };
/** Somebody's time in one language, a number of seconds for each day from the first to today. */
export type Past = { first: string; seconds: number[]; goals: GoalChange[] };
export const NO_PAST = (today: string): Past => ({ first: today, seconds: [0], goals: [] });

const DAY_MS = 86_400_000, MOST_MINUTES = 1440;
/** So many full days tell how much somebody does in a day now. */
export const PACE_DAYS = 30;

export const daysBetween = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / DAY_MS);
const later = (a: string, b: string) => (a > b ? a : b);

/** The goal of a day, in minutes. `changes` is in the order of its days. */
export const goalOn = (changes: GoalChange[], day: string) => (changes.findLast((c) => c.day <= day) ?? changes[0])?.minutes ?? 0;

export function secondsFrom({ first, seconds }: Past, from: string, to: string): number {
  const start = Math.max(0, daysBetween(first, from)), end = daysBetween(first, to);
  let sum = 0;
  for (let i = start; i <= end && i < seconds.length; i++) sum += seconds[i]!;
  return sum;
}

/** Seconds a day over the last full days, or over what there has been of today when it is the first one. */
export function paceOf(past: Past, today: string): number {
  const full = Math.min(PACE_DAYS, daysBetween(past.first, today));
  return full > 0 ? secondsFrom(past, addDays(today, -full), addDays(today, -1)) / full : secondsFrom(past, today, today);
}

/** Minutes a day from `day` on that make up what is missing by the end of the goal. Null for a day the goal does not reach. */
export function neededOn(goal: Pick<Goal, "day" | "hours" | "hours_before" | "since">, past: Past, day: string): number | null {
  const start = later(goal.since ?? past.first, day);
  if (goal.hours === null || day > goal.day || start > goal.day) return null;
  const missing = (goal.hours - goal.hours_before) * 3600 - secondsFrom(past, goal.since ?? past.first, addDays(day, -1));
  return Math.max(0, Math.ceil(missing / (daysBetween(start, goal.day) + 1) / 60));
}

/** The goal of a day that a total by a date sets. Before it begins, once it is reached, and after its date, it is the one somebody chose for every day. */
export function dailyOf(goal: Goal | undefined, past: Past, chosen: number, day: string): number {
  if (!goal?.sets_daily || (goal.since ?? past.first) > day) return chosen;
  return Math.min(MOST_MINUTES, neededOn(goal, past, day) || chosen);
}

export type Outlook = {
  /** The first day that counts, and how many there are until the date. */
  start: string; days: number;
  /** Of those, the ones that have begun, and the ones still to come with today. */
  begun: number; left: number;
  /** All in seconds, with the hours from before. */
  now: number; by: number; pace: number;
  /** Minutes a day from today on. Null without a total, or once it is over. */
  needed: number | null;
  /** Where the goal of each day leads. */
  daily: number;
};

export function outlook(goal: Goal, past: Past, today: string): Outlook {
  const start = goal.since ?? past.first, days = Math.max(1, daysBetween(start, goal.day) + 1);
  const begun = Math.min(days, Math.max(0, daysBetween(start, today) + 1)), left = today > goal.day ? 0 : days - Math.max(0, begun - 1);
  const before = goal.hours_before * 3600, end = today > goal.day ? goal.day : today;
  const now = before + (begun > 0 ? secondsFrom(past, start, end) : 0), pace = paceOf(past, today);
  const sofar = begun > 0 && left > 0 ? secondsFrom(past, today, today) : 0;
  // Today is over at the usual amount, or at more when there has been more already.
  const by = left === 0 ? now : begun > 0 ? now - sofar + Math.max(sofar, pace) + pace * (left - 1) : before + pace * left;
  let daily = before;
  for (let i = 0; i < begun; i++) daily += goalOn(past.goals, addDays(start, i)) * 60;
  return { start, days, begun, left, now, by, pace, needed: neededOn(goal, past, today), daily: daily + (days - begun) * goalOn(past.goals, today) * 60 };
}

/** What is between a time and a number of hours, in seconds. From 10 hours on a time shows without its minutes, and the two have to add up. */
export const apart = (seconds: number, hours: number) => Math.abs(hours * 3600 - (seconds >= 36_000 ? Math.floor(seconds / 3600) * 3600 : Math.round(seconds / 60) * 60));

/** "Jul 4", and with the year once it is far off. */
export const goalDay = (day: string, today: string) => dayLabel(day, { month: "short", day: "numeric", ...(Math.abs(daysBetween(today, day)) > 330 ? { year: "numeric" } : {}) });
/** One without a name goes by what it is about. */
export const goalName = (goal: Pick<Goal, "name" | "hours" | "day">, today: string) => goal.name || (goal.hours ? plural(goal.hours, "hour") : `By\u00a0${goalDay(goal.day, today)}`);
