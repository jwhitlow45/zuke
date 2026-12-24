import { InvalidInput } from "./entries";
import { one, query, transaction } from "./db";
import { dictionaryReady, lookupAt, type LookupResult } from "./dictionary";
import { tokenize, units, type Token, type Unit } from "./japaneseWords";
import { openLibrary, transcriptKey } from "./media";
import type { Line } from "./transcripts";

/**
 * Which words are said in a video, and which of them somebody knows.
 *
 * Only Japanese for now. Its dictionary numbers every word the same way in each
 * version, so 居る on a card and いる in a line count as one word.
 */

/** Goes up when the words of a transcript would come out differently. */
const VERSION = 2;

/** `line`, `from`, and `length`, for each time it is said, one after another. */
type Spots = number[];
type Said = { id: number; word: string; reading: string | null; meaning: string; spots: Spots };

const CONTENT = new Set(["名詞", "動詞", "形容詞", "副詞", "連体詞", "接続詞", "感動詞"]);
/** Numbers, names, and what only belongs to the word before it. */
const NOT_WORDS = new Set(["数", "接尾", "非自立", "固有名詞", "特殊"]);

/** Whether a word starts here that is worth knowing. うん and ええ are said all the time and are no vocabulary, ありがとう is. */
function counts(head: Token, before: Token | undefined): boolean {
  if (!CONTENT.has(head.pos) || NOT_WORDS.has(head.detail)) return false;
  if (head.pos === "感動詞" && head.surface.length <= 3) return false;
  // で and が that open a sentence are so and but, and still nothing to learn from a list.
  if (head.pos === "接続詞" && head.surface.length === 1) return false;
  // The する of 勉強する belongs to it.
  return !(head.base === "する" && before?.detail === "サ変接続");
}

/** The word itself rather than a phrase around it: 雨, not 雨が降る. Phrases are worth looking up, but nobody counts them as words. */
function wordAt(results: LookupResult[], tokens: Token[], unit: Unit, done: number): LookupResult | undefined {
  // The て of 見て holds one word together, so only particles beside it tell.
  const outside = tokens.filter((t) => t.pos === "助詞" && (t.end <= unit.start || t.start >= unit.end));
  const reach = (r: LookupResult): [from: number, to: number] => { const from = unit.start - (r.back ?? 0); return [from, from + r.matched.length]; };
  const word = results.find((r) => { const [from, to] = reach(r); return !outside.some((t) => t.start >= from && t.end <= to); });
  return word ?? results.find((r) => reach(r)[0] >= done);
}

/** Every word said in these lines, the most frequent first. */
export async function wordsSaid(lines: Pick<Line, "text">[]): Promise<Said[]> {
  const said = new Map<number, Said>();
  /** What a word turned out to be where it came up first. Asking again each time would take ten times as long. */
  const met = new Map<string, { result: LookupResult; matched: string; within: boolean }[]>();
  for (const [number, { text }] of lines.entries()) {
    const line = text.normalize("NFC");
    if (line.length !== text.length) continue;
    const tokens = await tokenize(line), words = units(tokens);
    let done = 0;
    for (const unit of words) {
      const head = unit.tokens[0]!;
      if (unit.start < done || !counts(head, tokens[tokens.indexOf(head) - 1])) continue;
      const key = `${head.base}/${head.pos}/${head.detail}`, before = met.get(key) ?? [];
      let found = before.find((m) => m.within || line.startsWith(m.matched, unit.start));
      let spot: [from: number, length: number] = [unit.start, found?.within ? unit.end - unit.start : (found?.matched.length ?? 0)];
      if (!found) {
        const { results } = await lookupAt(line.slice(unit.start, unit.start + 80), line.slice(Math.max(0, unit.start - 20), unit.start), "ja");
        const result = wordAt(results, tokens, unit, done);
        if (!result) continue;
        const from = unit.start - (result.back ?? 0);
        found = { result, matched: result.matched, within: from === unit.start && result.matched.length <= unit.end - unit.start };
        spot = [from, result.matched.length];
        // One that began before this word says nothing about it standing elsewhere.
        if (from === unit.start) met.set(key, [...before, found]);
      }
      done = spot[0] + spot[1];
      const { id, word, reading, senses } = found.result;
      const entry = said.get(id) ?? { id, word, reading, meaning: senses[0]?.glosses.join("; ") ?? "", spots: [] };
      entry.spots.push(number, ...spot);
      said.set(id, entry);
    }
  }
  return [...said.values()].sort((a, b) => b.spots.length - a.spots.length);
}

const working = new Map<string, Promise<void>>();

/** Makes the list of a transcript's words, unless there is one already. */
export async function prepareVocabulary(key: string): Promise<void> {
  const row = await one<{ fetched_at: Date; done: boolean }>(
    "SELECT t.fetched_at, v.media_key IS NOT NULL AS done FROM transcripts t LEFT JOIN vocabularies v ON v.media_key = t.media_key AND v.made_from = t.fetched_at AND v.version = $2 WHERE t.media_key = $1", [key, VERSION],
  );
  if (!row || row.done) return;
  const work = working.get(key) ?? make(key).finally(() => working.delete(key));
  working.set(key, work);
  await work;
}

async function make(key: string) {
  // As text, since JavaScript's dates drop the microseconds.
  const { lines, made_from } = (await one<{ lines: Line[]; made_from: string }>("SELECT lines, fetched_at::text AS made_from FROM transcripts WHERE media_key = $1", [key]))!;
  const words = await wordsSaid(lines);
  await transaction(async (db) => {
    await db.query("INSERT INTO vocabularies (media_key, made_from, version) VALUES ($1, $2, $3) ON CONFLICT (media_key) DO UPDATE SET made_from = EXCLUDED.made_from, version = EXCLUDED.version", [key, made_from, VERSION]);
    await db.query("DELETE FROM vocabulary_words WHERE media_key = $1", [key]);
    await db.query(
      `INSERT INTO vocabulary_words (media_key, entry_id, word, reading, meaning, spots)
       SELECT $1, (w->>'id')::int, w->>'word', w->>'reading', w->>'meaning', ARRAY(SELECT jsonb_array_elements_text(w->'spots')::int) FROM jsonb_array_elements($2::jsonb) w`,
      [key, JSON.stringify(words)],
    );
  });
}

/** For the worker: the next transcript that has no list yet. */
export async function prepareNextVocabulary(): Promise<boolean> {
  if (!(await dictionaryReady("ja"))) return false;
  const next = await one<{ media_key: string }>(
    `SELECT t.media_key FROM transcripts t WHERE t.language = 'ja' AND NOT EXISTS (SELECT 1 FROM vocabularies v WHERE v.media_key = t.media_key AND v.made_from = t.fetched_at AND v.version = $1)
     ORDER BY t.fetched_at DESC LIMIT 1`, [VERSION],
  );
  if (next) await prepareVocabulary(next.media_key);
  return Boolean(next);
}

export const forgetVocabularies = async () => {
  await query("DELETE FROM vocabularies v WHERE NOT EXISTS (SELECT 1 FROM transcripts t WHERE t.media_key = v.media_key)");
  await query("DELETE FROM vocabulary_words w WHERE NOT EXISTS (SELECT 1 FROM vocabularies v WHERE v.media_key = w.media_key)");
  await query("DELETE FROM learned_cards l WHERE NOT EXISTS (SELECT 1 FROM connections c WHERE c.id = l.connection_id)");
};

/** Whether the user $1 knows the word of `w`. */
const KNOWN = `COALESCE(
  (SELECT k.known FROM known_words k WHERE k.user_id = $1 AND k.entry_id = w.entry_id),
  EXISTS (SELECT 1 FROM learned_cards l JOIN connections c ON c.id = l.connection_id WHERE c.user_id = $1 AND l.entry_id = w.entry_id))`;

export type VocabularyWord = Said & { known: boolean };

/** The words of one video, or null when it has no transcript yet. */
export async function vocabulary(userId: string, video: { youtube: string } | { connection: string; item: string }): Promise<VocabularyWord[] | null> {
  // Whoever cannot open the server cannot see what is on it either.
  if ("connection" in video) await openLibrary(userId, video.connection);
  const key = "youtube" in video ? `youtube:${video.youtube}:ja` : transcriptKey(video.connection, video.item, "ja");
  if (!(await one("SELECT 1 FROM transcripts WHERE media_key = $1", [key])) || !(await dictionaryReady("ja"))) return null;
  await prepareVocabulary(key);
  return query<VocabularyWord>(`SELECT w.entry_id AS id, w.word, w.reading, w.meaning, w.spots, ${KNOWN} AS known FROM vocabulary_words w WHERE w.media_key = $2 ORDER BY cardinality(w.spots) DESC, w.spots[1], w.spots[2]`, [userId, key]);
}

/**
 * How much somebody knows of each of these videos, in percent. Left out are those whose words are not listed yet, and all
 * of them for somebody who knows no words at all, since 0% on every picture tells nobody anything.
 */
export async function shares(userId: string, keys: string[]): Promise<Map<string, number>> {
  const rows = await query<{ media_key: string; share: number }>(
    `WITH learned AS (SELECT DISTINCT l.entry_id FROM learned_cards l JOIN connections c ON c.id = l.connection_id WHERE c.user_id = $1 AND l.entry_id IS NOT NULL)
     SELECT w.media_key, floor(100.0 * COALESCE(sum(cardinality(w.spots)) FILTER (WHERE COALESCE(k.known, l.entry_id IS NOT NULL)), 0) / sum(cardinality(w.spots)))::int AS share
     FROM vocabulary_words w LEFT JOIN learned l ON l.entry_id = w.entry_id LEFT JOIN known_words k ON k.user_id = $1 AND k.entry_id = w.entry_id
     WHERE w.media_key = ANY($2::text[]) AND (EXISTS (SELECT 1 FROM learned) OR EXISTS (SELECT 1 FROM known_words WHERE user_id = $1 AND known))
     GROUP BY 1`, [userId, keys],
  );
  return new Map(rows.map((r) => [r.media_key, r.share]));
}

export async function sayKnown(userId: string, entryId: string, known: boolean): Promise<void> {
  if (!/^\d{1,9}$/.test(entryId) || !(await one("SELECT 1 FROM dictionary_entries WHERE id = $1", [entryId]))) throw new InvalidInput("That word is not in the dictionary.");
  await query("INSERT INTO known_words (user_id, entry_id, known) VALUES ($1, $2, $3) ON CONFLICT (user_id, entry_id) DO UPDATE SET known = EXCLUDED.known, said_at = now()", [userId, entryId, known]);
}
