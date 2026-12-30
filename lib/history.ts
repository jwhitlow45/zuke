import type { User } from "./auth";
import type { Category } from "./categories";
import { one, query, transaction } from "./db";
import { insertEntry, type Entry } from "./entries";
import { minutesBetween } from "./format";
import type { HistoryFilter } from "./historyFilter";
import { opening, type OpenFrom, type Opening } from "./opening";
import { addUpPlaces, partOf, placeOf, type Origin, type Way } from "./places";
import { countsWithout, DAY, leftOut, ORIGIN_KEY, originsOf, PLAYED, placesUsed } from "./stats";
import { timeOfDay } from "./time";

/** History's part of the database: a page of entries narrowed by a filter, and what there is to narrow by. */

export const PAGE = 60;

export type HistoryRow = Origin & {
  site: string | null;
  url: string | null;
  id: string;
  day: string;
  /** What counts of the day, among what the filter lets through. */
  day_seconds: number;
  counts: boolean;
  language: string | null;
  category: Category;
  title: string;
  series: string | null;
  occurred_at: Date;
  /** When it started, as a time of day in the person's zone. */
  at: string;
  seconds: number;
  estimated: boolean;
  subtitle_language: string | null;
  tagged_language: string | null;
  language_reason: string | null;
  units: number | null;
  unit_name: string | null;
  notes: string | null;
  /**
   * Rounded with the rows before it, so the rows of a day add up to the day's
   * minutes and the days add up to the total. Counted and uncounted time each
   * add up on their own.
   */
  minutes: number;
  day_minutes: number;
  open: Opening;
};

/** Everything the filter lets through, not only this page. */
export type HistoryTotals = { count: number; seconds: number; uncounted: number };

export type HistoryOptions = {
  places: { name: string; ways: Way[] }[];
  /** Subtitles of what was watched: language codes, "none", and "unknown". */
  subtitles: string[];
  languages: string[];
  /** Whether anything is left out of the time, which is when "not counted" means something. */
  leavesOut: boolean;
};

export async function readHistory(user: User, filter: HistoryFilter, page: number): Promise<{ rows: HistoryRow[]; hasMore: boolean; totals: HistoryTotals; options: HistoryOptions; placesUsed: string[] }> {
  const origins = await originsOf(user.id);
  const out = await leftOut(user.id, origins);
  const learning = user.languages.map((l) => l.language);
  const params: unknown[] = [user.id, user.timezone, user.day_start_hour, out, learning];
  const add = (value: unknown) => `$${params.push(value)}`;
  // A language somebody no longer learns stays here, but adds to nothing on the dashboard either.
  const counts = `(${countsWithout("$4")} AND COALESCE(language = ANY($5::text[]), false))`;
  const where = ["user_id = $1", "status = 'logged'"];
  if (filter.q) where.push(`strpos(lower(title || ' ' || COALESCE(series, '')), lower(${add(filter.q)})) > 0`);
  if (filter.from) where.push(`${DAY} >= ${add(filter.from)}::date`);
  if (filter.to) where.push(`${DAY} <= ${add(filter.to)}::date`);
  if (filter.kind) where.push(`category = ${add(filter.kind)}`);
  if (filter.place) {
    // Which place an entry belongs to is only known in lib/places.ts, so the place is turned into what the database can recognize.
    const keys = origins.filter((o) => { const part = partOf(o); return part.place === filter.place && (!filter.way || part.way === filter.way); }).map((o) => o.key);
    where.push(`${ORIGIN_KEY} = ANY(${add(keys)}::text[])`);
  }
  // Only watching says anything about subtitles. Everything else would be "unknown".
  if (filter.subs) where.push("category = 'watching'", filter.subs === "unknown" ? "subtitle_language IS NULL" : `subtitle_language = ${add(filter.subs)}`);
  if (filter.language) where.push(`language = ${add(filter.language)}`);
  if (filter.counted) where.push(filter.counted === "yes" ? counts : `NOT (${counts})`);
  if (filter.title) where.push(`COALESCE(series, title) = ${add(filter.title)}`);
  const limit = add(PAGE + 1);
  const offset = add((page - 1) * PAGE);

  const [rows, subtitles, languages] = await Promise.all([
    query<Omit<HistoryRow, "open" | "minutes" | "day_minutes" | "at"> & Pick<OpenFrom, "media_ref" | "connection"> & { before: number; day_before: number | null; total_count: number; total_seconds: number; total_uncounted: number }>(
      // Everything that matches is added up on every page, so only what the sums need is carried
      // along, and the rest is read for the entries of this page alone. Years of entries fit that way.
      `WITH matching AS MATERIALIZED (
         SELECT id, occurred_at, seconds, ${DAY} AS day, ${counts} AS counts FROM entries WHERE ${where.join(" AND ")}
       ), running AS (
         SELECT *, sum(seconds) OVER (PARTITION BY counts ORDER BY occurred_at DESC, id ROWS UNBOUNDED PRECEDING) - seconds AS before FROM matching
       ), page AS (
         SELECT * FROM running ORDER BY occurred_at DESC, id LIMIT ${limit} OFFSET ${offset}
       ), days AS (
         SELECT day, COALESCE(sum(seconds) FILTER (WHERE counts), 0)::int AS day_seconds, (min(before) FILTER (WHERE counts))::float8 AS day_before
         FROM running WHERE day IN (SELECT day FROM page) GROUP BY day
       ), totals AS (
         SELECT count(*)::int AS total_count, COALESCE(sum(seconds) FILTER (WHERE counts), 0)::float8 AS total_seconds, COALESCE(sum(seconds) FILTER (WHERE NOT counts), 0)::float8 AS total_uncounted FROM matching
       )
       SELECT id, day::text, day_seconds, counts, language, category, title, series, source, library, site, ${PLAYED} AS played, url, page.occurred_at, page.seconds,
         estimated, subtitle_language, tagged_language, language_reason, units, unit_name, notes, media_ref,
         (SELECT jsonb_build_object('id', c.id, 'type', c.type, 'url', c.config->>'url', 'machine', c.state->>'machine') FROM connections c WHERE c.id = entries.connection_id) AS connection,
         before::float8, day_before, total_count, total_seconds, total_uncounted
       FROM page JOIN entries USING (id) JOIN days USING (day) CROSS JOIN totals ORDER BY page.occurred_at DESC, id`,
      params,
    ),
    query<{ name: string }>("SELECT DISTINCT COALESCE(subtitle_language, 'unknown') AS name FROM entries WHERE user_id = $1 AND status = 'logged' AND category = 'watching'", [user.id]),
    query<{ language: string }>("SELECT DISTINCT language FROM entries WHERE user_id = $1 AND status = 'logged' AND language IS NOT NULL ORDER BY language", [user.id]),
  ]);
  const first = rows[0];
  return {
    rows: rows.slice(0, PAGE).map(({ media_ref, connection, before, day_before, ...row }) => ({
      ...row, at: timeOfDay(row.occurred_at, user.timezone), minutes: minutesBetween(before, row.seconds), day_minutes: minutesBetween(day_before ?? 0, row.day_seconds), open: opening({ ...row, media_ref, connection }),
    })),
    hasMore: rows.length > PAGE,
    totals: { count: first?.total_count ?? 0, seconds: first?.total_seconds ?? 0, uncounted: first?.total_uncounted ?? 0 },
    options: {
      places: addUpPlaces(origins, Infinity).map((p) => ({ name: p.name, ways: p.ways.map((w) => w.way) })),
      subtitles: subtitles.map((s) => s.name),
      languages: languages.map((l) => l.language),
      leavesOut: out.length > 0 || languages.some((l) => !learning.includes(l.language)),
    },
    placesUsed: await placesUsed(user.id, origins),
  };
}

/**
 * Logs something from the past once more, as of now: a video watched again on a
 * phone, which nothing tells Zuke about. It counts as logged by hand at the same
 * place, so that no source takes it for its own.
 */
export async function logAgain(userId: string, id: string): Promise<boolean> {
  const was = await one<Entry & { played: string | null }>(`SELECT *, ${PLAYED} AS played FROM entries WHERE id::text = $1 AND user_id = $2 AND status = 'logged'`, [id, userId]);
  if (!was) return false;
  const again = { ...was, source: "manual", library: null, site: placeOf(was).site, occurred_at: new Date(), estimated: true, asks_subtitles: false, notes: null, external_id: null };
  return (await transaction((db) => insertEntry(db, userId, again))) !== null;
}
