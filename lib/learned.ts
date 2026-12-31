import type { WordFields } from "./cardText";
import { japaneseCards, narrow, readingShown } from "./cardWords";
import { open } from "./connections";
import { query } from "./db";
import { dictionaryReady, lookupAt } from "./dictionary";
import { SOURCES, typesWith } from "./sources";
import type { Connection, LearnedCard } from "./sources/types";
import { fieldsFor, forgetFields, lookAgain, saveRead } from "./wordFields";

/** Which words somebody remembers already, read from their flashcards in other apps. */

const LANGUAGES = ["ja"];

/** The dictionary's number for the word of each card, or null for one it does not have. `known` has the fields that have the words. */
export async function wordsOnCards(cards: LearnedCard[], known: WordFields): Promise<Map<string, number | null>> {
  const found = new Map<string, number | null>(cards.map((c) => [c.card, null]));
  for (const on of await japaneseCards(cards, known)) {
    // 生 is several words, and the kana elsewhere on the card tells which.
    const left = narrow([...on.rootOf.keys()], (e) => readingShown(on, e) !== undefined);
    const chosen = left.length > 1 ? (await lookupAt(on.from, "", "ja")).results.find((r) => left.some((e) => e.id === r.id))?.id : undefined;
    found.set(on.card.card, chosen ?? (left.find((e) => e.common) ?? left[0]!).id);
  }
  return found;
}

/** Goes up when the words of cards would come out differently, so that all of them are read again. */
const RULES = 5;

/** Reads the cards of one connection again. Those already read are only checked for being remembered still. */
export async function readLearned(connection: Connection): Promise<void> {
  const same = connection.state.learnedBy === RULES;
  if (same) await lookAgain(connection);
  const had = new Set(!same ? [] : (await query<{ card: string }>("SELECT card FROM learned_cards WHERE connection_id = $1", [connection.id])).map((r) => r.card));
  const { cards, added } = await SOURCES[connection.type]!.learned!(connection, LANGUAGES, had);
  if (!same) await forgetFields(connection, "ja");
  const fields = await fieldsFor(connection, "ja", added, false), words = await wordsOnCards(added, fields);
  await saveRead(connection, fields, async (db) => {
    await db.query("DELETE FROM learned_cards WHERE connection_id = $1 AND card <> ALL($2::text[])", [connection.id, cards]);
    await db.query("INSERT INTO learned_cards (connection_id, card, entry_id) SELECT $1, * FROM unnest($2::text[], $3::int[]) ON CONFLICT (connection_id, card) DO UPDATE SET entry_id = EXCLUDED.entry_id", [connection.id, [...words.keys()], [...words.values()]]);
    await db.query("UPDATE connections SET state = state || $2::jsonb WHERE id = $1", [connection.id, JSON.stringify({ learnedAt: new Date().toISOString(), learnedBy: RULES })]);
  });
}

const HOURS = 3;
const TYPES = typesWith((s) => s.learned);
/** Nobody is told when this fails, since the reviews are counted all the same, and whatever is wrong shows there too. */
const retryAt = new Map<string, number>();

/** For the worker: reads the connection that was read the longest ago, if any is due. */
export async function readNextLearned(): Promise<void> {
  if (!(await dictionaryReady("ja"))) return;
  const rows = await query<Parameters<typeof open>[0]>(
    `SELECT * FROM connections WHERE enabled AND type = ANY($1) AND last_error IS NULL AND last_ok_at IS NOT NULL
     AND (COALESCE((state->>'learnedAt')::timestamptz, 'epoch') < now() - make_interval(hours => $2) OR (state->>'learnedBy')::int IS DISTINCT FROM $3) ORDER BY state->>'learnedAt' NULLS FIRST`, [TYPES, HOURS, RULES],
  );
  const row = rows.find((r) => Date.now() >= (retryAt.get(r.id) ?? 0));
  if (!row) return;
  retryAt.set(row.id, Date.now() + 3600_000);
  await readLearned(open(row));
  retryAt.delete(row.id);
}
