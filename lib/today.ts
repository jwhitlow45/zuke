import type { User } from "./auth";
import { bars } from "./bars";
import type { Category, Range } from "./categories";
import { one, query } from "./db";
import { InvalidInput } from "./entries";
import { duration } from "./format";
import { goalDay, goalName, outlook, PACE_DAYS, paceOf, type Goal, type Past } from "./goalMath";
import { goalsFor } from "./goals";
import { milestones, newsOf, type Ahead, type News } from "./milestones";
import { addUpPlaces, placeLabel, type PlaceTotals, type Totals } from "./places";
import { CLOCKED, ENOUGH } from "./recap";
import { reviewCount } from "./review";
import { readToday, USUAL_TODAY, type Section, type TodayId } from "./sections";
import { activeDays, askFor, COUNTED, DAY, dayTotal, emptyDay, MINE, mostNamed, namedPerDay, placesPerDay, secondsIn, streaks, SUMS, timePerDay, TITLE, WITHIN, wordsPerDay, type Asked, type DayTotals, type Named } from "./stats";
import { studyRefs, type StudyRef } from "./study";
import { addDays, localDay } from "./time";

/** What is on Today. Only what somebody has on theirs is looked up. */

/** `uncounted` holds what was left out of the time, when it should be shown anyway. */
export type ShownDay = DayTotals & { uncounted?: Partial<Record<Category, number>> };
/** What the cards under the graph show, for the whole range or for the days under one of its bars. */
export type Slice = { places: PlaceTotals[]; titles: Named[]; subtitles: Named[] };
/** `on` is the day it is likely to be reached, going by the last weeks. */
export type Coming = Ahead & { on: string | null };

export type Dashboard = {
  /** What is on it, from top to bottom. */
  order: TodayId[];
  /** Everything that could be on it. */
  sections: Section<TodayId>[];
  today: DayTotals;
  goalSeconds: number;
  days: ShownDay[];
  /** What the goal of each of those days was, in seconds. */
  goals: number[];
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
  news: News | null;
  nowPlaying: { title: string; series: string | null; place: string; seconds: number; playing: boolean }[];
  /** The goals by a date, in the languages shown, and what they are worked out from. */
  byDate: Goal[];
  pasts: Record<string, Past>;
  coming: Coming[];
  /** Seconds in each hour of the day, from the one a day starts with. Null while there is too little to tell. */
  hours: { from: number; seconds: number[] } | null;
  cards: StudyRef[];
};

/** So far back to tell what somebody usually does. */
const HOURS_FROM_DAYS = 90;

/** Where in the day the time of the last months was. What played over the turn of an hour is in both. */
async function hoursOf(asked: Asked, today: string, starts: number): Promise<Dashboard["hours"]> {
  const rows = await query<{ hour: number; seconds: number; entries: number }>(
    `WITH e AS (SELECT occurred_at AT TIME ZONE $2 AS at, seconds * interval '1 second' AS lasted FROM entries WHERE ${COUNTED} AND ${WITHIN} AND source = ANY($8::text[]) AND seconds BETWEEN 1 AND 86400)
     SELECT extract(hour FROM slot)::int AS hour, sum(extract(epoch FROM least(slot + interval '1 hour', at + lasted) - greatest(slot, at)))::int AS seconds, (SELECT count(*) FROM e)::int AS entries
     FROM e, generate_series(date_trunc('hour', at), at + lasted, interval '1 hour') AS slot
     GROUP BY 1`,
    [...asked, addDays(today, 1 - HOURS_FROM_DAYS), today, CLOCKED],
  );
  if ((rows[0]?.entries ?? 0) < ENOUGH) return null;
  const of = new Map(rows.map((r) => [r.hour, r.seconds]));
  return { from: starts, seconds: Array.from({ length: 24 }, (_, i) => of.get((starts + i) % 24) ?? 0) };
}

/** The next number of each kind with the day it is likely to come, the one closest to done first. */
function comingOf(ahead: Ahead[], pasts: Record<string, Past>, words: { day: string; count: number }[], activeToday: boolean, today: string): Coming[] {
  const from = addDays(today, -PACE_DAYS), began = words[0]?.day, FAR = 730;
  const wordsADay = began && began < today ? words.reduce((sum, w) => (w.day >= from && w.day < today ? sum + w.count : sum), 0) / Math.min(PACE_DAYS, Math.round((Date.parse(today) - Date.parse(began)) / 86_400_000)) : 0;
  const after = (days: number) => (days <= FAR ? addDays(today, Math.ceil(days)) : null);
  return ahead.map((a) => {
    const past = a.language ? pasts[a.language] : undefined;
    // A day in a row takes a day, and today counts as soon as there is anything in it.
    const days = a.kind === "days" ? a.left - (activeToday ? 0 : 1) : a.left / (a.kind === "hours" ? (past ? paceOf(past, today) / 3600 : 0) : wordsADay);
    return { ...a, on: after(days) };
  }).sort((a, b) => b.share - a.share);
}

export async function dashboard(user: User, language: string | null, asked: Range): Promise<Dashboard> {
  const [params, settings, cards] = await Promise.all([askFor(user, language), one<{ show_uncounted: boolean; today_sections: unknown }>("SELECT show_uncounted, today_sections FROM users WHERE id = $1", [user.id]), studyRefs(user.id)]);
  const order = Array.isArray(settings?.today_sections) ? readToday(settings.today_sections) : [...USUAL_TODAY];
  const shows = (id: TodayId) => order.includes(id);
  // Its range is chosen on the graph. Without one, it is the one from Settings.
  const range = shows("time") ? asked : user.today_range;
  const shown = settings?.show_uncounted ? MINE : COUNTED;
  const today = localDay(new Date(), user.timezone, user.day_start_hour);
  const yearStart = addDays(today, -364);
  const rangeStart = addDays(today, 1 - range);

  const [daily, time, words, places, titles, subtitles, review, live, hours] = await Promise.all([
    query<{ day: string; category: Category } & Totals>(
      `SELECT ${DAY}::text AS day, category, ${SUMS} FROM entries WHERE ${shown} AND ${WITHIN} GROUP BY 1, 2`,
      [...params, yearStart, today],
    ),
    timePerDay(params),
    wordsPerDay(params),
    shows("places") ? placesPerDay(params, rangeStart, today, shown) : [],
    shows("titles") ? namedPerDay(params, rangeStart, today, TITLE, shown) : [],
    shows("subtitles") ? namedPerDay(params, rangeStart, today, "COALESCE(subtitle_language, 'unknown')", `${COUNTED} AND category = 'watching'`) : [],
    reviewCount(user.id),
    query<{ item: { title: string; series: string | null; library: string | null }; source: string; seconds: number; playing: boolean }>(
      `SELECT l.item, c.type AS source, l.seconds, l.playing FROM live_sessions l JOIN connections c ON c.id = l.connection_id
       WHERE c.user_id = $1 AND l.last_seen_at > now() - interval '45 seconds' ORDER BY l.started_at DESC`,
      [user.id],
    ),
    shows("hours") ? hoursOf(params, today, user.day_start_hour) : null,
  ]);
  const goals = await goalsFor(user, language, time);

  const byDay = new Map<string, ShownDay>();
  for (const row of daily) {
    const day: ShownDay = byDay.get(row.day) ?? emptyDay(row.day);
    day[row.category] = row.seconds;
    if (row.uncounted) day.uncounted = { ...day.uncounted, [row.category]: row.uncounted };
    byDay.set(row.day, day);
  }
  const lastDays = (count: number) => Array.from({ length: count }, (_, i) => addDays(today, i + 1 - count)).map((d) => byDay.get(d) ?? emptyDay(d));
  const days = lastDays(range);
  const active = activeDays(time);
  const { current, longest } = streaks(active, today);
  const first = time[0]?.day;
  const sliceOf = (keep: (day: string) => boolean): Slice => ({
    places: addUpPlaces(places.filter((r) => keep(r.day))),
    titles: mostNamed(titles.filter((r) => keep(r.day))),
    subtitles: mostNamed(subtitles.filter((r) => keep(r.day))),
  });
  const barOf = new Map(bars(days.map((d) => d.day)).flatMap((under) => under.map((day) => [day, under[0]!] as const)));
  const used = new Set([...places, ...titles, ...subtitles].map((r) => barOf.get(r.day)).filter((key) => key !== undefined));
  const { reached, ahead } = milestones(time, words, current);
  const aboutGoal = (g: Goal) => { const past = goals.pasts[g.language], at = goalDay(g.day, today); return past ? `${duration(outlook(g, past, today).by)} by\u00a0${at}` : `By\u00a0${at}`; };

  return {
    order,
    sections: ([
      { id: "today", name: "Today", about: "Today's time by activity" },
      ...goals.list.map((g) => ({ id: `goal:${g.id}`, name: goalName(g, today), about: aboutGoal(g) })),
      { id: "time", name: "Time per day", about: "Average, streak, and graph" },
      { id: "week", name: "This week", about: "The last seven days" },
      { id: "milestones", name: "Next milestones", about: "Progress to the next badges" },
      { id: "subtitles", name: "Subtitles while watching", about: "Time by subtitle language" },
      { id: "titles", name: "Most time with", about: "Shows, podcasts, and decks" },
      { id: "places", name: "Where it came from", about: "Apps and sites" },
      { id: "hours", name: "Time of day", about: "Most active hours" },
      cards.length > 0 && { id: "flashcards", name: "Flashcards", about: "Decks with cards due" },
      { id: "year", name: "Past year", about: "Activity by day" },
    ] as (Section<TodayId> | false)[]).filter((s) => !!s),
    today: byDay.get(today) ?? emptyDay(today),
    goalSeconds: goals.on(today),
    days,
    goals: days.map((d) => goals.on(d.day)),
    year: lastDays(365).map((d) => ({ day: d.day, seconds: dayTotal(d) })),
    rangeSeconds: days.reduce((sum, d) => sum + dayTotal(d), 0),
    since: first && first > rangeStart ? first : null,
    previousSeconds: first && first <= addDays(rangeStart, -range) ? secondsIn(time, addDays(rangeStart, -range), addDays(rangeStart, -1)) : null,
    allTimeSeconds: time.reduce((sum, t) => sum + t.seconds, 0),
    streak: current,
    longestStreak: longest,
    ...sliceOf(() => true),
    slices: Object.fromEntries([...used].map((key) => [key, sliceOf((day) => barOf.get(day) === key)])),
    reviewCount: review,
    news: newsOf(reached, active, today),
    nowPlaying: live.map((l) => ({ title: l.item.title, series: l.item.series, place: placeLabel({ source: l.source, library: l.item.library }), seconds: Math.round(l.seconds), playing: l.playing })),
    byDate: goals.list.filter((g) => g.language in goals.pasts),
    pasts: goals.list.length > 0 ? goals.pasts : {},
    coming: shows("milestones") ? comingOf(ahead, goals.pasts, words, active.at(-1) === today, today) : [],
    hours,
    cards,
  };
}

/** Null puts back what the page starts with. */
export async function setToday(userId: string, input: unknown): Promise<void> {
  if (input !== null && !Array.isArray(input)) throw new InvalidInput("That is not a list of sections.");
  await query("UPDATE users SET today_sections = $2 WHERE id = $1", [userId, input && JSON.stringify(readToday(input))]);
}
