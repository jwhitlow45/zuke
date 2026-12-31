import type { User } from "./auth";
import { removeFiles } from "./bookFiles";
import { isIn, lettersIn, placeOfLine, rangesIn, writeRanges, type BookLine, type Pictures, type Range } from "./bookText";
import { one, query, type Queryable } from "./db";
import { countViewing, InvalidInput, languageContext, type Counted } from "./entries";
import { chapterKey } from "./items";
import { languageName } from "./languages";
import type { Printed } from "./namesInText";
import { readReport } from "./player";

/** Books and manga read in Zuke itself: what somebody has, where they are in each, and what they read. */

export type BookTile = { id: string; kind: "text" | "manga"; title: string; author: string | null; cover: number | null; progress: number; begun: boolean };

export const listBooks = (userId: string) => query<BookTile>(
  "SELECT id, kind, title, author, cover, progress, read_at IS NOT NULL AS begun FROM books WHERE user_id = $1 ORDER BY COALESCE(read_at, added_at) DESC", [userId],
);

export type OpenBook = Omit<BookTile, "progress" | "begun"> & {
  series: string | null; language: string; letters: number; pictures: Pictures; chapter: number; place: number;
  /** When the place was kept, in milliseconds. Zero before anything was read. */
  at: number;
  chapters: { title: string | null; letters: number }[];
};
/** `read` are the lines or pages somebody has read before. */
export type OpenChapter = { number: number; lines: BookLine[]; read: Range[] };

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

/** Null for a book that is gone, and for one of somebody else, which is nobody's business. */
export async function openBook(userId: string, id: string): Promise<OpenBook | null> {
  if (!UUID.test(id)) return null;
  const book = await one<Omit<OpenBook, "chapters" | "at"> & { read_at: Date | null }>("SELECT id, kind, title, series, author, language, letters, pictures, cover, chapter, place, read_at FROM books WHERE id = $1 AND user_id = $2", [id, userId]);
  if (!book) return null;
  const chapters = await query<{ title: string | null; letters: number }>("SELECT title, letters FROM book_chapters WHERE book_id = $1 ORDER BY number", [id]);
  const { read_at, ...rest } = book;
  return { ...rest, pictures: book.pictures.map(([width, height]) => [width, height]), at: read_at?.getTime() ?? 0, chapters };
}

export async function openChapter(userId: string, id: string, number: number): Promise<OpenChapter | null> {
  if (!UUID.test(id) || !Number.isInteger(number)) return null;
  const found = await one<{ lines: BookLine[]; read: string }>("SELECT c.lines, c.read::text AS read FROM book_chapters c JOIN books b ON b.id = c.book_id WHERE b.id = $1 AND b.user_id = $2 AND c.number = $3", [id, userId, number]);
  return found && { number, lines: found.lines, read: rangesIn(found.read) };
}

/** The lines up to the end of a chapter that have readings of their own. A book gives the one of a name where it comes first. */
export const printedIn = async (userId: string, id: string, chapter: number): Promise<Printed[]> => (UUID.test(id) && Number.isInteger(chapter) ? query<Printed>(
  "SELECT l->>'text' AS line, l->'rubies' AS rubies FROM book_chapters c JOIN books b ON b.id = c.book_id, jsonb_array_elements(c.lines) l WHERE b.id = $1 AND b.user_id = $2 AND c.number <= $3 AND l ? 'rubies' ORDER BY c.number", [id, userId, chapter],
) : []);

/** Where somebody is by now, perhaps on another device. */
export async function placeIn(userId: string, id: string): Promise<{ chapter: number; place: number; at: number } | null> {
  const found = UUID.test(id) && (await one<{ chapter: number; place: number; read_at: Date | null }>("SELECT chapter, place, read_at FROM books WHERE id = $1 AND user_id = $2", [id, userId]));
  return found ? { chapter: found.chapter, place: found.place, at: found.read_at?.getTime() ?? 0 } : null;
}

export async function deleteBook(userId: string, id: string): Promise<boolean> {
  if (!UUID.test(id) || !(await query("DELETE FROM books WHERE id = $1 AND user_id = $2 RETURNING id", [id, userId])).length) return false;
  // What was read stays in History, only without a way back to it.
  await query("UPDATE entries SET media_ref = media_ref - 'book' WHERE user_id = $1 AND media_ref->>'book' = $2", [userId, id]);
  await removeFiles([id]);
  return true;
}

export const booksOf = async (userId: string) => (await query<{ id: string }>("SELECT id FROM books WHERE user_id::text = $1", [userId])).map((b) => b.id);

const MOST_RANGES = 500, LONGEST_CHAPTER = 1_000_000;
const isPlace = (value: unknown): value is number => Number.isInteger(value) && (value as number) >= 0 && (value as number) <= LONGEST_CHAPTER;

function rangesFrom(value: unknown): Range[] {
  if (!Array.isArray(value)) return [];
  return (value as unknown[]).slice(0, MOST_RANGES).flatMap((r): Range[] => (Array.isArray(r) && isPlace(r[0]) && isPlace(r[1]) && r[1] > r[0] ? [[r[0], r[1]]] : []));
}

/**
 * Keeps the place, and logs the running total of time somebody read. How much
 * they read is counted here and not on the page, since only what was never read
 * before counts, on whichever device that was.
 *
 * `read` are the lines or pages of `chapter` they had time to read since the
 * last report. `place` is the first one on screen and `to` the first one after
 * it. Without a place, somebody only looks something up, and it stays where it was.
 */
export async function recordReading(user: User, id: string, input: Record<string, unknown>): Promise<Counted & { at: number }> {
  const chapter = Number(input.chapter);
  const book = await openBook(user.id, id), open = book && (await openChapter(user.id, id, chapter));
  if (!book || !open) throw new InvalidInput("That book is no longer here.");
  let at = book.at;
  const lettersBefore = (to: number) => open.lines.reduce((sum, l, i) => sum + (placeOfLine(l, i) < to ? lettersIn(l.text) : 0), 0);
  if (isPlace(input.place)) {
    const to = isPlace(input.to) ? input.to : input.place;
    const before = book.chapters.slice(0, chapter).reduce((sum, c) => sum + c.letters, 0);
    const progress = book.kind === "manga" ? to / Math.max(1, book.pictures.length) : (before + lettersBefore(to)) / Math.max(1, book.letters);
    at = (await one<{ read_at: Date }>("UPDATE books SET chapter = $2, place = $3, progress = $4, read_at = now() WHERE id = $1 RETURNING read_at", [id, chapter, input.place, Math.min(1, progress)]))!.read_at.getTime();
  }
  const { session, started, seconds } = readReport(input);
  if (seconds < 30) return { tracked: true, at };
  const { targets } = await languageContext(user.id, null);
  if (!targets.includes(book.language)) return { tracked: false, reason: `This book is in ${languageName(book.language)}, so it is not counted.`, at };

  const read = rangesFrom(input.read), external_id = `reader:${id}:${session}`;
  const drawn = book.kind === "manga" && !book.letters;
  /** Marks what was read, and adds what of it is new to what this entry has already. Together with the entry, so a report that comes twice counts once. */
  const amount = async (db: Queryable) => {
    const { rows: [now] } = await db.query<{ fresh: string }>("SELECT ($2::int4multirange - read)::text AS fresh FROM book_chapters WHERE media_key = $1 FOR UPDATE", [chapterKey(id, chapter), writeRanges(read)]);
    await db.query("UPDATE book_chapters SET read = read + $2::int4multirange WHERE media_key = $1", [chapterKey(id, chapter), writeRanges(read)]);
    const fresh = rangesIn(now?.fresh ?? "");
    const added = drawn ? fresh.reduce((sum, [from, to]) => sum + to - from, 0) : open.lines.reduce((sum, l, i) => sum + (isIn(fresh, placeOfLine(l, i)) ? lettersIn(l.text) : 0), 0);
    const entry = (await db.query<{ units: number | null }>("SELECT units FROM entries WHERE user_id = $1 AND external_id = $2", [user.id, external_id])).rows[0];
    return (entry?.units ?? 0) + added || null;
  };
  const counted = await countViewing(user, {
    status: "logged", language: book.language, language_reason: "Read in Zuke.", category: "reading", title: book.title, series: book.series, source: "reader",
    occurred_at: started, seconds, unit_name: drawn ? "pages" : "characters", media_ref: { book: id }, external_id,
  }, amount);
  return { ...counted, at };
}

export async function setBookLanguage(userId: string, id: string, language: string): Promise<boolean> {
  return UUID.test(id) && (await query("UPDATE books SET language = $3 WHERE id = $1 AND user_id = $2 RETURNING id", [id, userId, language])).length > 0;
}
