import { one, query } from "./db";
import { tokenize, units } from "./japaneseWords";
import { markerFor, splitWords } from "./known";
import type { Line } from "./transcripts";
import { readKey, WATCHED } from "./wanted";
import { knownWords } from "./words";

/** Where a saved word comes up again in what somebody watched. */

/** `at` is in seconds. `from` and `length` say where in the text the word is. */
export type Saying = { at: number; text: string; from: number; length: number };
export type SaidIn = { title: string; series: string | null; url: string; times: number; lines: Saying[] };

/** More than anybody reads through for one word. */
const LINES = 20, VIDEOS = 50;
/** Going through whole transcripts takes far longer than asking for a word, so only the newest ones are. */
const READ = 200;

/** Each video $1 watched in the language $2, as it was last logged. */
const VIDEOS_OF = `SELECT DISTINCT ON (media_key) media_key, title, series, occurred_at FROM (${WATCHED}) w WHERE user_id = $1 AND language = $2 ORDER BY media_key, occurred_at DESC`;

type Found = { media_key: string; title: string; series: string | null; shift: number; spots: number[]; lines: Line[] };

/** By the lists of words of the transcripts, which know 行った as 行く in any line. */
const listed = (userId: string, word: string, reading: string | null) => query<Found>(
  `SELECT v.media_key, v.title, v.series, t.shift, w.spots, ARRAY(SELECT t.lines->(w.spots[i]) FROM generate_series(1, cardinality(w.spots), 3) i) AS lines
   FROM (${VIDEOS_OF}) v JOIN vocabulary_words w ON w.media_key = v.media_key JOIN vocabularies made ON made.media_key = v.media_key
     JOIN transcripts t ON t.media_key = v.media_key AND t.fetched_at = made.made_from
   WHERE w.entry_id IN (
     SELECT e.id FROM dictionary_terms d JOIN dictionary_entries e ON e.id = d.entry_id
     WHERE d.term = $3 AND ($4::text[] IS NULL OR EXISTS (SELECT 1 FROM jsonb_array_elements_text(e.data->'kana') k WHERE k = ANY($4))))
   ORDER BY v.occurred_at DESC LIMIT ${VIDEOS}`, [userId, "ja", word, reading?.split("、") ?? null],
);

/** By reading the lines, for phrases and for languages without such lists. */
async function read(userId: string, language: string, wordId: string): Promise<Found[]> {
  const word = (await knownWords(userId, language)).find((w) => w.ids.includes(wordId));
  if (!word) return [];
  const mark = markerFor([word], language), segmenter = new Intl.Segmenter(language, { granularity: "word" });
  const rows = await query<Omit<Found, "spots">>(`SELECT v.media_key, v.title, v.series, t.shift, t.lines FROM (${VIDEOS_OF}) v JOIN transcripts t ON t.media_key = v.media_key ORDER BY v.occurred_at DESC LIMIT ${READ}`, [userId, language]);
  return rows.flatMap((row) => {
    const spots: number[] = [], lines: Line[] = [];
    for (const [i, line] of row.lines.entries()) {
      const saved = mark(line.text, splitWords(line.text, language, segmenter)).filter((p) => p.saved);
      if (!saved.length) continue;
      const from = saved[0]!.index, end = saved.find((p, n) => saved[n + 1]?.index !== p.index + p.text.length)!;
      spots.push(i, from, end.index + end.text.length - from);
      lines.push(line);
    }
    return spots.length ? [{ ...row, spots, lines }] : [];
  }).slice(0, VIDEOS);
}

const addressOf = (key: string) => {
  const video = readKey(key);
  return "youtube" in video ? `/watch?v=${video.youtube}` : `/watch?${new URLSearchParams({ c: video.connection!, id: video.item! })}`;
};

const letters = (text: string) => text.replace(/\s+/g, "");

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
  const videos = found.map(({ media_key, title, series, shift, spots, lines }): SaidIn => {
    const all = lines.map((line, i): Saying => ({ at: Math.max(0, line.start + shift), text: line.text, from: spots[i * 3 + 1]!, length: spots[i * 3 + 2]! }))
      // The sentence it was saved from is above already. A line that holds the word twice is still one line.
      .filter((l, i, others) => letters(l.text) && !saved.includes(letters(l.text)) && others[i - 1]?.at !== l.at);
    return { title, series, url: addressOf(media_key), times: all.length, lines: all.slice(0, LINES) };
  });
  return { videos: videos.filter((v) => v.times > 0), waiting: waiting?.n ?? 0 };
}
