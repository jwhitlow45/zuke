import { query } from "./db";
import type { DictionaryData } from "./dictionary";

export type JapaneseEntry = { id: number; common: boolean; data: DictionaryData };

/** For many more, Postgres reads the whole table instead of its index, which takes ten times as long. */
const TERMS_AT_ONCE = 1000;

/** What the dictionary has under each of these spellings and readings. One it does not have is left out. */
export async function entriesOf(terms: string[]): Promise<Map<string, JapaneseEntry[]>> {
  const found = new Map<string, JapaneseEntry[]>();
  for (let at = 0; at < terms.length; at += TERMS_AT_ONCE) {
    const rows = await query<JapaneseEntry & { term: string }>(
      "SELECT t.term, e.id, e.common, e.data FROM dictionary_terms t JOIN dictionary_entries e ON e.id = t.entry_id WHERE t.term = ANY($1::text[]) ORDER BY e.id", [terms.slice(at, at + TERMS_AT_ONCE)],
    );
    for (const [term, entries] of Map.groupBy(rows, (r) => r.term)) found.set(term, entries);
  }
  return found;
}

export const entriesById = async (ids: number[]) => new Map((await query<JapaneseEntry>("SELECT id, common, data FROM dictionary_entries WHERE id = ANY($1::int[])", [[...new Set(ids)]])).map((e) => [e.id, e]));
