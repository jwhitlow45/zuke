import { one, query } from "./db";
import { CATEGORIES, type Category, type Range } from "./categories";
import type { User } from "./auth";
import { SPLIT_SOURCES } from "./sources/catalog";
import { addDays, localDay } from "./time";

/** Everything the dashboard shows, computed from the entries table on each request. */

export type DayTotals = { day: string } & Record<Category, number>;
export type Named = { name: string; seconds: number; count: number };
export type Source = Named & { library: string | null };

export type Dashboard = {
  today: DayTotals;
  goalSeconds: number;
  days: DayTotals[];
  /** One total per day for the past year, oldest first. */
  year: { day: string; seconds: number }[];
  rangeSeconds: number;
  /** The same number of days immediately before, or null when tracking began too recently to compare. */
  previousSeconds: number | null;
  allTimeSeconds: number;
  streak: number;
  longestStreak: number;
  /** `library` only for sources that are split up by it. */
  sources: Source[];
  titles: Named[];
  /** Watching time only, by subtitle language: a code, "none", or "unknown". */
  subtitles: Named[];
  reviewCount: number;
  nowPlaying: { title: string; series: string | null; source: string; seconds: number; playing: boolean }[];
};

/** Must agree with localDay() in lib/time.ts. $2 is the time zone and $3 the hour a day starts, by the clock on the wall. */
export const DAY = "((occurred_at AT TIME ZONE $2) - make_interval(hours => $3::int))::date";
/** Languages somebody no longer learns stay in their history but not in their totals. $4 holds the ones to count. */
const MINE = "user_id = $1 AND status = 'logged' AND language = ANY($4::text[])";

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

/** Any number of sites can be added to the extension, so the smallest are added up into one row. */
export function foldSites(sources: Source[], most = 6): Source[] {
  const sites = sources.filter((s) => s.name === "browser" && s.library);
  if (sites.length <= most) return sources;
  const rest = sites.slice(most - 1);
  const sum = (of: "seconds" | "count") => rest.reduce((total, s) => total + s[of], 0);
  const others = { name: "browser", library: `${rest.length} other sites`, seconds: sum("seconds"), count: sum("count") };
  return [...sources.filter((s) => !rest.includes(s)), others].sort((x, y) => y.seconds - x.seconds);
}

export async function dashboard(user: User, language: string | null, range: Range): Promise<Dashboard> {
  const counted = language ? [language] : user.languages.map((l) => l.language);
  const params = [user.id, user.timezone, user.day_start_hour, counted];
  const today = localDay(new Date(), user.timezone, user.day_start_hour);
  const yearStart = addDays(today, -364);
  const rangeStart = addDays(today, 1 - range);

  const named = (column: string, extra = "") =>
    query<Named>(
      `SELECT ${column} AS name, sum(seconds)::int AS seconds, count(*)::int AS count FROM entries
       WHERE ${MINE} AND ${DAY} >= $5::date ${extra} GROUP BY 1 HAVING sum(seconds) > 0 ORDER BY 2 DESC LIMIT 8`,
      [...params, rangeStart],
    );

  const [daily, previous, allTime, activeDays, sources, titles, subtitles, review, live] = await Promise.all([
    query<{ day: string; category: Category; seconds: number }>(
      `SELECT ${DAY}::text AS day, category, sum(seconds)::int AS seconds FROM entries WHERE ${MINE} AND ${DAY} >= $5::date GROUP BY 1, 2`,
      [...params, yearStart],
    ),
    one<{ seconds: number; first: string | null }>(
      `SELECT COALESCE(sum(seconds) FILTER (WHERE ${DAY} >= $5::date AND ${DAY} < $6::date), 0)::int AS seconds, min(${DAY})::text AS first
       FROM entries WHERE ${MINE}`,
      [...params, addDays(rangeStart, -range), rangeStart],
    ),
    one<{ seconds: number }>(
      "SELECT COALESCE(sum(seconds), 0)::float8 AS seconds FROM entries WHERE user_id = $1 AND status = 'logged' AND language = ANY($2::text[])",
      [user.id, counted],
    ),
    query<{ day: string }>(`SELECT DISTINCT ${DAY}::text AS day FROM entries WHERE ${MINE} AND seconds > 0`, params),
    query<Source>(
      `SELECT source AS name, CASE WHEN source = ANY($6::text[]) THEN library END AS library, sum(seconds)::int AS seconds, count(*)::int AS count FROM entries
       WHERE ${MINE} AND ${DAY} >= $5::date GROUP BY 1, 2 HAVING sum(seconds) > 0 ORDER BY 3 DESC`,
      [...params, rangeStart, SPLIT_SOURCES],
    ),
    named("COALESCE(series, title)"),
    named("COALESCE(subtitle_language, 'unknown')", "AND category = 'watching'"),
    one<{ n: number }>("SELECT count(*)::int AS n FROM entries WHERE user_id = $1 AND status = 'review'", [user.id]),
    query<{ item: { title: string; series: string | null }; source: string; seconds: number; playing: boolean }>(
      `SELECT l.item, c.type AS source, l.seconds, l.playing FROM live_sessions l JOIN connections c ON c.id = l.connection_id
       WHERE c.user_id = $1 AND l.last_seen_at > now() - interval '45 seconds' ORDER BY l.started_at DESC`,
      [user.id],
    ),
  ]);

  const byDay = new Map<string, DayTotals>();
  for (const row of daily) {
    const day = byDay.get(row.day) ?? emptyDay(row.day);
    day[row.category] = row.seconds;
    byDay.set(row.day, day);
  }
  const lastDays = (count: number) => Array.from({ length: count }, (_, i) => addDays(today, i + 1 - count)).map((d) => byDay.get(d) ?? emptyDay(d));
  const days = lastDays(range);
  const { current, longest } = streaks(activeDays.map((d) => d.day), today);
  const goals = user.languages.filter((l) => language === null || l.language === language);

  return {
    today: byDay.get(today) ?? emptyDay(today),
    goalSeconds: goals.reduce((sum, l) => sum + l.goal_minutes * 60, 0),
    days,
    year: lastDays(365).map((d) => ({ day: d.day, seconds: dayTotal(d) })),
    rangeSeconds: days.reduce((sum, d) => sum + dayTotal(d), 0),
    previousSeconds: previous?.first && previous.first <= addDays(rangeStart, -range) ? previous.seconds : null,
    allTimeSeconds: allTime?.seconds ?? 0,
    streak: current,
    longestStreak: longest,
    sources: foldSites(sources),
    titles,
    subtitles,
    reviewCount: review?.n ?? 0,
    nowPlaying: live.map((l) => ({ title: l.item.title, series: l.item.series, source: l.source, seconds: Math.round(l.seconds), playing: l.playing })),
  };
}
