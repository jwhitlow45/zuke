import type { Connection, PollResult, TimedAnswer } from "./types";

/** An answer the app does not know of by then is one it never counted. */
const WAIT_MS = 86400_000;

export type StudyDay = { day: string; first: number; seconds: number; answers: number; estimated: boolean };

/**
 * What to log for each day. The app says what was answered, whether here or
 * elsewhere. An answer given here has its own time, and any other is taken to
 * have lasted `each` seconds. `left` is what the app has not heard of yet.
 */
export function studyDays(answered: { item: string; answers: number; at: number }[], timed: TimedAnswer[], each: number, dayOf: (at: number) => string): { days: StudyDay[]; left: TimedAnswer[] } {
  const days = new Map<string, StudyDay>(), waiting = timed.map((t) => ({ ...t }));
  const add = (at: number, seconds: number, answers: number, estimated: boolean) => {
    const day = dayOf(at), known = days.get(day) ?? { day, first: at, seconds: 0, answers: 0, estimated: false };
    days.set(day, { day, first: Math.min(known.first, at), seconds: known.seconds + seconds, answers: known.answers + answers, estimated: known.estimated || estimated });
  };
  for (const { at, ms } of timed) if (ms > 0) add(at, ms / 1000, 0, false);
  for (const { item, answers, at } of answered) {
    let elsewhere = answers;
    for (const t of waiting) {
      if (t.item !== item) continue;
      const here = Math.min(elsewhere, t.answers);
      elsewhere -= here;
      t.answers -= here;
    }
    add(at, elsewhere * each, answers, elsewhere > 0);
  }
  const heard = new Set(answered.map((a) => a.item));
  return { days: [...days.values()], left: waiting.filter((t) => t.answers > 0 && !heard.has(t.item) && Date.now() - t.at < WAIT_MS).map((t) => ({ ...t, ms: 0 })) };
}

/** These days as entries of an app that teaches only Japanese. `unit` is what it counts. */
export const studyEntries = (c: Connection, days: StudyDay[], { label, unit }: { label: string; unit: string }): NonNullable<PollResult["entries"]> =>
  days.map(({ day, first, seconds, answers, estimated }) => ({
    onDuplicate: "add",
    entry: {
      status: "logged", language: "ja", language_reason: `${label} teaches Japanese.`, category: "study", title: `${label} reviews`, series: label, source: c.type, occurred_at: new Date(first), seconds, estimated,
      units: answers, unit_name: unit, connection_id: c.id, external_id: `${c.type}:${c.id}:${day}`,
    },
  }));
