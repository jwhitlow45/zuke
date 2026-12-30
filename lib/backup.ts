import { randomUUID } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { mkdir, open, readdir, rename, rm, stat, type FileHandle } from "node:fs/promises";
import path from "node:path";
import { pipeline } from "node:stream";
import { pipeline as finished } from "node:stream/promises";
import { constants, createGunzip, createGzip, gunzipSync } from "node:zlib";
import type { PoolClient } from "pg";
import { copyIn, copyOut } from "./copy";
import { canDecrypt, encrypt } from "./crypto";
import { DatabaseUnavailable, one, pool, query, schema, SCHEMA_LOCK, transaction, type Queryable } from "./db";
import { InvalidInput } from "./entries";
import { addDays, localDay, zonedTime } from "./time";

/**
 * Backups of everything people have in Zuke, one file each.
 *
 * Not made with pg_dump, because what that writes is restored by running it. A
 * file somebody uploads must never be run, so this holds only names, which are
 * compared with those in the database, and rows, which go in through COPY.
 *
 * A file is gzip around text: a line of JSON that says which tables and columns
 * follow, the rows of each table as COPY writes them, a line with \. after each
 * table, and a line of JSON with how many rows there were. A backup that was cut
 * short lacks that line.
 */

/** What a backup holds, each table after those it refers to. */
export const KEPT = [
  "users", "user_languages", "daily_goals", "goals", "recovery_codes", "sso_identities", "api_tokens", "connections", "entries", "uncounted", "deleted_viewings", "language_rules",
  "subtitle_rules", "live_sessions", "import_items", "transcripts", "saved_words", "word_audio", "word_deliveries", "card_removals", "known_words", "books", "book_chapters", "saved", "playlists", "playlist_items", "recorded_decks", "audio_decks", "card_recordings",
] as const;
/** What comes back by itself, is over soon, or would let somebody in again who was shut out since. A test makes sure every table is in one of the two. */
export const LEFT_OUT = [
  "sessions", "invites", "login_failures", "backup_trouble", "newest_release", "youtube_clips", "youtube_answers", "recordings",
  "vocabularies", "vocabulary_words", "learned_cards", "wanted_transcripts", "missing_lyrics", "dictionary_entries", "dictionary_terms", "dictionary_names", "dictionary_versions", "wiktionary_words", "wiktionary_forms",
] as const;

/** Goes up when older versions could no longer make sense of a file. New tables and columns are noticed without it. */
const FORMAT = 1;

/** The name the worker gives its connections, so that a restore can end them. */
export const WORKER = "zuke-worker";
const BACKUP_LOCK = 7285003;

// --------------------------------------------------------------------- files

const KINDS = ["daily", "manual", "restore", "added"] as const;
type Kind = (typeof KINDS)[number];
/** `made` is what it brings back. `kept` is when it was put here, which for a file from elsewhere is later. */
export type Backup = { id: string; kind: Kind; made: Date; kept: Date; size: number };

const folder = () => process.env.BACKUP_DIR || path.join(/* turbopackIgnore: true */ process.cwd(), "backups");
/** Down to the millisecond, or a restore undone at once would write the present over the very file it reads. */
const ID = /^(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)(\d{3})Z-(\w+)$/;
const idOf = (made: Date, kind: Kind) => `${made.toISOString().replace(/[-:.]/g, "")}-${kind}`;

/** Null for anything but the name of a backup, which can come from an address somebody typed. */
function readId(id: string): { made: Date; kind: Kind } | null {
  const [, y, mo, d, h, mi, s, ms, kind] = ID.exec(id) ?? [];
  const made = new Date(`${y}-${mo}-${d}T${h}:${mi}:${s}.${ms}Z`);
  return KINDS.includes(kind as Kind) && !Number.isNaN(made.getTime()) ? { made, kind: kind as Kind } : null;
}

export const fileName = (id: string) => `zuke-${id}.backup`;
const pathOf = (id: string) => path.join(folder(), fileName(id));

export async function listBackups(): Promise<Backup[]> {
  const names = await readdir(folder()).catch(() => []);
  const found = await Promise.all(names.map(async (name): Promise<Backup | null> => {
    const id = /^zuke-(.+)\.backup$/.exec(name)?.[1] ?? "";
    const known = readId(id);
    // One can be cleared out between the two looks.
    const file = known && (await stat(pathOf(id)).catch(() => null));
    return file ? { id, ...known, kept: file.mtime, size: file.size } : null;
  }));
  return found.filter((b) => b !== null).sort((a, b) => b.made.getTime() - a.made.getTime() || b.kept.getTime() - a.kept.getTime());
}

export async function openBackup(id: string): Promise<{ file: FileHandle; size: number } | null> {
  if (!readId(id)) return null;
  const file = await open(pathOf(id)).catch(() => null);
  return file && { file, size: (await file.stat()).size };
}

const DAYS = 7, WEEKS = 4, OTHERS = 5;
const WEEK_MS = 7 * 86_400_000;
/** Weeks since a Monday. */
const weekOf = (date: Date) => Math.floor((date.getTime() - Date.UTC(2024, 0, 1)) / WEEK_MS);

/** Of the daily ones the newest seven, and the last of each week for four weeks before those. Of all others the newest five. */
export function outdated(all: Backup[]): Backup[] {
  const daily = all.filter((b) => b.kind === "daily").sort((a, b) => b.made.getTime() - a.made.getTime());
  const weekly = daily.slice(DAYS).filter((b, i, older) => i === 0 || weekOf(b.made) !== weekOf(older[i - 1]!.made)).slice(0, WEEKS);
  const others = all.filter((b) => b.kind !== "daily").sort((a, b) => b.kept.getTime() - a.kept.getTime());
  const stays = new Set([...daily.slice(0, DAYS), ...weekly, ...others.slice(0, OTHERS)]);
  return all.filter((b) => !stays.has(b));
}

/** Longer than any file goes without growing while it is being written. */
const ABANDONED_MS = 3600_000;

async function clearOut() {
  for (const { id } of outdated(await listBackups())) await rm(pathOf(id), { force: true });
  for (const name of await readdir(folder())) {
    if (!name.endsWith(".part")) continue;
    const file = await stat(path.join(folder(), name)).catch(() => null);
    if (file && Date.now() - file.mtimeMs > ABANDONED_MS) await rm(path.join(folder(), name), { force: true });
  }
}

const into = (file: string) => createWriteStream(file, { flags: "wx", mode: 0o600, flush: true });

/** Written under another name until it is whole and has been read back, so a file with the name of a backup always is one. */
async function put(write: (part: string) => Promise<string>): Promise<string> {
  const part = path.join(folder(), `${randomUUID()}.part`);
  try {
    await mkdir(folder(), { recursive: true, mode: 0o700 });
    const id = await write(part);
    await rename(part, pathOf(id));
    return id;
  } catch (err) {
    await rm(part, { force: true }).catch(() => {});
    throw err;
  }
}

const FULL = ["ENOSPC", "EDQUOT"], CLOSED = ["EACCES", "EPERM", "EROFS", "ENOENT", "ENOTDIR"];

/** For an admin to read. What exactly happened goes into the log. */
function told(err: unknown, otherwise: string): Error {
  if (err instanceof InvalidInput || err instanceof DatabaseUnavailable) return err;
  console.error("backup:", err);
  const { code = "" } = err as NodeJS.ErrnoException;
  if (FULL.includes(code)) return new InvalidInput("The disk is full.");
  if (CLOSED.includes(code)) return new InvalidInput(`Zuke cannot write to the backup folder. It has to belong to user ${process.getuid?.()}.`);
  return new InvalidInput(otherwise);
}

// ------------------------------------------------------------------- writing

type Table = [name: string, columns: string[]];
type Header = { made: Date; secret: string; tables: Table[] };

/** The tables as they are now. */
async function tablesNow(db: Queryable): Promise<Table[]> {
  const { rows } = await db.query<{ name: string; columns: string[] }>(
    `SELECT c.relname AS name, array_agg(a.attname::text ORDER BY a.attnum) AS columns FROM pg_class c JOIN pg_attribute a ON a.attrelid = c.oid
     WHERE c.oid = ANY($1::text[]::regclass[]) AND a.attnum > 0 AND NOT a.attisdropped GROUP BY c.relname`,
    [KEPT],
  );
  const columns = new Map(rows.map((r) => [r.name, r.columns]));
  return KEPT.map((name) => [name, columns.get(name)!]);
}

const target = (db: PoolClient, [name, columns]: Table) => `${db.escapeIdentifier(name)} (${columns.map((c) => db.escapeIdentifier(c)).join(", ")})`;

const TABLE_END = "\\.\n";
/** How much goes from one step to the next, both ways. In small pieces everything takes several times as long. */
const PIECE = 256 * 1024;

async function* contents(db: PoolClient, made: Date): AsyncGenerator<string | Buffer> {
  // Whatever the server is set to, these come out in the one way that every other reads back as the same.
  await db.query("SET LOCAL DateStyle = 'ISO'; SET LOCAL bytea_output = 'hex'; SET LOCAL extra_float_digits = 1");
  const tables = await tablesNow(db);
  // Only the same APP_SECRET can read `secret`, which tells whether it can read the others in here.
  yield `${JSON.stringify({ zuke: FORMAT, made, secret: encrypt("zuke"), tables })}\n`;
  const counts: number[] = [];
  for (const table of tables) {
    let count = 0, size = 0, batch: Buffer[] = [];
    for await (const row of copyOut(db, `COPY ${target(db, table)} TO STDOUT`) as AsyncIterable<Buffer>) {
      count++;
      batch.push(row);
      size += row.length;
      if (size < PIECE) continue;
      yield Buffer.concat(batch);
      [batch, size] = [[], 0];
    }
    yield Buffer.concat([...batch, Buffer.from(TABLE_END)]);
    counts.push(count);
  }
  yield `${JSON.stringify({ rows: counts })}\n`;
}

const write = (db: PoolClient, kind: Kind, made: Date) =>
  put(async (part) => {
    // Sound hardly gets any smaller, however long it is tried, and a restore holds everybody up meanwhile.
    await finished(contents(db, made), createGzip({ level: constants.Z_BEST_SPEED, chunkSize: PIECE }), into(part));
    await check(part, db);
    return idOf(made, kind);
  });

/** One at a time, here and in the worker. */
async function takeTurn(db: Queryable) {
  const { rows } = await db.query<{ mine: boolean }>("SELECT pg_try_advisory_xact_lock($1) AS mine", [BACKUP_LOCK]);
  if (!rows[0]!.mine) throw new InvalidInput("Another backup is being made or restored. Try again in a minute.");
}

export async function backUp(kind: "daily" | "manual", now = new Date()): Promise<void> {
  try {
    await transaction(async (db) => {
      // Everything as it was at one moment, while people go on using Zuke.
      await db.query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY");
      await takeTurn(db);
      await write(db, kind, now);
    });
    await clearOut();
  } catch (err) {
    throw told(err, "The backup could not be made. The server's log says why.");
  }
  await query("DELETE FROM backup_trouble");
}

// ------------------------------------------------------------------- reading

class Damaged extends InvalidInput {
  constructor() { super("This backup is damaged or incomplete."); }
}
const NOT_OURS = "This is not a backup from Zuke.";
/** Longer than a line of JSON in a backup gets. */
const LONGEST_LINE = 1024 * 1024;

/** Reads a file from start to end, with little of it in memory at any time. A small server can have less of that than the backup is large. */
class Reader {
  /** Begins with the end of the line before, so that the end of a table looks the same after its last row and where there are none. */
  private rest = Buffer.from("\n");
  private readonly chunks: AsyncIterator<Buffer>;
  constructor(file: string) {
    // What goes wrong with the file reaches whoever reads the chunks.
    this.chunks = pipeline(createReadStream(file, { highWaterMark: PIECE }), createGunzip({ chunkSize: PIECE }), () => {})[Symbol.asyncIterator]();
  }

  private async more(): Promise<boolean> {
    const next = await this.chunks.next().catch((err: NodeJS.ErrnoException) => {
      throw err.code?.startsWith("Z_") ? new Damaged() : err;
    });
    if (next.done) return false;
    this.rest = Buffer.concat([this.rest, next.value]);
    return true;
  }

  private async json(): Promise<Record<string, unknown>> {
    let end: number;
    while ((end = this.rest.indexOf(10, 1)) < 0) if (this.rest.length > LONGEST_LINE || !(await this.more())) throw new Damaged();
    const text = this.rest.toString("utf8", 1, end);
    this.rest = this.rest.subarray(end);
    try {
      const value: unknown = JSON.parse(text);
      if (value && typeof value === "object") return value as Record<string, unknown>;
    } catch {
      // Falls through to the same answer.
    }
    throw new Damaged();
  }

  async header(): Promise<Header> {
    const header = await this.json().catch((err: unknown) => { throw err instanceof Damaged ? new InvalidInput(NOT_OURS) : err; });
    return readHeader(header);
  }

  /** The rows of the next table, in pieces of any size. */
  async *rows(): AsyncGenerator<Buffer> {
    const end = `\n${TABLE_END}`;
    // The first piece leaves out the end of the line before.
    for (let from = 1; ;) {
      const at = this.rest.indexOf(end);
      // Without the end in sight, the last few bytes can be the start of it.
      const upTo = at < 0 ? this.rest.length - end.length + 1 : at + 1;
      if (upTo > from) {
        yield this.rest.subarray(from, upTo);
        from = 0;
        if (at < 0) this.rest = this.rest.subarray(upTo);
      }
      if (at >= 0) return void (this.rest = this.rest.subarray(at + end.length - 1));
      if (!(await this.more())) throw new Damaged();
    }
  }

  /** How many rows each table had. Reaching the end of the file is also what proves gzip's checksum right. */
  async end(): Promise<unknown> {
    const { rows } = await this.json();
    while (this.rest.length <= 1) if (!(await this.more())) return rows;
    throw new Damaged();
  }

  close = () => this.chunks.return?.();
}

function readHeader({ zuke, made, secret, tables }: Record<string, unknown>): Header {
  const at = new Date(String(made));
  const wellFormed = Array.isArray(tables) && tables.every((t: unknown) => Array.isArray(t) && typeof t[0] === "string" && Array.isArray(t[1]) && t[1].length > 0 && t[1].every((c) => typeof c === "string"));
  if (typeof zuke !== "number" || typeof secret !== "string" || Number.isNaN(at.getTime()) || !readId(idOf(at, "added")) || !wellFormed) throw new InvalidInput(NOT_OURS);
  if (zuke > FORMAT) throw new Newer();
  return { made: at, secret, tables: tables as Table[] };
}

class Newer extends InvalidInput {
  constructor() { super("This backup is from a newer version of Zuke. Update Zuke first."); }
}

/** Reads all of it, and refuses what this version could not restore. */
async function check(file: string, db: Queryable): Promise<Header> {
  const known = new Map(await tablesNow(db));
  const reader = new Reader(file);
  try {
    const header = await reader.header();
    // Older versions have fewer. A column that is ever dropped has to be passed over here, or older backups would count as newer.
    for (const [table, columns] of header.tables) if (columns.some((c) => !known.get(table)?.includes(c))) throw new Newer();
    const counts: number[] = [];
    for (const _ of header.tables) {
      let count = 0;
      for await (const piece of reader.rows()) for (let at = piece.indexOf(10); at >= 0; at = piece.indexOf(10, at + 1)) count++;
      counts.push(count);
    }
    if (JSON.stringify(await reader.end()) !== JSON.stringify(counts)) throw new Damaged();
    return header;
  } finally {
    await reader.close();
  }
}

/** Whether the keys in it can be read here. Only the start of the file is looked at. */
export async function sameSecret(id: string): Promise<boolean> {
  const file = await open(pathOf(id)).catch(() => null);
  if (!file) return false;
  try {
    const { buffer, bytesRead } = await file.read(Buffer.alloc(16 * 1024), 0, 16 * 1024, 0);
    const text = gunzipSync(buffer.subarray(0, bytesRead), { finishFlush: constants.Z_SYNC_FLUSH }).toString("utf8");
    return canDecrypt(readHeader(JSON.parse(text.slice(0, text.indexOf("\n"))) as Record<string, unknown>).secret);
  } catch {
    return false;
  } finally {
    await file.close();
  }
}

// ------------------------------------------------------- a file from elsewhere

/** Stops the wrong file from filling the disk. */
const LARGEST = 8 * 1024 ** 3;

async function* limited(chunks: AsyncIterable<Uint8Array>) {
  let size = 0;
  for await (const chunk of chunks) {
    size += chunk.length;
    if (size > LARGEST) throw new InvalidInput("That is too large.");
    yield chunk;
  }
}

/** Puts a file among the others, if it is a backup. Restoring it is a step of its own, the same as for those made here. */
export async function addBackup(chunks: AsyncIterable<Uint8Array>): Promise<void> {
  try {
    await put(async (part) => {
      await finished(limited(chunks), into(part));
      return idOf((await check(part, pool())).made, "added");
    });
    await clearOut();
  } catch (err) {
    throw told(err, "The file could not be read. Try again.");
  }
}

// ----------------------------------------------------------------- restoring

/** Refused rows, broken links between tables, and the like. */
const DOES_NOT_FIT = "This backup could not be restored, so nothing was changed. The server's log says why.";
const BUSY = "Zuke is busy, such as with an import. Try again in a few minutes.";
const LOCK_NOT_AVAILABLE = "55P03", DEADLOCK = "40P01";

/**
 * Puts everything back to how it was in a backup, or changes nothing at all.
 * Everyone whose account is in it stays signed in. The rest of Zuke waits
 * meanwhile, so nothing is written half way through.
 */
export async function restoreBackup(id: string, now = new Date()): Promise<void> {
  const file = pathOf(id);
  try {
    await check(file, pool());
    await transaction(async (db) => {
      await takeTurn(db);
      // The worker starts again as soon as it is stopped, and then waits here.
      await db.query("SELECT pg_advisory_xact_lock($1)", [SCHEMA_LOCK]);
      await db.query("SET LOCAL lock_timeout = '30s'");
      await db.query(`LOCK TABLE ${[...KEPT, "sessions", "invites"].join(", ")} IN ACCESS EXCLUSIVE MODE`);
      await db.query("SET LOCAL lock_timeout = 0");
      // What it is in the middle of comes from before, such as how far it had read somebody's past. Written after this, the time between would be lost for good.
      await db.query("SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = current_database() AND application_name = $1", [WORKER]);
      const present = await write(db, "restore", now);
      try {
        await replaceAll(db, file);
      } catch (err) {
        // Nothing changed, so there is nothing to go back to.
        await rm(pathOf(present), { force: true });
        throw err;
      }
    });
    await clearOut();
  } catch (err) {
    const { code } = err as { code?: string };
    if (code === LOCK_NOT_AVAILABLE || code === DEADLOCK) throw new InvalidInput(BUSY);
    throw told(err, DOES_NOT_FIT);
  }
  await query("DELETE FROM backup_trouble");
}

async function replaceAll(db: PoolClient, file: string) {
  await db.query("CREATE TEMP TABLE signed_in ON COMMIT DROP AS SELECT * FROM sessions WHERE verified");
  // An older backup can break a rule made since, such as one copy of each saved word. The schema clears that up as it makes these again.
  const { rows: rules } = await db.query<{ name: string }>(
    "SELECT indexrelid::regclass::text AS name FROM pg_index i WHERE indrelid = ANY($1::text[]::regclass[]) AND indisunique AND NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conindid = indexrelid)", [KEPT],
  );
  for (const { name } of rules) await db.query(`DROP INDEX ${name}`);
  await db.query(`TRUNCATE ${[...KEPT, "sessions", "invites"].join(", ")}`);

  const reader = new Reader(file);
  try {
    for (const table of (await reader.header()).tables) await copyIn(db, `COPY ${target(db, table)} FROM STDIN`, reader.rows());
  } finally {
    await reader.close();
  }
  await db.query(await schema());

  if (!(await db.query("SELECT 1 FROM users WHERE is_admin LIMIT 1")).rowCount) throw new InvalidInput("There is no admin in this backup, so nothing was changed.");
  await db.query("INSERT INTO sessions SELECT s.* FROM signed_in s JOIN users u ON u.id = s.user_id");
  await forgetUnreadableCodes(db);
  await countOn(db);
}

/** Two-factor codes made with another APP_SECRET would lock their owner out. Connections say by themselves that their key cannot be read. */
async function forgetUnreadableCodes(db: Queryable) {
  const { rows } = await db.query<{ id: string; totp_secret: string }>("SELECT id, totp_secret FROM users WHERE totp_secret IS NOT NULL");
  const lost = rows.filter((u) => !canDecrypt(u.totp_secret)).map((u) => u.id);
  await db.query("UPDATE users SET totp_secret = NULL, totp_enabled_at = NULL, totp_last_step = 0 WHERE id = ANY($1::uuid[])", [lost]);
  await db.query("DELETE FROM recovery_codes WHERE user_id = ANY($1::uuid[])", [lost]);
}

/** Numbers given out by the database go on after the highest in use. Never back, since this is the one thing here that is not undone when the rest fails. */
async function countOn(db: Queryable) {
  const { rows } = await db.query<{ name: string; col: string }>("SELECT table_name AS name, column_name AS col FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = ANY($1) AND column_default LIKE 'nextval(%'", [KEPT]);
  for (const { name, col } of rows) await db.query(`SELECT setval(s, GREATEST(nextval(s), (SELECT max(${col}) + 1 FROM ${name})), false) FROM pg_get_serial_sequence('${name}', '${col}') AS s`);
}

// --------------------------------------------------------------- every night

const HOUR = 4;

/** The next nightly backup, by the clock of whoever has been admin the longest. Null when it is due now, also because Zuke was off at the time. */
export function nextBackup(all: Backup[], timezone: string, now = new Date()): Date | null {
  const at = (day: string) => zonedTime(day, HOUR, 0, timezone);
  const today = localDay(now, timezone, 0);
  const next = at(today) > now ? at(today) : at(addDays(today, 1));
  const last = at(today) > now ? at(addDays(today, -1)) : at(today);
  // One from the future was made before the clock was set back.
  return all.some((b) => b.kind === "daily" && b.made >= last && b.made <= now) ? next : null;
}

export const adminZone = async () => (await one<{ timezone: string }>("SELECT timezone FROM users WHERE is_admin ORDER BY created_at LIMIT 1"))?.timezone;

export async function backupState(now = new Date()): Promise<{ all: Backup[]; next: Date | null; trouble: string | null }> {
  const [all, timezone, trouble] = await Promise.all([listBackups(), adminZone(), one<{ message: string }>("SELECT message FROM backup_trouble")]);
  return { all, next: nextBackup(all, timezone ?? "UTC", now), trouble: trouble?.message ?? null };
}

/** Writing much and failing every minute would wear out a disk that is full. */
const RETRY_MS = 3600_000;
let retryAt = 0;

/** For the worker, which asks every minute. */
export async function backUpWhenDue(now = new Date()): Promise<void> {
  // Without an admin there is nobody yet, and nothing to keep.
  const timezone = now.getTime() < retryAt ? undefined : await adminZone();
  if (!timezone || nextBackup(await listBackups(), timezone, now)) return;
  try {
    await backUp("daily", now);
  } catch (err) {
    retryAt = now.getTime() + RETRY_MS;
    await query("INSERT INTO backup_trouble (message) VALUES ($1) ON CONFLICT (id) DO UPDATE SET message = EXCLUDED.message", [(err as Error).message]);
    throw err;
  }
}
