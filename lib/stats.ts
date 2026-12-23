import { one, query } from "./db";
import { CATEGORIES, type Category, type Range } from "./categories";
import type { User } from "./auth";
import { addUpPlaces, NAMED_BY_LIBRARY, partOf, placeLabel, placeOf, samePart, SPOTIFY_MUSIC, SPOTIFY_PODCASTS, type Part, type Origin, type PlaceTotals, type Totals, WAYS } from "./places";
import { InvalidInput } from "./entries";
import { addDays, localDay } from "./time";
import { bars } from "./bars";

/** Everything the dashboard shows, computed from the entries table on each request. */

export type DayTotals = { day: string } & Record<Category, number>;
/** `uncounted` holds what was left out of the time, when it should be shown anyway. */
export type ShownDay = DayTotals & { uncounted?: Partial<Record<Category, number>> };
export type Named = { name: string } & Totals;
/** What the cards under the graph show, for the whole range or for the days under one of its bars. */
export type Slice = { places: PlaceTotals[]; titles: Named[]; subtitles: Named[] };

export type Dashboard = {
  today: DayTotals;
  goalSeconds: number;
  days: ShownDay[];
  /** One total per day for the past year, oldest first. */
  year: { day: string; seconds: number }[];
  rangeSeconds: number;
  /** The first day with anything, when that is within the range. Days before it are not days without immersion. */
  since: string | null;
  /** The same number of days immediately before, or null when tracking began too recently to compare. */
  previousSeconds: number | null;
  allTimeSeconds: number;
  streak: number;
  longestStreak: number;
  places: PlaceTotals[];
  titles: Named[];
  /** Watching time only, by subtitle language: a code, "none", or "unknown". */
  subtitles: Named[];
  /** The same for each bar of the graph with anything in it, by the first day under the bar. */
  slices: Record<string, Slice>;
  reviewCount: number;
  nowPlaying: { title: string; series: string | null; place: string; seconds: number; playing: boolean }[];
};

/** Must agree with localDay() in lib/time.ts. $2 is the time zone and $3 the hour a day starts, by the clock on the wall. */
export const DAY = "((occurred_at AT TIME ZONE $2) - make_interval(hours => $3::int))::date";
/** For Zuke's own player: whose video it was. placeOf() takes it as `played`. */
export const PLAYED = "CASE source WHEN 'player' THEN (SELECT k FROM jsonb_object_keys(media_ref) k WHERE k IN ('youtube', 'plex', 'jellyfin', 'emby') LIMIT 1) END";
/** What placeOf() needs, cut down to what can be grouped. */
const PARTS = { source: "source", site: "site", library: `CASE WHEN source IN ('${NAMED_BY_LIBRARY.join("', '")}') THEN library END`, url: "substring(url FROM '^https?://[^/?#]+')", played: PLAYED };
const ORIGIN = Object.entries(PARTS).map(([name, value]) => `${value} AS ${name}`).join(", ");
/** The same as one value, to compare entries by. */
export const ORIGIN_KEY = `jsonb_build_array(${Object.values(PARTS).join(", ")})::text`;
/** Languages somebody no longer learns stay in their history but not in their totals. $4 holds the ones to count. */
const MINE = "user_id = $1 AND status = 'logged' AND language = ANY($4::text[])";
/** Stands among the origins in leftOut() for every video in another language with English subtitles. */
const ENGLISH_SUBTITLES = "english subtitles";
/** Whether an entry adds to somebody's time. `out` is the parameter with what leftOut() found. */
export const countsWithout = (out: string) =>
  `NOT (${ORIGIN_KEY} = ANY(${out}::text[]) OR ('${ENGLISH_SUBTITLES}' = ANY(${out}::text[]) AND category = 'watching' AND subtitle_language IS NOT DISTINCT FROM 'en' AND language IS DISTINCT FROM 'en'))`;
const COUNTS = countsWithout("$5");
const SUMS = `COALESCE(sum(seconds) FILTER (WHERE ${COUNTS}), 0)::int AS seconds, COALESCE(sum(seconds) FILTER (WHERE NOT ${COUNTS}), 0)::int AS uncounted, count(*)::int AS count`;

/** Changes which parts of the log add to somebody's time, and leaves the others as they were. */
export async function setCounting(userId: string, input: unknown): Promise<void> {
  for (const item of Array.isArray(input) ? input.slice(0, 200) : []) {
    const { place, way, counts } = (item ?? {}) as Record<string, unknown>;
    if (typeof place !== "string" || !place || place.length > 200 || typeof way !== "string" || (way !== "" && !Object.hasOwn(WAYS, way))) throw new InvalidInput("Choose from the list.");
    if (counts) await query("DELETE FROM uncounted WHERE user_id = $1 AND place = $2 AND way = $3", [userId, place, way]);
    else await query("INSERT INTO uncounted (user_id, place, way) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING", [userId, place, way]);
  }
}

const emptyDay = (day: string): DayTotals => ({ day, watching: 0, listening: 0, reading: 0, study: 0, speaking: 0 });
const dayTotal = (d: DayTotals) => CATEGORIES.reduce((sum, c) => sum + d[c], 0);

/**
 * Streaks count days with any immersion at all, not days that met the goal.
 * Today only extends a streak and never breaks it, since the day is not over.
 */
export function streaks(activeDays: string[], today: string): { current: number; longest: number } {
  const active = new Set(activeDays);
  let longest = 0;
  for (const day of active) {
    if (active.has(addDays(day, -1))) continue;
    let length = 1;
    while (active.has(addDays(day, length))) length++;
    longest = Math.max(longest, length);
  }
  let current = 0;
  let day = active.has(today) ? today : addDays(today, -1);
  while (active.has(day)) {
    current++;
    day = addDays(day, -1);
  }
  return { current, longest };
}

export type KeyedOrigin = Origin & Totals & { key: string };

/** Every way something reached somebody's log, with its key to compare entries by. */
export const originsOf = (userId: string) =>
  query<KeyedOrigin>(`SELECT ${ORIGIN}, ${ORIGIN_KEY} AS key, sum(seconds)::float8 AS seconds, 0 AS uncounted, count(*)::int AS count FROM entries WHERE user_id = $1 AND status = 'logged' GROUP BY 1, 2, 3, 4, 5`, [userId]);

/**
 * What somebody leaves out of their time, as origins to compare entries with in countsWithout().
 * Which place an entry belongs to is only known in lib/places.ts, so the choices
 * are turned into what the database can recognize.
 */
export async function leftOut(userId: string, origins?: KeyedOrigin[]): Promise<string[]> {
  const [parts, settings] = await Promise.all([
    query<Part>("SELECT place, way FROM uncounted WHERE user_id = $1", [userId]),
    one<{ english: boolean }>("SELECT count_english_subtitles AS english FROM users WHERE id = $1", [userId]),
  ]);
  const out = settings?.english === false ? [ENGLISH_SUBTITLES] : [];
  if (parts.length === 0) return out;
  return [...out, ...(origins ?? (await originsOf(userId))).filter((o) => parts.some((p) => samePart(p, partOf(o)))).map((o) => o.key)];
}

export type Choice = Part & { counts: boolean };

/** Everything that adds to somebody's time, most used first, followed by what is connected and has yet to. */
export async function choices(userId: string): Promise<Choice[]> {
  const [origins, connected, out] = await Promise.all([
    originsOf(userId),
    query<{ type: string }>("SELECT DISTINCT type FROM connections WHERE user_id = $1 ORDER BY type", [userId]),
    query<Part>("SELECT place, way FROM uncounted WHERE user_id = $1 ORDER BY place, way", [userId]),
  ]);
  const used = addUpPlaces(origins, Infinity).flatMap((p): Part[] => (p.ways.length ? p.ways.map((w) => ({ place: p.name, way: w.way })) : [{ place: p.name, way: "" }]));
  const coming = connected.flatMap(({ type }) => (type === "spotify" ? [SPOTIFY_MUSIC, SPOTIFY_PODCASTS] : [null]).map((library) => partOf({ source: type, library })));
  const all = [...used, ...coming, ...out];
  return all.filter((part, i) => all.findIndex((p) => samePart(p, part)) === i).map((part) => ({ ...part, counts: !out.some((o) => samePart(o, part)) }));
}

/** The places somebody uses most, to offer first when they log by hand. */
export async function placesUsed(userId: string, origins?: KeyedOrigin[]): Promise<string[]> {
  return addUpPlaces(origins ?? (await originsOf(userId)), Infinity).filter((p) => p.ways.length).slice(0, 8).map((p) => p.name);
}

export type SeriesUsed = { name: string; kind: Category; place: string | null };

/** Every series or channel in somebody's history, newest first, with where they watched it last. Offered when they type one by hand. */
export async function seriesUsed(userId: string): Promise<SeriesUsed[]> {
  const rows = await query<Origin & { name: string; kind: Category }>(
    `SELECT name, kind, source, site, library, url, played FROM (
       SELECT DISTINCT ON (lower(btrim(series))) btrim(series) AS name, category AS kind, occurred_at, ${ORIGIN} FROM entries
       WHERE user_id = $1 AND status = 'logged' AND btrim(series) <> ''
       ORDER BY lower(btrim(series)), occurred_at DESC
     ) latest ORDER BY occurred_at DESC LIMIT 400`,
    [userId],
  );
  return rows.map(({ name, kind, ...origin }) => ({ name, kind, place: placeOf(origin).site }));
}

export async function dashboard(user: User, language: string | null, range: Range): Promise<Dashboard> {
  const counted = language ? [language] : user.languages.map((l) => l.language);
  const [out, settings] = await Promise.all([leftOut(user.id), one<{ show_uncounted: boolean }>("SELECT show_uncounted FROM users WHERE id = $1", [user.id])]);
  const params = [user.id, user.timezone, user.day_start_hour, counted, out];
  const shown = settings?.show_uncounted ? "" : `AND ${COUNTS}`;
  const today = localDay(new Date(), user.timezone, user.day_start_hour);
  const yearStart = addDays(today, -364);
  const rangeStart = addDays(today, 1 - range);

  // By day as well, so hovering a bar of the graph can show its own days without asking again.
  const named = (column: string, extra: string) =>
    query<Named & { day: string }>(
      `SELECT ${DAY}::text AS day, ${column} AS name, ${SUMS} FROM entries
       WHERE ${MINE} AND ${DAY} >= $6::date ${extra} GROUP BY 1, 2 HAVING sum(seconds) > 0`,
      [...params, rangeStart],
    );

  const [daily, previous, allTime, activeDays, places, titles, subtitles, review, live] = await Promise.all([
    query<{ day: string; category: Category } & Totals>(
      `SELECT ${DAY}::text AS day, category, ${SUMS} FROM entries WHERE ${MINE} AND ${DAY} >= $6::date ${shown} GROUP BY 1, 2`,
      [...params, yearStart],
    ),
    one<{ seconds: number; first: string | null }>(
      `SELECT COALESCE(sum(seconds) FILTER (WHERE ${DAY} >= $6::date AND ${DAY} < $7::date), 0)::int AS seconds, min(${DAY})::text AS first
       FROM entries WHERE ${MINE} AND ${COUNTS}`,
      [...params, addDays(rangeStart, -range), rangeStart],
    ),
    one<{ seconds: number }>(
      `SELECT COALESCE(sum(seconds), 0)::float8 AS seconds FROM entries WHERE user_id = $1 AND status = 'logged' AND language = ANY($2::text[]) AND ${countsWithout("$3")}`,
      [user.id, counted, out],
    ),
    query<{ day: string }>(`SELECT DISTINCT ${DAY}::text AS day FROM entries WHERE ${MINE} AND ${COUNTS} AND seconds > 0`, params),
    query<Origin & Totals & { day: string }>(
      `SELECT ${ORIGIN}, ${DAY}::text AS day, ${SUMS} FROM entries
       WHERE ${MINE} AND ${DAY} >= $6::date ${shown} GROUP BY 1, 2, 3, 4, 5, 6 HAVING sum(seconds) > 0`,
      [...params, rangeStart],
    ),
    named("COALESCE(series, title)", shown),
    named("COALESCE(subtitle_language, 'unknown')", `AND category = 'watching' AND ${COUNTS}`),
    one<{ n: number }>("SELECT count(*)::int AS n FROM entries WHERE user_id = $1 AND status = 'review'", [user.id]),
    query<{ item: { title: string; series: string | null; library: string | null }; source: string; seconds: number; playing: boolean }>(
      `SELECT l.item, c.type AS source, l.seconds, l.playing FROM live_sessions l JOIN connections c ON c.id = l.connection_id
       WHERE c.user_id = $1 AND l.last_seen_at > now() - interval '45 seconds' ORDER BY l.started_at DESC`,
      [user.id],
    ),
  ]);

  const byDay = new Map<string, ShownDay>();
  for (const row of daily) {
    const day: ShownDay = byDay.get(row.day) ?? emptyDay(row.day);
    day[row.category] = row.seconds;
    if (row.uncounted) day.uncounted = { ...day.uncounted, [row.category]: row.uncounted };
    byDay.set(row.day, day);
  }
  const lastDays = (count: number) => Array.from({ length: count }, (_, i) => addDays(today, i + 1 - count)).map((d) => byDay.get(d) ?? emptyDay(d));
  const days = lastDays(range);
  const { current, longest } = streaks(activeDays.map((d) => d.day), today);
  const sliceOf = (keep: (day: string) => boolean): Slice => ({
    places: addUpPlaces(places.filter((r) => keep(r.day))),
    titles: mostNamed(titles.filter((r) => keep(r.day))),
    subtitles: mostNamed(subtitles.filter((r) => keep(r.day))),
  });
  const barOf = new Map(bars(days.map((d) => d.day)).flatMap((under) => under.map((day) => [day, under[0]!] as const)));
  const used = new Set([...places, ...titles, ...subtitles].map((r) => barOf.get(r.day)).filter((key) => key !== undefined));
  const goals = user.languages.filter((l) => language === null || l.language === language);

  return {
    today: byDay.get(today) ?? emptyDay(today),
    goalSeconds: goals.reduce((sum, l) => sum + l.goal_minutes * 60, 0),
    days,
    year: lastDays(365).map((d) => ({ day: d.day, seconds: dayTotal(d) })),
    rangeSeconds: days.reduce((sum, d) => sum + dayTotal(d), 0),
    since: previous?.first && previous.first > rangeStart ? previous.first : null,
    previousSeconds: previous?.first && previous.first <= addDays(rangeStart, -range) ? previous.seconds : null,
    allTimeSeconds: allTime?.seconds ?? 0,
    streak: current,
    longestStreak: longest,
    ...sliceOf(() => true),
    slices: Object.fromEntries([...used].map((key) => [key, sliceOf((day) => barOf.get(day) === key)])),
    reviewCount: review?.n ?? 0,
    nowPlaying: live.map((l) => ({ title: l.item.title, series: l.item.series, place: placeLabel({ source: l.source, library: l.item.library }), seconds: Math.round(l.seconds), playing: l.playing })),
  };
}

/** Adds up rows of the same name, longest first, as many as a card has room for. */
function mostNamed(rows: Named[]): Named[] {
  const byName = new Map<string, Named>();
  for (const { name, seconds, uncounted, count } of rows) {
    const sum = byName.get(name) ?? { name, seconds: 0, uncounted: 0, count: 0 };
    byName.set(name, { name, seconds: sum.seconds + seconds, uncounted: sum.uncounted + uncounted, count: sum.count + count });
  }
  return [...byName.values()].sort((a, b) => b.seconds + b.uncounted - a.seconds - a.uncounted).slice(0, 8);
}
