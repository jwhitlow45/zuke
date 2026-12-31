import { query, type Queryable } from "./db";
import { NESTED } from "./sources/catalog";
import { isInside } from "./sources/deckLanguages";
import type { Connection, Deck } from "./sources/types";
import { isWanted } from "./voiceCounts";

/**
 * What is turned on or off for single decks, and followed by the decks inside.
 * Each such thing has a table with the decks somebody changed themselves: audio
 * from videos (deckAudio.ts) and voice recordings (cardRecordings.ts).
 */

type Table = "audio_decks" | "recorded_decks";
type Named = Pick<Deck, "id" | "name" | "key">;
/** The decks somebody turned on or off themselves, by key. */
type Switches = Record<string, boolean>;

export const deckKey = (deck: Named) => deck.key ?? deck.id;
const keyed = (deck: Named) => ({ name: deck.name, key: deckKey(deck) });
const isNested = (connection: Connection) => NESTED.includes(connection.type);

type Row = { deck: string; wanted: boolean };
const stored = (table: Table) => `SELECT deck, wanted FROM ${table} WHERE connection_id = $1`;
const switches = (rows: Row[]): Switches => Object.fromEntries(rows.map((r) => [r.deck, r.wanted]));
export const switchesOf = async (table: Table, connectionId: string) => switches(await query<Row>(stored(table), [connectionId]));

/** `decks` are all of the app. `otherwise` is for where nobody chose anything. */
export const isOn = (connection: Connection, deck: Named, decks: Named[], chosen: Switches, otherwise = false) => isWanted(keyed(deck), decks.map(keyed), chosen, isNested(connection), otherwise);

/** A deck and everything inside it. */
export const withInside = (connection: Connection, deck: Deck, decks: Deck[]): Deck[] => [deck, ...(isNested(connection) ? decks.filter((d) => isInside(d.name, deck.name)) : [])];

/** Turns a deck on or off, together with everything inside it. */
export async function turnDeck(db: Queryable, table: Table, connection: Connection, deck: Deck, decks: Deck[], on: boolean, otherwise = false): Promise<void> {
  await db.query(`DELETE FROM ${table} WHERE connection_id = $1 AND deck = ANY($2::text[])`, [connection.id, withInside(connection, deck, decks).map(deckKey)]);
  const others = switches((await db.query<Row>(stored(table), [connection.id])).rows);
  // Nothing to keep where it would be the same anyway.
  if (isOn(connection, deck, decks, others, otherwise) !== on) await db.query(`INSERT INTO ${table} (connection_id, deck, wanted) VALUES ($1, $2, $3)`, [connection.id, deckKey(deck), on]);
}
