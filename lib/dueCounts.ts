import { barOf, isOn } from "./bar";
import { one, query } from "./db";
import { total } from "./due";
import { SOURCES } from "./sources";
import type { Connection, StudyDeck } from "./sources/types";

/**
 * How many cards are due in each connected app, for the menu, which is on every
 * page and cannot wait for the apps. The worker asks them along with its other
 * questions, and the numbers are kept until the next time.
 */

type Kept = { at: string; count: number; decks: { id: string; name: string; count: number }[] };

/** An app that has not answered for this long says nothing about today. */
const FRESH = "12 hours";
const IS_FRESH = `(state->'due'->>'at')::timestamptz > now() - interval '${FRESH}'`;

/** Whether somebody's menu has a tab with that number on it. */
export const showsDue = (bar: unknown) => { const own = barOf(bar); return own.order.includes("cards") && isOn(own, "due"); };

const isWithin = (deck: { name: string }, other: { name: string }) => deck.name.startsWith(`${other.name}::`);
/** The numbers of a deck include those of the decks inside it. */
const outermost = <T extends { name: string }>(decks: T[]) => decks.filter((d) => !decks.some((other) => isWithin(d, other)));

const keep = (connection: string, due: Kept) => query("UPDATE connections SET state = state || jsonb_build_object('due', $2::jsonb) WHERE id::text = $1", [connection, JSON.stringify(due)]);

export function keepDue(connection: string, decks: StudyDeck[]) {
  const all = decks.map((d) => ({ id: d.id, name: d.name, count: total(d) })), waiting = all.filter((d) => d.count > 0);
  return keep(connection, { at: new Date().toISOString(), count: outermost(waiting).reduce((sum, d) => sum + d.count, 0), decks: waiting });
}

/** After an answer in one deck, which says what is left in it. The decks around it have as many fewer. */
export async function keepDeckDue(connection: string, deck: { id: string; name: string }, count: number): Promise<void> {
  const due = (await one<{ due: Kept | null }>("SELECT state->'due' AS due FROM connections WHERE id::text = $1", [connection]))?.due;
  if (!due) return;
  // One with nothing left is not listed, until an answer in it is taken back.
  const own = due.decks.find((d) => d.id === deck.id) ?? { id: deck.id, name: deck.name, count: 0 }, fewer = own.count - count;
  if (fewer === 0) return;
  const decks = (due.decks.includes(own) ? due.decks : [...due.decks, own]).map((d) => (d === own || isWithin(own, d) ? { ...d, count: Math.max(0, d.count - fewer) } : d));
  await keep(connection, { ...due, count: outermost(decks).reduce((sum, d) => sum + d.count, 0), decks });
}

/** Asks an app, for somebody whose menu shows it. */
export async function askDue(connection: Connection): Promise<void> {
  const { study, due } = SOURCES[connection.type]!;
  if (!study && !due) return;
  if (!showsDue((await one<{ bar: unknown }>("SELECT bar FROM users WHERE id = $1", [connection.user_id]))?.bar)) return;
  await keepDue(connection.id, study?.waiting ? await study.waiting(connection) : study ? (await study.decks(connection)).decks : await due!.decks(connection));
}

/** Has the worker ask within seconds, for a tab that was just added. */
export const askDueSoon = (userId: string) => query("UPDATE connections SET last_polled_at = NULL WHERE user_id = $1 AND enabled AND type = ANY($2) AND NOT state ? 'due'", [userId, Object.entries(SOURCES).filter(([, s]) => s.study || s.due).map(([type]) => type)]);

export async function dueCount(userId: string): Promise<number> {
  return (await one<{ n: number }>(`SELECT COALESCE(sum((state->'due'->>'count')::int), 0)::int AS n FROM connections WHERE user_id = $1 AND enabled AND ${IS_FRESH}`, [userId]))!.n;
}

export type DueDeck = { connection: string; id: string; name: string; count: number };

/** The decks with the most cards due, without those inside another of them. Only in apps that can be answered in Zuke. */
export async function dueDecks(userId: string, most: number): Promise<DueDeck[]> {
  const rows = await query<{ id: string; type: string; due: Kept }>(`SELECT id::text, type, state->'due' AS due FROM connections WHERE user_id = $1 AND enabled AND ${IS_FRESH}`, [userId]);
  return rows.filter((r) => SOURCES[r.type]?.study).flatMap((r) => outermost(r.due.decks).filter((d) => d.count > 0).map((d) => ({ connection: r.id, ...d }))).sort((a, b) => b.count - a.count).slice(0, most);
}
