import type { PoolClient } from "pg";
import { ENOUGH, type WordFields } from "./cardText";
import { fieldsOn, kindKey } from "./cardWords";
import { transaction } from "./db";
import { SOURCES } from "./sources";
import type { Connection, LearnedCard } from "./sources/types";

/**
 * Which field has the word, for each kind of card in an app. It is found once
 * and kept with the connection, for known words, recordings, and accents alike.
 * -1 is kept where no field had one when it was last looked for.
 */

/** A deck can begin with kana or whole sentences and get to its words later. */
const LOOK_AGAIN_MS = 3 * 3600_000;
const lookedAt = new Map<string, number>();

const keptFor = (connection: Connection) => (connection.state.wordFields ?? {}) as WordFields;

/** The field for each kind among these cards. A few cards say little about their kind, so all of it is looked at where the app can show it. With `rest`, also decks nobody has chosen a language for. */
export async function fieldsFor(connection: Connection, language: string, cards: LearnedCard[], rest: boolean): Promise<WordFields> {
  const kept = keptFor(connection), { alike } = SOURCES[connection.type]!, looked: LearnedCard[] = [], sure: string[] = [], fields: WordFields = {};
  for (const [kind, some] of Map.groupBy(cards, (c) => c.kind)) {
    const key = kindKey(language, kind), before = kept[key], name = `${connection.id} ${key}`, few = some.length < ENOUGH;
    const canAsk = alike && Date.now() - (lookedAt.get(name) ?? 0) >= LOOK_AGAIN_MS;
    if (before !== undefined && (before >= 0 || (few && !canAsk))) { fields[key] = before; continue; }
    // Those at hand can be among them, and would count twice if the two were put together.
    const more = few && alike ? await alike(connection, kind, language, rest) : [], most = more.length > some.length ? more : some;
    looked.push(...most);
    if (most.length < ENOUGH) continue;
    sure.push(key);
    lookedAt.set(name, Date.now());
  }
  if (!looked.length) return fields;
  const found = await fieldsOn(looked, language), changed = sure.filter((key) => found[key] !== kept[key]);
  if (changed.length) await keep(connection, Object.fromEntries(changed.map((key) => [key, found[key]!])));
  return { ...fields, ...found };
}

/** Another process can find a field at the same time, so they are added to those that are kept. */
async function keep(connection: Connection, fields: WordFields): Promise<void> {
  const before = keptFor(connection);
  await transaction(async (db) => {
    await db.query("UPDATE connections SET state = state || jsonb_build_object('wordFields', COALESCE(state->'wordFields', '{}') || $2::jsonb) WHERE id = $1", [connection.id, JSON.stringify(fields)]);
    if (Object.keys(fields).some((key) => before[key] === -1)) await readAgain(db, connection);
  });
  connection.state.wordFields = { ...before, ...fields };
}

/** Cards on which no word was found may have one after all. */
async function readAgain(db: PoolClient, connection: Connection): Promise<void> {
  await db.query("DELETE FROM learned_cards WHERE connection_id = $1 AND entry_id IS NULL", [connection.id]);
  await db.query("UPDATE card_recordings SET state = 'unread' WHERE connection_id = $1 AND state = 'waiting' AND says = '{}'", [connection.id]);
}

/** For when what counts as a word on a card has changed. */
export async function forgetFields(connection: Connection, language: string): Promise<void> {
  const kept = keptFor(connection), out = Object.keys(kept).filter((key) => key.startsWith(kindKey(language, "")));
  await transaction(async (db) => {
    await db.query("UPDATE connections SET state = jsonb_set(state, '{wordFields}', COALESCE(state->'wordFields', '{}') - $2::text[]) WHERE id = $1", [connection.id, out]);
    await readAgain(db, connection);
  });
  connection.state.wordFields = Object.fromEntries(Object.entries(kept).filter(([key]) => !out.includes(key)));
}
