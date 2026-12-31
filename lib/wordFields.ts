import { ENOUGH, type WordFields } from "./cardText";
import { fieldsOn, kindKey } from "./cardWords";
import { one, transaction, type Queryable } from "./db";
import { SOURCES } from "./sources";
import type { Connection, LearnedCard } from "./sources/types";

/**
 * Which field has the word, for each kind of card in an app. It is found once
 * and kept with the connection, for known words, recordings, and accents alike.
 * -1 is kept where no field had one when it was last looked for.
 */

const keptFor = (connection: Connection) => (connection.state.wordFields ?? {}) as WordFields;
const isFound = (field: number | undefined) => field !== undefined && field >= 0;
const pick = (fields: WordFields, keys: string[]): WordFields => Object.fromEntries(keys.map((key) => [key, fields[key]!]));

/** The field for each kind among these cards. A few cards say little about their kind, so others of it are looked at with them. With `rest`, also those in decks nobody has chosen a language for. */
export async function fieldsFor(connection: Connection, language: string, cards: LearnedCard[], rest: boolean): Promise<WordFields> {
  const { alike } = SOURCES[connection.type]!, kept = keptFor(connection), kinds = Map.groupBy(cards, (c) => c.kind), fields: WordFields = {};
  for (const [kind, some] of kinds) {
    const key = kindKey(language, kind), before = kept[key];
    // An app that fills in its cards itself has the word first.
    if (!alike) fields[key] = 0;
    // Many at once can show a field that was not there before. Until then `lookAgain` looks for it.
    else if (before !== undefined && (isFound(before) || some.length < ENOUGH)) fields[key] = before;
    else continue;
    kinds.delete(kind);
  }
  const few = [...kinds].filter(([, some]) => some.length < ENOUGH).map(([kind]) => kind);
  if (few.length) for (const [kind, more] of Map.groupBy(await alike!(connection, few, language, rest), (c) => c.kind)) {
    // Those at hand can be among them, and would count twice if the two were put together.
    if (more.length > kinds.get(kind)!.length) kinds.set(kind, more);
  }
  return { ...fields, ...(await find(connection, language, kinds)) };
}

/** Looks for the field, and keeps what it finds for the kinds with enough cards to tell. */
async function find(connection: Connection, language: string, kinds: Map<string, LearnedCard[]>): Promise<WordFields> {
  if (!kinds.size) return {};
  const found = await fieldsOn([...kinds.values()].flat(), language), sure = [...kinds].filter(([, some]) => some.length >= ENOUGH).map(([kind]) => kindKey(language, kind));
  return sure.length ? { ...found, ...pick(await keep(connection, pick(found, sure)), sure) } : found;
}

/** What is kept by now, which can be more than when the connection was loaded. It stays as it is until the transaction is over. */
const lockFields = async (db: Queryable, id: string) => (await db.query<{ fields: WordFields | null }>("SELECT state->'wordFields' AS fields FROM connections WHERE id = $1 FOR UPDATE", [id])).rows[0]?.fields ?? {};
const store = (db: Queryable, connection: Connection, fields: WordFields) => db.query("UPDATE connections SET state = state || jsonb_build_object('wordFields', $2::jsonb) WHERE id = $1", [connection.id, JSON.stringify(fields)]);

/** A field another process found stays. */
async function keep(connection: Connection, fields: WordFields): Promise<WordFields> {
  return connection.state.wordFields = await transaction(async (db) => {
    const before = await lockFields(db, connection.id), fresh = Object.keys(fields).filter((key) => isFound(fields[key]) && !isFound(before[key]));
    const now = { ...fields, ...before, ...pick(fields, fresh) };
    await store(db, connection, now);
    if (fresh.length) await readAgain(db, connection);
    return now;
  });
}

/** Cards on which no word was found may have one after all. */
async function readAgain(db: Queryable, connection: Connection): Promise<void> {
  await db.query("DELETE FROM learned_cards WHERE connection_id = $1 AND entry_id IS NULL", [connection.id]);
  await db.query("UPDATE card_recordings SET state = 'unread' WHERE connection_id = $1 AND state = 'waiting' AND says = '{}'", [connection.id]);
}

/** Saves what was found on cards with these fields. Where another process has kept another field meanwhile, they are read once more. */
export async function saveRead(connection: Connection, fields: WordFields, save: (db: Queryable) => Promise<unknown>): Promise<void> {
  await transaction(async (db) => {
    const now = await lockFields(db, connection.id);
    await save(db);
    if (Object.keys(fields).some((key) => isFound(now[key]) && fields[key] !== now[key])) await readAgain(db, connection);
    connection.state.wordFields = now;
  });
}

const LOOK_AGAIN_MS = 3 * 3600_000;
const lookedAt = new Map<string, number>();

/** A deck can begin with kana or whole sentences and get to its words later, so kinds without a field are looked at again now and then. */
export async function lookAgain(connection: Connection): Promise<void> {
  const { alike } = SOURCES[connection.type]!, name = (key: string) => `${connection.id} ${key}`;
  const due = Object.entries(keptFor(connection)).filter(([key, field]) => !isFound(field) && Date.now() - (lookedAt.get(name(key)) ?? 0) >= LOOK_AGAIN_MS).map(([key]) => key);
  if (!alike || !due.length) return;
  const main = await one<{ language: string }>("SELECT language FROM user_languages WHERE user_id = $1 ORDER BY position LIMIT 1", [connection.user_id]);
  for (const [language, keys] of Map.groupBy(due, (key) => key.slice(0, key.indexOf("/")))) {
    const cards = await alike(connection, keys.map((key) => key.slice(language.length + 1)), language, language === main?.language);
    const kinds = Map.groupBy(cards, (c) => c.kind), found = await find(connection, language, kinds);
    // Most of its cards are gone, and what is left says too little to keep anything.
    const few = keys.filter((key) => (kinds.get(key.slice(language.length + 1))?.length ?? 0) < ENOUGH);
    if (few.length) await drop(connection, (key, field) => few.includes(key) && !isFound(field), few.some((key) => isFound(found[key])));
    for (const key of keys) lookedAt.set(name(key), Date.now());
  }
}

/** For when what counts as a word on a card has changed. */
export const forgetFields = (connection: Connection, language: string) => drop(connection, (key) => key.startsWith(kindKey(language, "")), true);

async function drop(connection: Connection, goes: (key: string, field: number) => boolean, again: boolean): Promise<void> {
  connection.state.wordFields = await transaction(async (db) => {
    const now = Object.fromEntries(Object.entries(await lockFields(db, connection.id)).filter(([key, field]) => !goes(key, field)));
    await store(db, connection, now);
    if (again) await readAgain(db, connection);
    return now;
  });
}
