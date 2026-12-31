import { barOf, isOn } from "./bar";
import { one, query } from "./db";
import { onPage, outermost, readGroups } from "./deckGroups";
import { total } from "./due";
import { SOURCES, typesWith } from "./sources";
import { isInside } from "./sources/deckLanguages";
import type { Connection, StudyDeck } from "./sources/types";

/**
 * How many cards are due in each connected app, for the menu, which is on every
 * page and cannot wait for the apps. The worker asks them along with its other
 * questions, and the numbers are kept until the next time.
 */

/** Also those that only say what is due, and take no answers from here. */
export const DUE_TYPES = typesWith((s) => s.study || s.due);

type Kept = { at: string; decks: { id: string; name: string; count: number; session?: boolean }[] };

/** An app that has not answered for this long says nothing about today. */
const FRESH = "12 hours";
const IS_FRESH = `(c.state->'due'->>'at')::timestamptz > now() - interval '${FRESH}'`;

/** Whether somebody's menu has a tab with that number on it. */
export const showsDue = (bar: unknown) => { const own = barOf(bar); return own.order.includes("cards") && isOn(own, "due"); };

const keep = (connection: string, due: Kept) => query("UPDATE connections SET state = state || jsonb_build_object('due', $2::jsonb) WHERE id::text = $1", [connection, JSON.stringify(due)]);

export function keepDue(connection: string, decks: StudyDeck[]) {
  return keep(connection, { at: new Date().toISOString(), decks: decks.map((d) => ({ id: d.id, name: d.name, count: total(d), ...(d.session && { session: true }) })).filter((d) => d.count > 0) });
}

/** After an answer in one deck, which says what is left in it. The decks around it have as many fewer. */
export async function keepDeckDue(connection: string, deck: { id: string; name: string }, count: number): Promise<void> {
  const due = (await one<{ due: Kept | null }>("SELECT state->'due' AS due FROM connections WHERE id::text = $1", [connection]))?.due;
  if (!due) return;
  // One with nothing left is not listed, until an answer in it is taken back.
  const own = due.decks.find((d) => d.id === deck.id) ?? { id: deck.id, name: deck.name, count: 0 }, fewer = own.count - count;
  if (fewer === 0) return;
  const decks = (due.decks.includes(own) ? due.decks : [...due.decks, own]).map((d) => (d === own || isInside(own.name, d.name) ? { ...d, count: Math.max(0, d.count - fewer) } : d));
  await keep(connection, { at: due.at, decks });
}

/** Asks an app, for somebody whose menu shows it. */
export async function askDue(connection: Connection): Promise<void> {
  const { study, due } = SOURCES[connection.type]!;
  if (!study && !due) return;
  if (!showsDue((await one<{ bar: unknown }>("SELECT bar FROM users WHERE id = $1", [connection.user_id]))?.bar)) return;
  await keepDue(connection.id, study?.waiting ? await study.waiting(connection) : study ? (await study.decks(connection)).decks : await due!.decks(connection));
}

/** Has the worker ask within seconds, for a tab that was just added. */
export const askDueSoon = (userId: string) => query("UPDATE connections SET last_polled_at = NULL WHERE user_id = $1 AND enabled AND type = ANY($2) AND NOT state ? 'due'", [userId, DUE_TYPES]);

/** What is due in each app, in the decks this person has on Flashcards. The numbers of a deck include those of the decks inside it. */
async function waitingIn(userId: string): Promise<{ id: string; type: string; decks: Kept["decks"] }[]> {
  const rows = await query<{ id: string; type: string; decks: Kept["decks"]; groups: unknown }>(
    `SELECT c.id::text, c.type, c.state->'due'->'decks' AS decks, u.deck_groups AS groups FROM connections c JOIN users u ON u.id = c.user_id WHERE c.user_id = $1 AND c.enabled AND ${IS_FRESH}`, [userId]);
  return rows.map(({ id, type, decks, groups }) => ({ id, type, decks: outermost(onPage(readGroups(groups), id, decks), (d, other) => isInside(d.name, other.name)) }));
}

export const dueCount = async (userId: string): Promise<number> => (await waitingIn(userId)).flatMap((app) => app.decks).reduce((sum, d) => sum + d.count, 0);

export type DueDeck = { connection: string; id: string; name: string; count: number };

/** The decks with the most cards due, without those inside another of them. Only in apps that can be answered in Zuke. */
export async function dueDecks(userId: string, most: number): Promise<DueDeck[]> {
  const apps = (await waitingIn(userId)).filter((app) => SOURCES[app.type]?.study);
  return apps.flatMap((app) => app.decks.filter((d) => d.count > 0).map(({ id, name, count }) => ({ connection: app.id, id, name, count }))).sort((a, b) => b.count - a.count).slice(0, most);
}
