import { chapterName, isIn, placeOfLine, rangesIn, sentenceAround, type BookLine } from "./bookText";
import { one, query } from "./db";
import { tokenize, units } from "./japaneseWords";
import { markerFor, mayHold, splitWords } from "./known";
import { placesBesides } from "./savedPlaces";
import { isTimed } from "./subtitles";
import type { Line } from "./transcripts";
import { TEXTS } from "./vocabulary";
import { readKey, WATCHED } from "./wanted";
import { knownWords } from "./words";

/** Where a saved word comes up again in what somebody watched or read. */

/** `at` is in seconds, and in a book the number of the line. `from` and `length` say where in the text the word is. */
export type Saying = { at: number; page?: number; text: string; from: number; length: number };
/** `written` in a book rather than said in a video. Its title is then that of the chapter, and its series that of the book. `timeless` in lyrics that nobody has timed, where `at` is only the number of the line. */
export type SaidIn = { title: string; series: string | null; url: string; written?: true; timeless?: true; times: number; lines: Saying[] };

/** More than anybody reads through for one word. */
const LINES = 20, VIDEOS = 50;
/** Going through whole transcripts takes far longer than asking for a word, so only the newest ones are. */
const READ = 200;

/** Each video $1 watched in the language $2, as it was last logged. */
const VIDEOS_OF = `SELECT DISTINCT ON (media_key) media_key, title, series, occurred_at FROM (${WATCHED}) w WHERE user_id = $1 AND language = $2 ORDER BY media_key, occurred_at DESC`;
/** The same, and each chapter they have read something of. */
const TEXTS_OF = `(${VIDEOS_OF}) UNION ALL SELECT c.media_key, c.title, b.title, COALESCE(b.read_at, b.added_at) FROM book_chapters c JOIN books b ON b.id = c.book_id WHERE b.user_id = $1 AND b.language = $2 AND NOT isempty(c.read)`;

type Found = { media_key: string; title: string | null; series: string | null; shift: number; read: string | null; spots: number[]; lines: (Line | BookLine)[] };

/** By the lists of words of the transcripts, which know 行った as 行く in any line. */
const listed = (userId: string, word: string, reading: string | null) => query<Found>(
  `SELECT v.media_key, v.title, v.series, t.shift, t.read::text AS read, w.spots, ARRAY(SELECT t.lines->(w.spots[i]) FROM generate_series(1, cardinality(w.spots), 3) i) AS lines
   FROM (${TEXTS_OF}) v JOIN vocabulary_words w ON w.media_key = v.media_key JOIN vocabularies made ON made.media_key = v.media_key
     JOIN ${TEXTS} t ON t.media_key = v.media_key AND t.fetched_at = made.made_from
   WHERE w.entry_id IN (
     SELECT e.id FROM dictionary_terms d JOIN dictionary_entries e ON e.id = d.entry_id
     WHERE d.term = $3 AND ($4::text[] IS NULL OR EXISTS (SELECT 1 FROM jsonb_array_elements_text(e.data->'kana') k WHERE k = ANY($4))))
   ORDER BY v.occurred_at DESC LIMIT ${VIDEOS}`, [userId, "ja", word, reading?.split("、") ?? null],
);

/** By reading the lines, for phrases and for languages without such lists. */
async function read(userId: string, language: string, wordId: string): Promise<Found[]> {
  const words = await knownWords(userId, language, wordId);
  if (words.length === 0) return [];
  const mark = markerFor(words, language), possible = mayHold(words, language), segmenter = new Intl.Segmenter(language, { granularity: "word" });
  /** Where the word is in these lines, once for each line. */
  const spotsIn = async (lines: Found["lines"]): Promise<number[][]> => {
    if (language === "ja") {
      const spots = (await placesBesides(words, lines, [])).flatMap((p) => Array.from({ length: p.spots.length / 3 }, (_, i) => p.spots.slice(i * 3, i * 3 + 3)));
      return [...new Map(spots.sort((a, b) => b[0]! - a[0]! || b[1]! - a[1]!).map((s) => [s[0], s])).values()].reverse();
    }
    return [...lines.entries()].flatMap(([i, line]) => {
      const saved = possible(line.text) ? mark(line.text, splitWords(line.text, language, segmenter)).filter((p) => p.saved) : [];
      if (!saved.length) return [];
      const from = saved[0]!.index, end = saved.find((p, n) => saved[n + 1]?.index !== p.index + p.text.length)!;
      return [[i, from, end.index + end.text.length - from]];
    });
  };
  const rows = await query<Omit<Found, "spots">>(`SELECT v.media_key, v.title, v.series, t.shift, t.read::text AS read, t.lines FROM (${TEXTS_OF}) v JOIN ${TEXTS} t ON t.media_key = v.media_key ORDER BY v.occurred_at DESC LIMIT ${READ}`, [userId, language]);
  const found: Found[] = [];
  for (const row of rows) {
    // Whoever else is waiting gets a turn after each video.
    await new Promise(setImmediate);
    const spots = await spotsIn(row.lines);
    if (spots.length && found.push({ ...row, spots: spots.flat(), lines: spots.map(([i]) => row.lines[i!]!) }) === VIDEOS) break;
  }
  return found;
}

const addressOf = (key: string) => {
  const [kind, book, chapter] = key.split(":");
  if (kind === "book") return `/read?${new URLSearchParams({ b: book!, ch: chapter! })}`;
  const video = readKey(key);
  if ("song" in video) return `/watch?s=${video.song}`;
  return "youtube" in video ? `/watch?v=${video.youtube}` : `/watch?${new URLSearchParams({ c: video.connection!, id: video.item! })}`;
};

const letters = (text: string) => text.replace(/\s+/g, "");

/** One line with the word in it. In a book it is only the sentence, and nothing further on than somebody has read. */
function sayingOf(line: Line | BookLine, number: number, from: number, length: number, read: string | null, shift: number, language: string): Saying | null {
  if ("start" in line) return { at: isTimed([line]) ? Math.max(0, line.start + shift) : number, text: line.text, from, length };
  if (!isIn(rangesIn(read ?? ""), placeOfLine(line, number))) return null;
  const { start, text } = sentenceAround(line.text, from, from + length, language);
  return { at: number, ...(line.page !== undefined && { page: line.page }), text, from: from - start, length };
}

/** Every other time the word was said, newest video first. `waiting` is how many watched videos have no transcript yet that may get one. */
export async function whereSaid(userId: string, wordId: string): Promise<{ videos: SaidIn[]; waiting: number } | null> {
  const word = await one<{ language: string; word: string; reading: string | null; sentence: string }>("SELECT language, word, reading, sentence FROM saved_words WHERE id::text = $1 AND user_id = $2", [wordId, userId]);
  if (!word) return null;
  const phrase = word.language !== "ja" || units(await tokenize(word.word.normalize("NFC"))).length > 1;
  const [found, waiting] = await Promise.all([
    phrase ? read(userId, word.language, wordId) : listed(userId, word.word, word.reading),
    one<{ n: number }>(`SELECT count(*)::int AS n FROM (${VIDEOS_OF}) v JOIN wanted_transcripts w ON w.media_key = v.media_key WHERE w.tries = 0`, [userId, word.language]),
  ]);
  const saved = letters(word.sentence);
  const videos = found.map(({ media_key, title, series, shift, read, spots, lines }): SaidIn => {
    const all = lines.flatMap((line, i) => sayingOf(line, spots[i * 3]!, spots[i * 3 + 1]!, spots[i * 3 + 2]!, read, shift, word.language) ?? [])
      // The sentence it was saved from is above already. A line that holds the word twice is still one line.
      .filter((l, i, others) => letters(l.text) && !saved.includes(letters(l.text)) && !(others[i - 1]?.at === l.at && others[i - 1]?.text === l.text));
    const written = media_key.startsWith("book:");
    // A manga has no chapters, and only its own title.
    const named = !written ? { title: title!, series } : lines.some((l) => "page" in l) ? { title: series!, series: null } : { title: chapterName(title, Number(media_key.split(":")[2])), series };
    return { ...named, url: addressOf(media_key), ...(written && { written: true as const }), ...(!written && !isTimed(lines as Line[]) && { timeless: true as const }), times: all.length, lines: all.slice(0, LINES) };
  });
  return { videos: videos.filter((v) => v.times > 0), waiting: waiting?.n ?? 0 };
}
