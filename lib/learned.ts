import { open } from "./connections";
import { cut, withoutTags } from "./cut";
import { query, transaction } from "./db";
import { dictionaryReady, lookupAt } from "./dictionary";
import { toHiragana } from "./japanese";
import { SOURCES } from "./sources";
import type { Connection, LearnedCard } from "./sources/types";

/** Which words somebody remembers already, read from their flashcards in other apps. */

const LANGUAGES = ["ja"];

const UNREAD = [[/<rt\b[^<>]*>/, /<\/rt>/], [/<rp\b[^<>]*>/, /<\/rp>/], [/<style\b[^<>]*>/, /<\/style>/], [/<script\b[^<>]*>/, /<\/script>/]] as const;

/** What a field says, without the markup, the furigana in brackets, and notes in parentheses. It can hold a few words, such as 読みます / 読む. */
export function plainWords(field: string): string[] {
  let html = cut(field, /\[sound:/, /\]/);
  for (const [open, close] of UNREAD) html = cut(html, open, close);
  const text = withoutTags(html.replace(/<br\s*\/?>|<\/div>/gi, "\n")).replace(/&nbsp;|\u3000/g, " ").replace(/&[a-z]+;|&#\d+;/gi, "").normalize("NFKC")
    // Thai writes น้ำ with one letter that this takes apart, and no dictionary has it in two.
    .replace(/\u0E4D\u0E32/g, "\u0E33");
  return cut(cut(cut(text, /\[/, /\]/), /\(/, /\)/), /【/, /】/).trim()
    // Anki writes the furigana of a word in the middle of text as " 食[た]べ 物[もの]".
    .replace(/(?<=[\p{Script=Han}\p{Script=Hiragana}]) (?=[\p{Script=Han}])/gu, "")
    .split(/[\n、,/・;]/).map((word) => word.replace(/^[\s~〜～-]+/, "").replace(/(?<![\s~〜～。-])[\s~〜～。-]+$/, "")).filter(Boolean);
}

export const HAN = /\p{Script=Han}/u;
export const KANA_ONLY = /^[\p{Script=Hiragana}\p{Script=Katakana}ー]+$/u;
/** A sentence, a letter, or a translation is no word. */
export const canBeWord = (text: string) => text.length > 0 && text.length <= 12 && /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u.test(text);

type Entry = { id: number; common: boolean; kana: string[] };

async function entriesOf(terms: string[]): Promise<Map<string, Entry[]>> {
  const rows = await query<Entry & { term: string }>(
    `SELECT t.term, e.id, e.common, ARRAY(SELECT jsonb_array_elements_text(e.data->'kana')) AS kana FROM dictionary_terms t JOIN dictionary_entries e ON e.id = t.entry_id WHERE t.term = ANY($1::text[])`, [terms],
  );
  return Map.groupBy(rows, (r) => r.term);
}

/** One letter, which きゃ is too. Korean writes a whole syllable as one, and 집 is a word. */
const LETTER = /^[^가-힣][ゃゅょぁぃぅぇぉャュョァィゥェォ]?$/u;

export const WORDS_IN_FIELD = 4;
/** Fewer say little about how the others of their kind are filled in. */
export const ENOUGH = 20;

/** People fill cards in as they like. The word is in the field that most often holds something the dictionary has, with kanji where two do. -1 when none does. */
export function wordField(cards: string[][], has: (word: string) => boolean): number {
  let best = { field: -1, score: 0 };
  for (let field = 0; field < Math.max(...cards.map((c) => c.length)); field++) {
    const words = cards.map((c) => c[field] ?? "").filter(has), kanji = words.filter((w) => HAN.test(w)).length;
    if (words.length < cards.length / 2) continue;
    // Cards that teach how a letter is written say nothing about words. A few words of one kanji are no such deck yet.
    const single = words.filter((w) => LETTER.test(w)).length;
    if (single > words.length * 0.9 && (kanji === 0 || words.length >= ENOUGH)) continue;
    if (words.length + kanji > best.score) best = { field, score: words.length + kanji };
  }
  return best.field;
}

/** Which field has the word, for each kind of card. */
export type WordFields = Record<string, number>;

/** The dictionary's number for the word of each card, or null for one it does not have. `known` has the fields found earlier, and gets the new ones. */
export async function wordsOnCards(cards: LearnedCard[], known: WordFields = {}): Promise<Map<string, number | null>> {
  const written = cards.map((c) => ({ ...c, all: c.fields.map((f) => plainWords(f).filter(canBeWord).slice(0, WORDS_IN_FIELD)) }));
  const entries = await entriesOf([...new Set(written.flatMap((c) => c.all.flat()))]);
  // The first the dictionary has, since it does not list polite forms.
  const plain = written.map(({ card, kind, all }) => ({ card, kind, all, fields: all.map((words) => words.find((w) => entries.has(w)) ?? "") }));
  const found = new Map<string, number | null>(cards.map((c) => [c.card, null]));
  for (const [kind, alike] of Map.groupBy(plain, (c) => c.kind)) {
    const field = known[kind] ?? wordField(alike.map((c) => c.fields), (w) => entries.has(w));
    if (alike.length >= ENOUGH) known[kind] = field;
    for (const { card, fields, all } of alike) {
      const word = fields[field] ?? "", possible = entries.get(word) ?? [];
      const said = new Set(all.flat().filter((w) => w !== word && KANA_ONLY.test(w)).map(toHiragana));
      // 生 is several words, and the kana elsewhere on the card tells which.
      const read = possible.filter((e) => e.kana.some((k) => said.has(toHiragana(k))));
      const left = read.length ? read : possible;
      const chosen = left.length > 1 ? (await lookupAt(word, "", "ja")).results.find((r) => left.some((e) => e.id === r.id))?.id : undefined;
      found.set(card, chosen ?? (left.find((e) => e.common) ?? left[0])?.id ?? null);
    }
  }
  return found;
}

/** Goes up when the words of cards would come out differently, so that all of them are read again. */
const RULES = 3;

/** Reads the cards of one connection again. Those already read are only checked for being remembered still. */
export async function readLearned(connection: Connection): Promise<void> {
  const same = connection.state.learnedBy === RULES;
  const had = new Set(!same ? [] : (await query<{ card: string }>("SELECT card FROM learned_cards WHERE connection_id = $1", [connection.id])).map((r) => r.card));
  const { cards, added } = await SOURCES[connection.type]!.learned!(connection, LANGUAGES, had);
  const fields = { ...(same ? (connection.state.wordFields as WordFields | undefined) : undefined) };
  const words = await wordsOnCards(added, fields);
  await transaction(async (db) => {
    await db.query("DELETE FROM learned_cards WHERE connection_id = $1 AND card <> ALL($2::text[])", [connection.id, cards]);
    await db.query("INSERT INTO learned_cards (connection_id, card, entry_id) SELECT $1, * FROM unnest($2::text[], $3::int[]) ON CONFLICT (connection_id, card) DO UPDATE SET entry_id = EXCLUDED.entry_id", [connection.id, [...words.keys()], [...words.values()]]);
    await db.query("UPDATE connections SET state = state || $2::jsonb WHERE id = $1", [connection.id, JSON.stringify({ learnedAt: new Date().toISOString(), learnedBy: RULES, wordFields: fields })]);
  });
}

const HOURS = 3;
const TYPES = Object.entries(SOURCES).filter(([, s]) => s.learned).map(([type]) => type);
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
