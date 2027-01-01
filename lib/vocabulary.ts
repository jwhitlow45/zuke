import { InvalidInput } from "./entries";
import { one, query, transaction } from "./db";
import { dictionaryReady, type LookupResult } from "./dictionary";
import { Terms, wordsAt } from "./japaneseLookup";
import { tokenize, units, type Token, type Unit } from "./japaneseWords";
import { chapterKey, mediaItem, readBook, songItem, textKey, youtubeItem } from "./items";
import { openLibrary } from "./media";
import { MOST_LETTERS, MOST_PIECES } from "./ocr";
import type { Line } from "./transcripts";

/**
 * Which words are said in a video or written in a book, and which of them somebody knows.
 *
 * Only Japanese for now. Its dictionary numbers every word the same way in each
 * version, so 居る on a card and いる in a line count as one word.
 */

/** Goes up when the words of a transcript would come out differently. */
const VERSION = 6;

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

type Word = Omit<Said, "spots">;
/** What a word turned out to be where it came up first. Asking again each time would take several times as long. */
type Met = Map<string, { word: Word; matched: string; within: boolean }[]>;

/** The way it conjugates tells いる, to be, from いる, to need. */
const keyOf = (head: Token) => `${head.base === "*" ? head.surface : head.base}/${head.pos}/${head.detail}/${head.type}`;

/** How many words are looked up side by side, and lines read in one go. Few enough that whoever else is waiting gets a turn after a few hundredths of a second. */
const AT_ONCE = 16, LINES_AT_ONCE = 30;
/** A long text could otherwise fill the memory with what was asked for. */
const MOST_TERMS = 40_000;

/** Every word said in these lines, the most frequent first. */
export async function wordsSaid(lines: Pick<Line, "text">[], met: Met = new Map()): Promise<Said[]> {
  const said = new Map<number, Said>();
  let terms = new Terms();
  const look = (line: string, unit: Unit) => wordsAt(line.slice(unit.start, unit.start + 80), line.slice(Math.max(0, unit.start - 20), unit.start), terms);
  for (let next = 0; next < lines.length; ) {
    await new Promise(setImmediate);
    if (terms.size > MOST_TERMS) terms = new Terms();
    // Words nobody met yet are looked up together, ahead of being counted one after another.
    const read: { number: number; line: string; tokens: Token[]; words: Unit[] }[] = [], ahead: [Unit, string][] = [], asked = new Set<string>();
    for (const last = next + LINES_AT_ONCE; next < lines.length && next < last && ahead.length < AT_ONCE; next++) {
      const { text } = lines[next]!, line = text.normalize("NFC");
      if (line.length !== text.length) continue;
      const tokens = await tokenize(line), words = units(tokens);
      read.push({ number: next, line, tokens, words });
      for (const unit of words) {
        const head = unit.tokens[0]!, key = keyOf(head);
        if (met.has(key) || asked.has(key) || !counts(head, tokens[tokens.indexOf(head) - 1])) continue;
        asked.add(key);
        ahead.push([unit, line]);
      }
    }
    const looked = new Map(await Promise.all(ahead.map(async ([unit, line]) => [unit, await look(line, unit)] as const)));
    for (const { number, line, tokens, words } of read) {
      let done = 0;
      for (const unit of words) {
        const head = unit.tokens[0]!;
        if (unit.start < done || !counts(head, tokens[tokens.indexOf(head) - 1])) continue;
        // A word the tokenizer does not know has no base, and two of those are not the same word.
        const key = keyOf(head), before = met.get(key) ?? [];
        let found = before.find((m) => m.within || line.startsWith(m.matched, unit.start));
        let spot: [from: number, length: number] = [unit.start, found?.within ? unit.end - unit.start : (found?.matched.length ?? 0)];
        if (!found) {
          const result = wordAt(looked.get(unit) ?? (await look(line, unit)), tokens, unit, done);
          if (!result) continue;
          const from = unit.start - (result.back ?? 0);
          // 行かん has an entry of its own, which says nothing about the next 行く.
          const itself = result.word === head.base || Boolean(result.reading?.split("、").includes(head.base));
          found = { word: { id: result.id, word: result.word, reading: result.reading, meaning: result.senses[0]?.glosses.join("; ") ?? "" }, matched: result.matched, within: itself && from === unit.start && result.matched.length <= unit.end - unit.start };
          spot = [from, result.matched.length];
          // One that began before this word says nothing about it standing elsewhere.
          if (from === unit.start) met.set(key, [...before, found]);
        }
        done = spot[0] + spot[1];
        const entry = said.get(found.word.id) ?? { ...found.word, spots: [] };
        entry.spots.push(number, ...spot);
        said.set(found.word.id, entry);
      }
    }
  }
  return [...said.values()].sort((a, b) => b.spots.length - a.spots.length);
}

/** Everything that has lines of text: transcripts, and the chapters of books. `read` is what somebody has read of a chapter. */
export const TEXTS = `(
  SELECT media_key, language, lines, shift, fetched_at, NULL::int4multirange AS read FROM transcripts
  UNION ALL SELECT c.media_key, b.language, c.lines, 0, c.made_at, c.read FROM book_chapters c JOIN books b ON b.id = c.book_id)`;

const working = new Map<string, Promise<void>>();

/** Whether the list of a text's words is made. Undefined where there is no such text. */
const isMade = async (key: string) => (await one<{ done: boolean }>(
  `SELECT v.media_key IS NOT NULL AS done FROM ${TEXTS} t LEFT JOIN vocabularies v ON v.media_key = t.media_key AND v.made_from = t.fetched_at AND v.version = $2 WHERE t.media_key = $1`, [key, VERSION],
))?.done;

/** Makes the list of a transcript's words, unless there is one already. */
export async function prepareVocabulary(key: string): Promise<void> {
  if ((await isMade(key)) !== false) return;
  const work = working.get(key) ?? make(key).finally(() => working.delete(key));
  working.set(key, work);
  await work;
}

/** A book uses the same words in each of its chapters, which makes all after the first take a fraction of the time. */
let sameBook: { id: string; met: Met } | null = null;
function metBefore(key: string): Met | undefined {
  const book = readBook(key)?.book;
  if (!book) return undefined;
  if (sameBook?.id !== book) sameBook = { id: book, met: new Map() };
  return sameBook.met;
}

async function make(key: string) {
  // As text, since JavaScript's dates drop the microseconds.
  const { lines, made_from } = (await one<{ lines: Line[]; made_from: string }>(`SELECT lines, fetched_at::text AS made_from FROM ${TEXTS} t WHERE media_key = $1`, [key]))!;
  const words = await wordsSaid(lines, metBefore(key));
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

/**
 * For the worker: the next transcript that has no list yet, and after those the
 * next chapter. A long novel can take a minute, so the chapters somebody is
 * about to read go first.
 */
export async function prepareNextVocabulary(): Promise<boolean> {
  if (!(await dictionaryReady("ja"))) return false;
  const missing = (key: string, made: string) => `NOT EXISTS (SELECT 1 FROM vocabularies v WHERE v.media_key = ${key} AND v.made_from = ${made} AND v.version = $1)`;
  const next = (await one<{ media_key: string }>(`SELECT t.media_key FROM transcripts t WHERE t.language = 'ja' AND ${missing("t.media_key", "t.fetched_at")} ORDER BY t.fetched_at DESC LIMIT 1`, [VERSION]))
    ?? (await one<{ media_key: string }>(
      `SELECT c.media_key FROM book_chapters c JOIN books b ON b.id = c.book_id WHERE b.language = 'ja' AND c.letters > 0 AND ${missing("c.media_key", "c.made_at")}
       ORDER BY c.number < b.chapter, COALESCE(b.read_at, b.added_at) DESC, c.number LIMIT 1`, [VERSION],
    ));
  if (next) await prepareVocabulary(next.media_key);
  // The next one to come is hardly another chapter of the same book.
  else sameBook = null;
  return Boolean(next);
}

export const forgetVocabularies = async () => {
  // The words go with their list. Looking for those without one would read the largest table there is every hour.
  await query(
    `WITH gone AS (DELETE FROM vocabularies v WHERE NOT EXISTS (SELECT 1 FROM transcripts t WHERE t.media_key = v.media_key) AND NOT EXISTS (SELECT 1 FROM book_chapters c WHERE c.media_key = v.media_key) RETURNING v.media_key)
     DELETE FROM vocabulary_words WHERE media_key = ANY(ARRAY(SELECT media_key FROM gone))`,
  );
  await query("DELETE FROM learned_cards l WHERE NOT EXISTS (SELECT 1 FROM connections c WHERE c.id = l.connection_id)");
};

/** Whether the user $1 knows the word of `w`. */
const KNOWN = `COALESCE(
  (SELECT k.known FROM known_words k WHERE k.user_id = $1 AND k.entry_id = w.entry_id),
  EXISTS (SELECT 1 FROM learned_cards l JOIN connections c ON c.id = l.connection_id WHERE c.user_id = $1 AND l.entry_id = w.entry_id))`;

export type VocabularyWord = Said & { known: boolean };

export type Text = { youtube: string } | { song: string } | { connection: string; item: string } | { book: string; chapter: number };

/** What a text is kept as, once its words are listed. Null when it has no transcript yet. A chapter has to wait for the worker, since a long one takes a few seconds. */
export async function listedText(userId: string, video: Text): Promise<string | null> {
  // Whoever cannot open the server cannot see what is on it either.
  if ("connection" in video) await openLibrary(userId, video.connection);
  if ("book" in video && !(await one("SELECT 1 FROM books WHERE id::text = $1 AND user_id = $2 AND language = 'ja'", [video.book, userId]))) return null;
  const key = "book" in video ? chapterKey(video.book, video.chapter) : textKey("youtube" in video ? youtubeItem(video.youtube) : "song" in video ? songItem(video.song) : mediaItem(video.connection, video.item), "ja");
  if (!(await dictionaryReady("ja"))) return null;
  if (!("book" in video)) await prepareVocabulary(key);
  return (await isMade(key)) ? key : null;
}

/** As much as is read in two pictures, such as the pages of a manga side by side, with a space between any two of its rows. */
const MOST_LINES = 2 * MOST_PIECES, MOST_LINE_LETTERS = 2 * (MOST_LETTERS + MOST_PIECES);

/** Lines somebody sends to be told about, which are kept nowhere. */
export function readLines(value: unknown): { text: string }[] {
  if (!Array.isArray(value) || !value.every((line) => typeof line === "string")) throw new InvalidInput("Send the lines as a list of texts.");
  if (value.length > MOST_LINES || value.reduce((sum, line) => sum + line.length, 0) > MOST_LINE_LETTERS) throw new InvalidInput("That is too much text at once.");
  return value.map((text) => ({ text }));
}

/** The words of such lines. Null as long as there is no dictionary. */
export async function vocabularyIn(userId: string, lines: { text: string }[]): Promise<VocabularyWord[] | null> {
  if (!(await dictionaryReady("ja"))) return null;
  const words = await wordsSaid(lines);
  const known = new Set((await query<{ entry_id: number }>(`SELECT w.entry_id FROM unnest($2::int[]) w(entry_id) WHERE ${KNOWN}`, [userId, words.map((w) => w.id)])).map((w) => w.entry_id));
  return words.map((w) => ({ ...w, known: known.has(w.id) }));
}

/** The words of one video or chapter. */
export async function vocabulary(userId: string, text: Text): Promise<VocabularyWord[] | null> {
  const key = await listedText(userId, text);
  return key === null ? null : query<VocabularyWord>(`SELECT w.entry_id AS id, w.word, w.reading, w.meaning, w.spots, ${KNOWN} AS known FROM vocabulary_words w WHERE w.media_key = $2 ORDER BY cardinality(w.spots) DESC, w.spots[1], w.spots[2]`, [userId, key]);
}

/**
 * How much somebody knows of each of these videos, in percent. Left out are those whose words are not listed yet, and all
 * of them for somebody who knows no words at all, since 0% on every picture tells nobody anything. Keys that share one
 * of the `names` are told together, such as the chapters of a book.
 */
export async function shares(userId: string, keys: string[], names = keys): Promise<Map<string, number>> {
  const rows = await query<{ name: string; share: number }>(
    `WITH learned AS (SELECT DISTINCT l.entry_id FROM learned_cards l JOIN connections c ON c.id = l.connection_id WHERE c.user_id = $1 AND l.entry_id IS NOT NULL)
     SELECT n.name, floor(100.0 * COALESCE(sum(cardinality(w.spots)) FILTER (WHERE COALESCE(k.known, l.entry_id IS NOT NULL)), 0) / sum(cardinality(w.spots)))::int AS share
     FROM unnest($2::text[], $3::text[]) n(media_key, name) JOIN vocabulary_words w ON w.media_key = n.media_key LEFT JOIN learned l ON l.entry_id = w.entry_id LEFT JOIN known_words k ON k.user_id = $1 AND k.entry_id = w.entry_id
     WHERE (EXISTS (SELECT 1 FROM learned) OR EXISTS (SELECT 1 FROM known_words WHERE user_id = $1 AND known))
     GROUP BY 1`, [userId, keys, names],
  );
  return new Map(rows.map((r) => [r.name, r.share]));
}

export async function sayKnown(userId: string, entryId: string, known: boolean): Promise<void> {
  if (!/^\d{1,9}$/.test(entryId) || !(await one("SELECT 1 FROM dictionary_entries WHERE id = $1", [entryId]))) throw new InvalidInput("That word is not in the dictionary.");
  await query("INSERT INTO known_words (user_id, entry_id, known) VALUES ($1, $2, $3) ON CONFLICT (user_id, entry_id) DO UPDATE SET known = EXCLUDED.known, said_at = now()", [userId, entryId, known]);
}
