import { localDay } from "../time";
import { lookUp, readShelf, call, type Standing } from "./jpdbApi";
import { studyDays } from "./studyDays";
import type { Connection, LearnedCard, PollContext, PollResult } from "./types";

/**
 * Reviews done on jpdb, which tells nobody of them. A word that was due and is
 * not anymore was reviewed since the last look. That is one answer for each
 * word, however often it came back before it was right, and how long it took is
 * an estimate, unless it was answered in Zuke.
 */

const READ_EVERY_MS = 3600_000;
const DEFAULT_SECONDS_PER_ANSWER = 8;
/** Learning more new words than this in a day is a deck that was brought in from elsewhere. */
const MOST_NEW_A_DAY = 100;
const DAY_MS = 86400_000;
/** Reviews found within this long of the last look are put at the time of that look, so that those before midnight stay with their day. */
const CLOSE_MS = 2 * 3600_000;

/** `due` holds the word's date in minutes, which is plenty and keeps it short for thousands of words. */
type State = { due: Record<string, number>; readAt: string; lookAgain: boolean };
const minutes = (ms: number) => Math.round(ms / 60_000);

/** Which words were answered between two looks. */
export function answeredSince(before: Record<string, number>, words: Map<string, Standing>, then: number, now: number): string[] {
  const reviewed: string[] = [], learned: string[] = [];
  for (const [key, { states, due }] of words) {
    const had = before[key];
    if (had === undefined) { if (due !== null && states.some((s) => s === "learning" || s === "failed")) learned.push(key); }
    else if (had <= minutes(now) && due !== null && minutes(due) !== had) reviewed.push(key);
  }
  return learned.length > MOST_NEW_A_DAY * Math.max(1, (now - then) / DAY_MS) ? reviewed : [...reviewed, ...learned];
}

export async function pollJpdb(c: Connection, { timezone, dayStartHour, timed }: PollContext): Promise<PollResult> {
  const had = c.state as Partial<State>, then = Date.parse(had.readAt ?? "") || 0, now = Date.now();
  if (!had.lookAgain && now - then < READ_EVERY_MS) {
    await call(c, "ping");
    return {};
  }
  const { words } = await readShelf(c);
  const state: State = { due: Object.fromEntries([...words].flatMap(([key, { due }]) => (due === null ? [] : [[key, minutes(due)]]))), readAt: new Date(now).toISOString(), lookAgain: false };
  // The first look only records where things stand.
  const at = now - then < CLOSE_MS ? then : now, here = (await timed?.()) ?? [];
  const answered = had.due && then ? answeredSince(had.due, words, then, now).map((item) => ({ item, answers: 1, at })) : [...new Map(here.filter((t) => t.answers).map((t) => [t.item, t])).values()];
  // Not more than the time that has passed.
  const each = Math.min(Number(c.config.secondsPerAnswer) || DEFAULT_SECONDS_PER_ANSWER, (now - then) / 1000 / Math.max(1, answered.length));
  const { days, left } = studyDays(answered, here, each, (when) => localDay(new Date(when), timezone, dayStartHour));
  return {
    state,
    timed: { read: here.length, left },
    entries: days.map(({ day, first, seconds, answers, estimated }) => ({
      onDuplicate: "add",
      entry: {
        status: "logged", language: "ja", language_reason: "jpdb teaches Japanese.", category: "study", title: "jpdb reviews", series: "jpdb", source: "jpdb", occurred_at: new Date(first), seconds, estimated,
        units: answers, unit_name: "reviews", connection_id: c.id, external_id: `jpdb:${c.id}:${day}`,
      },
    })),
  };
}

export async function learnedInJpdb(c: Connection, languages: string[], had: Set<string>): Promise<{ cards: string[]; added: LearnedCard[] }> {
  if (!languages.includes("ja")) return { cards: [], added: [] };
  const { words } = await readShelf(c);
  // A known word that is due again says only that it is due.
  const cards = [...words].filter(([key, { states }]) => states.includes("known") || states.includes("never-forget") || (states.includes("due") && had.has(key))).map(([key]) => key);
  const said = await lookUp<[string, string]>(c, cards.filter((key) => !had.has(key)), ["spelling", "reading"]);
  return { cards, added: [...said].map(([card, fields]) => ({ card, kind: "vocabulary", fields })) };
}
