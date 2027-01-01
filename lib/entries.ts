import { CATEGORIES, type Category } from "./categories";
import type { Queryable } from "./db";
import { one, query, transaction } from "./db";
import { decideLanguage, pickRule, type AudioTrack, type Rule, type SubtitleRule } from "./decide";
import type { User } from "./auth";
import { normalizeLanguage } from "./languages";
import { placeNamed, placeOf, siteAt, SPOTIFY_MUSIC } from "./places";
import { MEDIA_SERVERS } from "./sources/catalog";
import { localDay } from "./time";
import { VIDEO_ID } from "./youtubeIds";

/** Immersion entries: what they are, how they are validated, and how they are stored. */

export type EntryStatus = "logged" | "review" | "skipped";

export type Entry = {
  id: string;
  status: EntryStatus;
  language: string | null;
  category: Category;
  title: string;
  series: string | null;
  source: string;
  library: string | null;
  /** Where it was watched, only when somebody chose it. See lib/places.ts. */
  site: string | null;
  url: string | null;
  occurred_at: Date;
  seconds: number;
  estimated: boolean;
  subtitle_language: string | null;
  /** Whether Review asks which subtitles were on, because nobody knows. */
  asks_subtitles: boolean;
  tagged_language: string | null;
  language_reason: string | null;
  /** See Decision in lib/decide.ts. Null for what was stored before this was kept. */
  dub: boolean | null;
  units: number | null;
  unit_name: string | null;
  notes: string | null;
  media_ref: Record<string, string>;
  connection_id: string | null;
};

export type NewEntry = Omit<Partial<Entry>, "id"> &
  Pick<Entry, "category" | "title" | "source" | "occurred_at" | "seconds"> & { external_id?: string | null };

export const LIMITS = { title: 300, series: 200, site: 60, url: 2000, notes: 2000, maxSeconds: 86_400 } as const;

const COLUMNS = [
  "status", "language", "category", "title", "series", "source", "library", "site", "url", "occurred_at", "seconds", "estimated",
  "subtitle_language", "asks_subtitles", "tagged_language", "language_reason", "dub", "units", "unit_name", "notes", "media_ref", "connection_id", "external_id",
] as const;

const clip = (value: string | null | undefined, max: number) => value?.replace(/\0/g, "").trim().slice(0, max) || null;

/**
 * What to do when the same thing is imported twice.
 *
 *   ignore  the first one stands
 *   set     the source reports running totals, so take the newer total
 *   grow    the same, but never less, for a player that may be open twice or a deck that lost cards
 *   add     the source reports only what is new, so accumulate
 *
 * Only the amounts ever change, and subtitles nobody knew yet. A language or
 * title the user corrected stays corrected. So does an amount: a running total
 * only adds what is new since the last one, which leaves the correction in place.
 */
export type OnDuplicate = "ignore" | "set" | "grow" | "add";

/** Which video the entry `e` is of, by its name in lib/items.ts. Goes with `FROM_SERVER`. */
export const VIDEO_OF = "CASE WHEN e.media_ref ? 'youtube' THEN 'youtube:' || (e.media_ref->>'youtube') ELSE 'media:' || c.id || ':' || (e.media_ref->>c.type) END";
/** The media server the entry `e` came from, as `c`. */
export const FROM_SERVER = `LEFT JOIN connections c ON c.id = e.connection_id AND c.type IN ('${MEDIA_SERVERS.join("', '")}')`;

/**
 * How many seconds of a video were watched, without what somebody took back by
 * marking it as not watched. For a query that groups entries by video, with
 * `watched_marks` joined as `m`. An entry from before the mark can still grow,
 * and can be deleted, which must not take anything from what came after.
 * `already` counts every entry, so for a query that takes only some of them, an
 * old one that grows can go unseen.
 */
export const SECONDS_WATCHED = `(COALESCE(sum(seconds) FILTER (WHERE m.watched IS NOT FALSE OR occurred_at > m.marked_at), 0)
  + GREATEST(0, COALESCE(sum(seconds) FILTER (WHERE NOT m.watched AND occurred_at <= m.marked_at), 0) - COALESCE(max(m.already), 0)))::int`;

/** Sources that would bring a deleted entry back: a player still open, or Spotify's recently played list. */
const REPLAYED = ["player", "reader", "browser", "spotify"];
/** These report days or sessions of the past over and over, so theirs are remembered for good. Time added to one later still counts. */
const RECOUNTED = ["anki", "mochi", "audiobookshelf"];

export async function insertEntry(db: Queryable, userId: string, entry: NewEntry, onDuplicate: OnDuplicate = "ignore"): Promise<string | null> {
  if (entry.external_id && RECOUNTED.includes(entry.source) && onDuplicate !== "ignore") {
    const deleted = (await db.query<{ seconds: number; units: number }>("SELECT seconds, units FROM deleted_viewings WHERE user_id = $1 AND external_id = $2", [userId, entry.external_id])).rows[0];
    // Every total it reports from now on is taken as what came after the deletion.
    if (deleted) entry = { ...entry, seconds: Math.round(entry.seconds) - deleted.seconds, units: entry.units && Math.max(0, entry.units - deleted.units) };
    if (deleted && entry.seconds <= 0) return null;
  }
  const row: Record<(typeof COLUMNS)[number], unknown> = {
    status: entry.status ?? "logged",
    language: entry.language ?? null,
    category: entry.category,
    title: clip(entry.title, LIMITS.title) ?? "Untitled",
    series: clip(entry.series, LIMITS.series),
    source: entry.source,
    library: clip(entry.library, LIMITS.series),
    site: clip(entry.site, LIMITS.site),
    url: clip(entry.url, LIMITS.url),
    occurred_at: entry.occurred_at,
    seconds: Math.min(LIMITS.maxSeconds, Math.max(0, Math.round(entry.seconds))),
    estimated: entry.estimated ?? false,
    subtitle_language: entry.subtitle_language ?? null,
    asks_subtitles: entry.asks_subtitles ?? false,
    tagged_language: entry.tagged_language ?? null,
    language_reason: entry.language_reason ?? null,
    dub: entry.dub ?? null,
    units: entry.units ?? null,
    unit_name: entry.unit_name ?? null,
    notes: clip(entry.notes, LIMITS.notes),
    media_ref: JSON.stringify(entry.media_ref ?? {}),
    connection_id: entry.connection_id ?? null,
    external_id: entry.external_id ?? null,
  };
  const known = "COALESCE(entries.reported, entries.seconds)";
  const running = (total: string, units = "EXCLUDED.units") => `DO UPDATE SET seconds = LEAST(${LIMITS.maxSeconds}, GREATEST(0, entries.seconds + ${total} - ${known})), reported = ${total}, units = ${units}${subtitles}`;
  // A player can start before its subtitles have loaded.
  const subtitles = ", subtitle_language = CASE WHEN entries.asks_subtitles THEN EXCLUDED.subtitle_language ELSE entries.subtitle_language END, asks_subtitles = entries.asks_subtitles AND EXCLUDED.asks_subtitles";
  const conflict = {
    ignore: "DO NOTHING",
    set: running("EXCLUDED.seconds"),
    grow: running(`GREATEST(EXCLUDED.seconds, ${known})`, "GREATEST(EXCLUDED.units, entries.units)"),
    add: `DO UPDATE SET seconds = LEAST(${LIMITS.maxSeconds}, entries.seconds + EXCLUDED.seconds), units = entries.units + EXCLUDED.units, estimated = entries.estimated OR EXCLUDED.estimated`,
  }[onDuplicate];
  const result = await db.query<{ id: string }>(
    `INSERT INTO entries (user_id, ${COLUMNS.join(", ")})
     VALUES ($1, ${COLUMNS.map((_, i) => `$${i + 2}`).join(", ")})
     ON CONFLICT (user_id, external_id) WHERE external_id IS NOT NULL ${conflict} RETURNING id`,
    [userId, ...COLUMNS.map((c) => row[c])],
  );
  return result.rows[0]?.id ?? null;
}

/** What a player hears back. `renew` asks it to count from here as a new viewing. */
export type Counted = { tracked: boolean; reason?: string; renew?: boolean };

export type Report = { started: Date; seconds: number; session: string };
/** What a page says about the time spent on it. Also for a book, which is read and not watched. */
export function readReport(input: Record<string, unknown>, days = 7): Report {
  const session = String(input.session ?? "");
  if (!/^[a-z0-9-]{8,64}$/i.test(session)) throw new InvalidInput("Missing session.");
  const started = new Date(Number(input.started));
  const elapsed = (Date.now() - started.getTime()) / 1000;
  // Days, because a page that could not reach the server keeps its total until it can.
  if (!(elapsed >= -60 && elapsed < days * 86_400)) throw new InvalidInput("Bad start time.");
  // A page cannot have played for longer than it has been open.
  return { session, started, seconds: Math.min(Math.max(0, Number(input.seconds) || 0), elapsed + 5) };
}

/** Logs the running total of a player, which goes on reporting whatever the person does with the entry meanwhile. `amount` works out its units in the same transaction. */
export async function countViewing(user: User, entry: NewEntry & { external_id: string }, amount?: (db: Queryable) => Promise<number | null>): Promise<Counted> {
  const status = await transaction(async (db) => {
    const id = await insertEntry(db, user.id, amount ? { ...entry, units: await amount(db) } : entry, "grow");
    // Looked up only now, because one being deleted at this moment holds up the line above until it is gone.
    if ((await db.query("SELECT 1 FROM deleted_viewings WHERE user_id = $1 AND external_id = $2", [user.id, entry.external_id])).rowCount) {
      await db.query("DELETE FROM entries WHERE id = $1", [id]);
      return null;
    }
    return (await db.query<{ status: EntryStatus }>("SELECT status FROM entries WHERE id = $1", [id])).rows[0]!.status;
  });
  if (!status) return { tracked: false, renew: true, reason: "Deleted from\u00a0History." };
  if (status === "skipped") return { tracked: false, reason: "Marked as not\u00a0counted." };
  const day = (at: Date) => localDay(at, user.timezone, user.day_start_hour);
  // An entry belongs to the day it began, so one that runs past the end of the day would hide the next day's time.
  const renew = day(entry.occurred_at) !== day(new Date()) || undefined;
  return status === "review" ? { tracked: true, renew, reason: "Logged. Review it in\u00a0History." } : { tracked: true, renew };
}

/** Puts what somebody typed in place of what an entry says. With `keepSeconds` its time stays as it is now, since something still playing has grown past what the form was opened with. */
export async function correctEntry(userId: string, id: string, e: NewEntry, keepSeconds: boolean): Promise<boolean> {
  const rows = await query(
    // Remembers what its source had reported, so the next report adds to the corrected time and does not replace it.
    // Unknown subtitles that somebody dismissed in Review stay dismissed.
    `UPDATE entries SET status = 'logged', reported = COALESCE(reported, seconds), title = $3, series = $4, category = $5, language = $6, seconds = CASE WHEN $13 THEN seconds ELSE $7 END, occurred_at = $8, subtitle_language = $9, asks_subtitles = $14 AND (asks_subtitles OR subtitle_language IS NOT NULL OR category <> 'watching'), url = $10, notes = $11, site = $12,
       language_reason = CASE WHEN language IS DISTINCT FROM $6 AND language_reason IS NOT NULL THEN 'Set by hand.' ELSE language_reason END
     WHERE id::text = $1 AND user_id = $2 RETURNING id`,
    [id, userId, e.title, e.series, e.category, e.language, Math.round(e.seconds), e.occurred_at, e.subtitle_language, e.url, e.notes, e.site, keepSeconds, e.asks_subtitles],
  );
  return rows.length > 0;
}

export async function deleteEntry(userId: string, id: string): Promise<boolean> {
  return transaction(async (db) => {
    const gone = (await db.query<{ source: string; external_id: string | null; seconds: number; units: number }>(
      "DELETE FROM entries WHERE id::text = $1 AND user_id = $2 RETURNING source, external_id, COALESCE(reported, seconds) AS seconds, COALESCE(units, 0) AS units", [id, userId],
    )).rows[0];
    // Its page may still be open, or its source may list it again, and the next report would bring the entry back.
    if (gone?.external_id && [...REPLAYED, ...RECOUNTED].includes(gone.source)) {
      await db.query(
        `INSERT INTO deleted_viewings (user_id, external_id, seconds, units, deleted_at) VALUES ($1, $2, $3, $4, CASE WHEN $5 THEN 'infinity' ELSE now() END)
         ON CONFLICT (user_id, external_id) DO UPDATE SET seconds = deleted_viewings.seconds + EXCLUDED.seconds, units = deleted_viewings.units + EXCLUDED.units`,
        [userId, gone.external_id, gone.seconds, gone.units, RECOUNTED.includes(gone.source)],
      );
    }
    return Boolean(gone);
  });
}

/**
 * Gives the entries of a connection that was removed to the one now reporting the
 * same past. Its id is part of theirs, so adding Anki or Audiobookshelf again
 * would otherwise log all of it a second time.
 */
export async function takeOver(db: Queryable, connection: { id: string; user_id: string; type: string }, entries: NewEntry[]): Promise<void> {
  if (!RECOUNTED.includes(connection.type)) return;
  const own = `${connection.type}:${connection.id}:`;
  const split = (externalId: string) => [externalId.slice(0, own.length), externalId.slice(own.length)] as const;
  const listed = new Map(entries.flatMap((e) => (e.external_id?.startsWith(own) ? [[split(e.external_id)[1], e]] : [])));
  if (listed.size === 0) return;
  const left = (await db.query<{ id: string; external_id: string; occurred_at: Date }>(
    "SELECT id, external_id, occurred_at FROM entries WHERE user_id = $1 AND source = $2 AND connection_id IS NULL AND external_id IS NOT NULL ORDER BY created_at DESC, id", [connection.user_id, connection.type],
  )).rows.filter((e) => listed.has(split(e.external_id)[1]));
  // Two people's Anki can share the name of a deck, but not the moment of a review.
  const same = [...new Set(left.filter((e) => listed.get(split(e.external_id)[1])!.occurred_at.getTime() === e.occurred_at.getTime()).map((e) => split(e.external_id)[0]))];
  const taken = new Map(left.filter((e) => same.includes(split(e.external_id)[0])).reverse().map((e) => [split(e.external_id)[1], e.id]));
  if (taken.size === 0) return;
  await db.query(
    `UPDATE entries e SET connection_id = $2, external_id = $3::text || t.key,
       -- Its deck may have been set to another language this time.
       language = CASE WHEN e.source IN ('anki', 'mochi') AND e.language_reason = t.reason THEN t.language ELSE e.language END
     FROM unnest($4::uuid[], $5::text[], $6::text[], $7::text[]) AS t(id, key, language, reason)
     WHERE e.id = t.id AND NOT EXISTS (SELECT 1 FROM entries WHERE user_id = $1 AND external_id = $3::text || t.key)`,
    [connection.user_id, connection.id, own, [...taken.values()], [...taken.keys()], ...(["language", "language_reason"] as const).map((k) => [...taken.keys()].map((key) => listed.get(key)![k] ?? null))],
  );
  await db.query(
    `UPDATE deleted_viewings d SET external_id = $2::text || substr(external_id, length($2) + 1)
     WHERE user_id = $1 AND left(external_id, length($2)) = ANY($3::text[])
       AND NOT EXISTS (SELECT 1 FROM deleted_viewings WHERE user_id = $1 AND external_id = $2::text || substr(d.external_id, length($2) + 1))`,
    [connection.user_id, own, same],
  );
}

/** Everything the language decision needs to know about one user. */
export async function languageContext(userId: string, connectionId: string | null) {
  const [languages, rules, subtitles] = await Promise.all([
    query<{ language: string }>("SELECT language FROM user_languages WHERE user_id = $1 ORDER BY position", [userId]),
    query<Rule>(
      `SELECT action, language, scope, value FROM language_rules
       WHERE user_id = $1 AND (connection_id IS NULL OR connection_id = $2)
       ORDER BY connection_id NULLS LAST`,
      [userId, connectionId],
    ),
    query<SubtitleRule>(
      `SELECT language, scope, value FROM subtitle_rules
       WHERE user_id = $1 AND (connection_id IS NULL OR connection_id = $2)
       ORDER BY connection_id NULLS LAST`,
      [userId, connectionId],
    ),
  ]);
  return { targets: languages.map((l) => l.language), rules, subtitles };
}

export type Observed = {
  category: Category;
  title: string;
  series: string | null;
  library: string | null;
  url: string | null;
  tracks: AudioTrack[];
  originalLanguage: string | null;
  subtitleLanguage: string | null;
  mediaRef: Record<string, string>;
  /** Says where a source's own guess at the language came from, shown in place of the general reason when it needs checking. */
  reviewReason?: string;
};

/** Which subtitles a page, a file, or a person says were on. Null means nobody knows. */
export const readSubtitlesOn = (value: unknown): string | null => (value === "none" ? "none" : normalizeLanguage(value ? String(value) : null));

/** Which subtitles were on by an answer that Review was told to remember. */
export const answeredSubtitles = (rules: SubtitleRule[], item: { series?: string | null; title: string; library?: string | null }): string | null =>
  pickRule(rules, item.series ?? item.title, item.library ?? null)?.language ?? null;

/** The same for entries somebody submitted, so that Review does not ask about those either. */
export async function fillSubtitles(userId: string, entries: NewEntry[]): Promise<NewEntry[]> {
  if (!entries.some((e) => e.asks_subtitles)) return entries;
  const { subtitles } = await languageContext(userId, null);
  return entries.map((e) => {
    const answer = e.asks_subtitles ? answeredSubtitles(subtitles, e) : null;
    return answer ? { ...e, subtitle_language: answer, asks_subtitles: false } : e;
  });
}

/** Turns something a source reported into an entry, deciding whether it counts. */
export function judge(
  item: Observed,
  context: { targets: string[]; rules: Rule[]; subtitles?: SubtitleRule[] },
): Pick<NewEntry, "status" | "language" | "tagged_language" | "language_reason" | "dub" | "category" | "title" | "series" | "library" | "url" | "subtitle_language" | "asks_subtitles" | "media_ref"> {
  const decision = decideLanguage({
    tracks: item.tracks,
    originalLanguage: item.originalLanguage,
    targets: context.targets,
    rule: pickRule(context.rules, item.series ?? item.title, item.library),
  });
  const watched = item.category === "watching";
  const subtitles = item.subtitleLanguage ?? (watched ? answeredSubtitles(context.subtitles ?? [], item) : null);
  return {
    status: decision.status,
    language: decision.language,
    tagged_language: decision.tagged,
    language_reason: decision.status === "review" && item.reviewReason ? item.reviewReason : decision.reason,
    dub: decision.dub ?? null,
    category: item.category,
    title: item.title,
    series: item.series,
    library: item.library,
    url: item.url,
    subtitle_language: subtitles,
    asks_subtitles: watched && subtitles === null,
    media_ref: item.mediaRef,
  };
}

/**
 * Has this video been logged around this time already?
 *
 * One YouTube video can arrive by several routes: the TV, a watched playlist, a
 * shared link, and a Google Takeout file. Whichever comes first wins.
 */
export async function videoAlreadyLogged(userId: string, videoId: string, around: Date): Promise<boolean> {
  const row = await one(
    `SELECT 1 FROM entries WHERE user_id = $1 AND media_ref->>'youtube' = $2
     AND occurred_at BETWEEN $3::timestamptz - interval '36 hours' AND $3::timestamptz + interval '36 hours' LIMIT 1`,
    [userId, videoId, around],
  );
  return row !== null;
}

/** What the log has of this video from the last time it was watched. */
export const lastLogged = (userId: string, videoId: string) =>
  one<Entry>("SELECT * FROM entries WHERE user_id = $1 AND media_ref->>'youtube' = $2 ORDER BY occurred_at DESC LIMIT 1", [userId, videoId]);

/**
 * The same question for anything a media server played. Removing a server and
 * adding it again would otherwise bring back, as history, what was already
 * tracked while it played.
 */
export async function mediaAlreadyLogged(db: Queryable, userId: string, entry: NewEntry): Promise<boolean> {
  const ref = Object.entries(entry.media_ref ?? {})[0];
  if (!ref) {
    // Deleted from its server, which only knows the title now. What was tracked while it played has the time it really took.
    return (await db.query(
      `SELECT 1 FROM entries WHERE user_id = $1 AND lower(title) = lower($2) AND lower(COALESCE(series, '')) = lower($3) AND COALESCE(external_id, '') NOT LIKE '%-history:%'
       AND occurred_at BETWEEN $4::timestamptz - interval '12 hours' AND $4::timestamptz + interval '12 hours' LIMIT 1`,
      [userId, entry.title, entry.series ?? "", entry.occurred_at],
    )).rows.length > 0;
  }
  const found = await db.query(
    `SELECT 1 FROM entries WHERE user_id = $1 AND media_ref->>$2 = $3 AND external_id IS DISTINCT FROM $5
     AND occurred_at BETWEEN $4::timestamptz - interval '12 hours' AND $4::timestamptz + interval '12 hours' LIMIT 1`,
    [userId, ref[0], ref[1], entry.occurred_at, entry.external_id ?? null],
  );
  return found.rows.length > 0;
}

/** Something logged now for somebody who says so, at the place it is from. It counts as logged by hand, so that no source takes it for its own. */
export const byHand = (of: NewEntry): NewEntry => ({ ...of, source: "manual", library: null, site: placeOf(of).site, occurred_at: new Date(), estimated: true, notes: null, external_id: null });

/** Slack for two clocks that do not agree. */
const CLOCKS_MS = 2 * 60_000;
/** Whether a server only says that this was played because Zuke told it so. */
export async function isOnlyMarked(db: Queryable, entry: NewEntry): Promise<boolean> {
  const id = entry.connection_id && Object.values(entry.media_ref ?? {})[0];
  if (!id) return false;
  const ended = new Date(entry.occurred_at.getTime() + entry.seconds * 1000 - CLOCKS_MS);
  return (await db.query(
    `SELECT 1 FROM told_watched t JOIN connections c ON c.id = t.connection_id JOIN connections mine ON mine.id = $1
     WHERE t.video = $2 AND t.told_at >= $3 AND c.type = mine.type AND c.config->>'url' = mine.config->>'url' AND t.account = COALESCE(mine.config->>'account', '') LIMIT 1`, [entry.connection_id, id, ended],
  )).rows.length > 0;
}

/**
 * Leaves out days on which Zuke was already listening along, since Spotify's
 * export covers those too. And what an earlier import brought in under another
 * day, before somebody changed when their days start or where they are.
 */
export async function withoutHeard(user: Pick<User, "id" | "timezone" | "day_start_hour">, entries: NewEntry[]): Promise<NewEntry[]> {
  const rows = await query<{ occurred_at: Date; title: string; series: string | null; library: string | null; language: string | null; ref: string | null; imported: boolean }>(
    "SELECT occurred_at, title, series, library, language, media_ref->>'spotify' AS ref, external_id LIKE 'spotify-history:%' AS imported FROM entries WHERE user_id = $1 AND source = 'spotify' AND external_id IS NOT NULL", [user.id],
  );
  const near = (a: Date, b: Date) => Math.abs(a.getTime() - b.getTime()) < 12 * 3600_000;
  const same = (e: { occurred_at: Date; title: string }) => `${e.occurred_at.getTime()} ${e.title}`;
  const imported = new Set(rows.filter((r) => r.imported).map(same)), tracked = rows.filter((r) => !r.imported);
  // Songs are heard one at a time but imported as one entry a day, so only the day and the language can be compared.
  const day = (e: Pick<NewEntry, "occurred_at" | "language">) => `${localDay(e.occurred_at, user.timezone, user.day_start_hour)} ${e.language}`;
  const songs = new Set(tracked.filter((r) => r.library === SPOTIFY_MUSIC).map(day));
  return entries.filter((e) => !imported.has(same(e)) && !(e.library === SPOTIFY_MUSIC ? songs.has(day(e)) : tracked.some((r) => near(r.occurred_at, e.occurred_at) && (e.media_ref?.spotify ? r.ref === e.media_ref.spotify : r.series === e.series))));
}

/** Leaves out of Netflix's own history what the browser extension saw there. Both know when it played, and only their titles differ. */
export async function withoutSeen(userId: string, entries: NewEntry[]): Promise<NewEntry[]> {
  const rows = await query<{ occurred_at: Date; seconds: number }>("SELECT occurred_at, seconds FROM entries WHERE user_id = $1 AND source = 'browser' AND library = 'Netflix'", [userId]);
  const span = (e: { occurred_at: Date; seconds: number }) => [e.occurred_at.getTime(), e.occurred_at.getTime() + e.seconds * 1000] as const;
  const seen = rows.map(span);
  // The end of one episode can touch the start of the next.
  return entries.filter((e) => { const [start, end] = span(e); return !seen.some(([from, to]) => Math.min(end, to) - Math.max(start, from) > 30_000); });
}

/**
 * An export from here lists what is here already, under other ids: entries that
 * never came from a spreadsheet, and ones that did but have no date in it or were
 * changed since. So they are compared by what they say.
 */
export async function withoutExported(userId: string, entries: NewEntry[]): Promise<NewEntry[]> {
  const rows = await query<{ occurred_at: Date; title: string; seconds: number; external_id: string | null }>("SELECT occurred_at, title, seconds, external_id FROM entries WHERE user_id = $1", [userId]);
  const same = (e: { occurred_at: Date; title: string }) => `${e.occurred_at.getTime()} ${e.title}`;
  // Two rows of a spreadsheet can share a day and a title and still be two sessions, so for those the time has to match as well.
  const exactly = (e: { occurred_at: Date; title: string; seconds: number }) => `${Math.round(e.seconds)} ${same(e)}`;
  const listed = new Set(entries.map((e) => e.external_id));
  const fromFile = (r: { external_id: string | null }) => r.external_id?.startsWith("csv:");
  const known = new Set(rows.filter((r) => !fromFile(r)).map(same));
  const changed = new Set(rows.filter((r) => fromFile(r) && !listed.has(r.external_id)).map(exactly));
  return entries.filter((e) => !known.has(same(e)) && !changed.has(exactly(e)));
}

export class InvalidInput extends Error {}

const isCategory = (v: unknown): v is Category => CATEGORIES.includes(v as Category);

function text(value: unknown, field: string, max: number, required = false): string | null {
  if (value === undefined || value === null || value === "") {
    if (required) throw new InvalidInput(`${field} is required.`);
    return null;
  }
  if (typeof value !== "string") throw new InvalidInput(`${field} must be text.`);
  const trimmed = value.trim();
  if (required && !trimmed) throw new InvalidInput(`${field} is required.`);
  if (trimmed.length > max) throw new InvalidInput(`${field} must be ${max} characters or fewer.`);
  return trimmed || null;
}

export function webUrl(value: unknown): string | null {
  const raw = text(value, "Link", LIMITS.url);
  if (!raw) return null;
  // Rendered as a link later, so a javascript: address must never be stored.
  if (!/^https?:\/\//i.test(raw) || !URL.canParse(raw)) throw new InvalidInput("Link must start with http:// or https://.");
  return raw;
}

/** Validates an entry a person or a script submitted. Used by the form, the API, and CSV import alike. `kept` is for one whose time stays as it is, which can be none at all. */
export function parseEntry(input: Record<string, unknown>, targets: string[], kept = false): NewEntry {
  if (!isCategory(input.category)) throw new InvalidInput(`Category must be one of: ${CATEGORIES.join(", ")}.`);
  const seconds = Number(input.seconds);
  if (!Number.isFinite(seconds) || seconds < 0 || seconds > LIMITS.maxSeconds) throw new InvalidInput("Time must be between 0 and 24 hours.");

  const language = input.language ? normalizeLanguage(String(input.language)) : (targets[0] ?? null);
  if (!language) throw new InvalidInput("Choose a language.");

  const occurred = input.occurred_at instanceof Date ? input.occurred_at : input.occurred_at ? new Date(String(input.occurred_at)) : new Date();
  if (Number.isNaN(occurred.getTime())) throw new InvalidInput("That date could not be read.");
  // A phone's clock can run a little ahead.
  if (occurred.getTime() > Date.now() + 10 * 60_000) throw new InvalidInput("That date is in the future.");
  if (occurred.getTime() < 0) throw new InvalidInput("That date is too long ago.");

  const subtitles = readSubtitlesOn(input.subtitle_language);
  const units = input.units === undefined || input.units === null || input.units === "" ? null : Number(input.units);
  if (units !== null && (!Number.isInteger(units) || units < 0 || units > 10_000_000)) throw new InvalidInput("Amount must be a whole number.");
  if (seconds === 0 && !units && !kept) throw new InvalidInput("Enter how long it took.");

  const media: Record<string, string> = {};
  if (input.media_ref && typeof input.media_ref === "object") {
    for (const [key, value] of Object.entries(input.media_ref).slice(0, 8)) {
      // The worker asks YouTube about whatever stands here, and lets everybody wait once YouTube turns it away.
      if (key === "youtube" && !VIDEO_ID.test(String(value))) continue;
      if (typeof value === "string" && value.length <= 200) media[key.slice(0, 40)] = value;
    }
  }

  const url = webUrl(input.url);
  const where = text(input.site, "Where", LIMITS.site);
  const site = placeNamed(where)?.name ?? where;
  return {
    status: "logged",
    language,
    category: input.category,
    title: text(input.title, "Title", LIMITS.title, true)!,
    series: text(input.series, "Series", LIMITS.series),
    source: text(input.source, "Source", 40) ?? "manual",
    // One that the link already gives is left to be worked out from it.
    site: site === siteAt(url) ? null : site,
    url,
    occurred_at: occurred,
    seconds,
    estimated: input.estimated === true,
    subtitle_language: subtitles,
    asks_subtitles: input.category === "watching" && subtitles === null,
    units,
    unit_name: units === null ? null : (text(input.unit_name, "Unit", 40) ?? "items"),
    notes: text(input.notes, "Notes", LIMITS.notes),
    media_ref: media,
    external_id: text(input.external_id, "External id", 300),
  };
}
