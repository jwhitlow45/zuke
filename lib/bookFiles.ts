import { randomUUID } from "node:crypto";
import { closeSync, createWriteStream, fstatSync, openSync, readSync } from "node:fs";
import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { lettersIn, type Pictures } from "./bookText";
import { one, transaction } from "./db";
import { TOO_LARGE } from "./effort";
import { InvalidInput } from "./entries";
import { readEpub, type Book, type Files } from "./epub";
import { chapterKey } from "./items";
import { languageOfScript, usesLatinScript } from "./languages";
import { bubbleLines, readMokuro } from "./mokuro";
import { pictureFacts, pictureType } from "./pictures";
import { readPlain } from "./plainBook";
import { isZip, readZip, type ZipEntry } from "./zip";

/**
 * Takes in the file of a book: its text goes into the database, its pictures
 * into a folder named by the id of the book. Nothing in it is trusted. Names
 * from the file are only compared with each other and never used on the disk,
 * and what it says about its size is checked while it is unpacked.
 */

const MB = 1024 * 1024;
export const LIMITS = {
  upload: 1024 * MB, text: 30 * MB, picture: 40 * MB,
  /** Of everything together, unpacked. */
  texts: 80 * MB, pictures: 3072 * MB,
  files: 10_000, pages: 3000, chapters: 3000, letters: 6_000_000,
};
const KINDS = "Zuke opens EPUB books, plain text, and manga in a .cbz or .zip file.";

const folder = () => process.env.BOOK_DIR || path.join(/* turbopackIgnore: true */ process.cwd(), "books");
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const folderOf = (id: string) => { if (!UUID.test(id)) throw new InvalidInput("Not found."); return path.join(folder(), id); };

const FULL = ["ENOSPC", "EDQUOT"], CLOSED = ["EACCES", "EPERM", "EROFS", "ENOENT", "ENOTDIR"];
/** For the person who adds a book. What exactly happened goes into the log. */
function told(err: unknown): Error {
  if (err instanceof InvalidInput) return err;
  const { code = "", message, name } = err as NodeJS.ErrnoException;
  if (code === "ERR_BUFFER_TOO_LARGE" || (name === "RangeError" && message === "Too large.")) return new InvalidInput(TOO_LARGE);
  if (/^(This is not a zip file|The zip file)/.test(message)) return new InvalidInput(message);
  if (code.startsWith("Z_") || code === "ERR_OUT_OF_RANGE") return new InvalidInput("That file is damaged or was cut short.");
  if (FULL.includes(code)) return new InvalidInput("The disk is full.");
  if (CLOSED.includes(code)) { console.error("books:", err); return new InvalidInput(`Zuke cannot write to the folder for books. It has to belong to user ${process.getuid?.()}.`); }
  return err as Error;
}

// ------------------------------------------------------------------- opening

/** Files that a Mac or Windows puts into every zip. */
const isJunk = (name: string) => /(^|\/)(__MACOSX\/|\._|\.DS_Store$|Thumbs\.db$)/i.test(name);
const PICTURE = /\.(jpe?g|png|webp|gif|avif)$/i;
const inOrder = new Intl.Collator("en", { numeric: true }).compare;

/** The files of a zip, and the pictures kept from it so far. */
function filesOf(entries: ZipEntry[], into: string) {
  const byName = new Map(entries.map((e) => [e.name, e]));
  const kept = new Map<string, number | null>(), facts: Pictures = [];
  let texts = 0, pictures = 0;
  const files: Files = {
    names: [...byName.keys()],
    bytes: (name) => {
      const data = byName.get(name)!.data(LIMITS.text);
      if ((texts += data.length) > LIMITS.texts) throw new InvalidInput(TOO_LARGE);
      return data;
    },
    picture: async (name) => {
      const known = kept.get(name);
      if (known !== undefined) return known;
      const entry = byName.get(name);
      const data = entry && !isJunk(name) ? entry.data(LIMITS.picture) : null;
      const about = data && pictureFacts(data);
      if (data && (pictures += data.length) > LIMITS.pictures) throw new InvalidInput(TOO_LARGE);
      kept.set(name, about ? facts.length : null);
      if (!about) return null;
      if (facts.length >= LIMITS.pages) throw new InvalidInput(TOO_LARGE);
      facts.push([about.width, about.height, name.slice(-200)]);
      await writeFile(path.join(into, String(facts.length - 1)), data!, { mode: 0o600 });
      return facts.length - 1;
    },
  };
  return { files, facts };
}

/** よつばと！ from "よつばと！ 第01巻", for the time spent on all its volumes to add up under one name. */
const seriesOf = (title: string) => /^(.+?)[\s_-]*(?:第?\s*\d+\s*[巻卷集]|(?:v|vol|volume)[.\s]*\d+|[\s_-]\d{1,3})[\s)）]*$/i.exec(title)?.[1]?.trim() || null;

async function readManga(files: Files, name: string): Promise<Book> {
  const pages: number[] = [], names: string[] = [];
  for (const picture of files.names.filter((n) => PICTURE.test(n) && !isJunk(n)).sort(inOrder)) {
    const number = await files.picture(picture);
    if (number !== null) { pages.push(number); names.push(picture); }
  }
  if (!pages.length) throw new InvalidInput("There are no pictures in that file that Zuke can show.");
  const text = files.names.find((n) => n.toLowerCase().endsWith(".mokuro") && !isJunk(n));
  const mokuro = text ? readMokuro(files.bytes(text).toString("utf8")) : null;
  const lines = mokuro ? bubbleLines(mokuro, names) : [];
  const title = mokuro?.volume ?? name, series = mokuro?.title && mokuro.title !== title ? mokuro.title : seriesOf(title);
  return { title, series, author: null, language: languageOfScript(lines.map((l) => l.text).join("") || title), chapters: [{ title: null, lines }], cover: pages[0]!, pages };
}

const KINDLE = /^(BOOK|TEXt)(MOBI|READ)/;
const OTHERS: [is: (head: Buffer) => boolean, message: string][] = [
  [(h) => h.toString("latin1", 0, 4) === "%PDF", `Zuke cannot open a PDF. ${KINDS}`],
  [(h) => KINDLE.test(h.toString("latin1", 60, 68)) || h.toString("latin1", 0, 4) === "TPZ3" || h.subarray(0, 8).equals(Buffer.from("ea44524d494f4eee", "hex")), `Zuke cannot open Kindle files. ${KINDS}`],
  [(h) => h.toString("latin1", 0, 4) === "Rar!" || h.subarray(0, 2).equals(Buffer.from([0x37, 0x7a])), "Zuke cannot open RAR or 7z files. Pack the pictures into a .zip or .cbz file."],
];

async function readFileOf(file: string, name: string, into: string): Promise<Book & { facts: Pictures }> {
  const handle = openSync(file, "r");
  try {
    const { size } = fstatSync(handle);
    const read = (at: number, length: number) => { const piece = Buffer.alloc(length); return piece.subarray(0, readSync(handle, piece, 0, length, at)); };
    const head = read(0, 128), title = name.replace(/\.[^.]{1,8}$/, "").trim() || "Untitled";
    const other = OTHERS.find(([is]) => is(head));
    if (other) throw new InvalidInput(other[1]);
    if (!isZip(head)) {
      if (/\.mokuro$/i.test(name)) throw new InvalidInput("That is only the text of a manga. Choose its .cbz or .zip along with\u00a0it.");
      if (size > LIMITS.text) throw new InvalidInput(TOO_LARGE);
      const bytes = read(0, size);
      if (pictureType(bytes) || (bytes.subarray(0, 4000).includes(0) && bytes[0]! < 0xfe)) throw new InvalidInput(KINDS);
      return { ...(await readPlain(bytes, title)), facts: [] };
    }
    const entries: ZipEntry[] = [];
    for (const entry of readZip({ size, read })) {
      if (entries.length >= LIMITS.files) throw new InvalidInput(TOO_LARGE);
      if (!entry.name.endsWith("/")) entries.push(entry);
    }
    const { files, facts } = filesOf(entries, into);
    if (files.names.includes("META-INF/container.xml") || files.names.some((n) => n.toLowerCase().endsWith(".opf"))) return { ...(await readEpub(files, title)), facts };
    if (files.names.some((n) => PICTURE.test(n) && !isJunk(n))) return { ...(await readManga(files, title)), facts };
    // As Aozora Bunko sends them.
    const text = files.names.find((n) => n.toLowerCase().endsWith(".txt") && !isJunk(n));
    if (!text) throw new InvalidInput(KINDS);
    return { ...(await readPlain(files.bytes(text), text.slice(text.lastIndexOf("/") + 1).replace(/\.txt$/i, ""))), facts };
  } finally {
    closeSync(handle);
  }
}

// -------------------------------------------------------------------- adding

const partOf = (id: string) => `${folderOf(id)}.part`;
const UPLOAD = "upload";

/** Written to disk as it arrives, since a volume of manga can be larger than what a small server has free in memory. Gives the id the book will have. */
export async function receiveBook(body: AsyncIterable<Uint8Array>): Promise<string> {
  const id = randomUUID();
  let size = 0;
  const counted = new Transform({ transform(chunk: Buffer, _, done) { size += chunk.length; if (size > LIMITS.upload) done(new InvalidInput(TOO_LARGE)); else done(null, chunk); } });
  try {
    await mkdir(partOf(id), { recursive: true, mode: 0o700 });
    await pipeline(Readable.from(body), counted, createWriteStream(path.join(partOf(id), UPLOAD), { flags: "wx", mode: 0o600 }));
    if (!size) throw new InvalidInput("That file is empty.");
    return id;
  } catch (err) {
    await rm(partOf(id), { recursive: true, force: true }).catch(() => {});
    throw told(err);
  }
}

/** Where the text does not say what language it is in, the first one somebody studies that is written in such letters. */
function likelyLanguage(book: Book, studied: string[]): string {
  const latin = !book.pages && /\p{Script=Latin}{3}/u.test(book.chapters.flatMap((c) => c.lines.slice(0, 20).map((l) => l.text)).join(" "));
  return studied.find((l) => usesLatinScript(l) === latin) ?? (latin ? "en" : (studied[0] ?? "ja"));
}

/** For a manga the number of a picture is that of its page. */
async function putInOrder(into: string, pages: number[]) {
  if (pages.every((number, page) => number === page)) return;
  for (const [page, number] of pages.entries()) await rename(path.join(into, String(number)), path.join(into, `page-${page}`));
  const names = await readdir(into);
  for (const name of names) if (!name.startsWith("page-")) await rm(path.join(into, name));
  for (const name of names) if (name.startsWith("page-")) await rename(path.join(into, name), path.join(into, name.slice(5)));
}

let reading: Promise<unknown> = Promise.resolve();
/** One book after the other, or several large ones would need the memory of all of them at once. */
function inTurn<T>(read: () => Promise<T>): Promise<T> {
  const mine = reading.then(read);
  reading = mine.catch(() => {});
  return mine;
}

/** A folder gets its name only once everything is in it, and the database hears about it last. */
export async function unpackBook(user: { id: string; languages: { language: string }[] }, id: string, name: string): Promise<string> {
  const part = partOf(id), file = path.join(part, UPLOAD);
  try {
    const { facts, ...book } = await inTurn(() => readFileOf(file, name, part)), { pages } = book;
    const letters = book.chapters.map((c) => c.lines.reduce((sum, l) => sum + lettersIn(l.text), 0)), total = letters.reduce((a, b) => a + b, 0);
    if (book.chapters.length > LIMITS.chapters || total > LIMITS.letters) throw new InvalidInput(TOO_LARGE);
    await rm(file);
    if (pages) await putInOrder(part, pages);
    const pictures = pages ? pages.map((n) => facts[n]!) : facts.map(([width, height]) => [width, height]);
    const cover = pages && book.cover !== null ? Math.max(0, pages.indexOf(book.cover)) : book.cover;
    const language = book.language ?? likelyLanguage(book, user.languages.map((l) => l.language));
    await rename(part, folderOf(id));
    await transaction(async (db) => {
      await db.query(
        "INSERT INTO books (id, user_id, kind, title, series, author, language, pictures, cover, letters) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)",
        [id, user.id, pages ? "manga" : "text", clean(book.title, 300) ?? "Untitled", clean(book.series, 200), clean(book.author, 200), language, JSON.stringify(pictures), cover, total],
      );
      for (const [n, c] of book.chapters.entries()) await db.query("INSERT INTO book_chapters (media_key, book_id, number, title, lines, letters) VALUES ($1, $2, $3, $4, $5, $6)", [chapterKey(id, n), id, n, clean(c.title, 200), JSON.stringify(c.lines), letters[n]]);
    });
    return id;
  } catch (err) {
    await rm(part, { recursive: true, force: true }).catch(() => {});
    await rm(folderOf(id), { recursive: true, force: true }).catch(() => {});
    throw told(err);
  }
}

const clean = (text: string | null, max: number) => text?.replace(/[\u0000-\u001f]+/g, " ").trim().slice(0, max) || null;

/** For a manga whose text came in a file of its own. */
export async function addText(userId: string, id: string, file: string): Promise<void> {
  const book = await one<{ pictures: Pictures }>("SELECT pictures FROM books WHERE id::text = $1 AND user_id = $2 AND kind = 'manga'", [id, userId]);
  if (!book) throw new InvalidInput("That manga is no longer here.");
  const mokuro = readMokuro(file), lines = bubbleLines(mokuro, book.pictures.map(([, , name], i) => name ?? String(i)));
  if (!lines.length) throw new InvalidInput("The text in that Mokuro file belongs to other pictures.");
  const letters = lines.reduce((sum, l) => sum + lettersIn(l.text), 0);
  await transaction(async (db) => {
    await db.query("UPDATE books SET letters = $2, series = COALESCE($3, series), title = COALESCE($4, title), language = COALESCE($5, language) WHERE id = $1", [id, letters, clean(mokuro.title, 200), clean(mokuro.volume, 300), languageOfScript(lines.map((l) => l.text).join(""))]);
    await db.query("UPDATE book_chapters SET lines = $2, letters = $3, made_at = now() WHERE book_id = $1", [id, JSON.stringify(lines), letters]);
  });
}

// ------------------------------------------------------------------ pictures

export async function openPicture(id: string, number: number): Promise<{ bytes: Buffer; type: string } | null> {
  const bytes = await readFile(path.join(folderOf(id), String(number))).catch(() => null);
  const type = bytes && pictureType(bytes);
  return type ? { bytes, type } : null;
}

export const removeFiles = (ids: string[]) => Promise.all(ids.map((id) => rm(folderOf(id), { recursive: true, force: true })));

const ABANDONED_MS = 24 * 3600_000;
/**
 * Clears out what an upload left that never finished. A folder that belongs to
 * no book stays, because after an older backup was restored, a newer one can
 * still bring its book back.
 */
export async function clearUploads(): Promise<void> {
  for (const name of await readdir(folder()).catch(() => [])) {
    if (!name.endsWith(".part")) continue;
    const made = await stat(path.join(folder(), name)).catch(() => null);
    if (made && Date.now() - made.mtimeMs > ABANDONED_MS) await rm(path.join(folder(), name), { recursive: true, force: true });
  }
}
