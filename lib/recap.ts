import type { User } from "./auth";
import type { Category } from "./categories";
import { one, query } from "./db";
import { goalsFor } from "./goals";
import { milestones, type Ahead, type Milestone } from "./milestones";
import { daysOf, isYear, periodBefore, periodsOf } from "./periods";
import { addUpPlaces, type PlaceTotals } from "./places";
import { activeDays, askFor, COUNTED, DAY, dayOf, dayTotal, mostNamed, namedPerDay, placesPerDay, secondsIn, streaks, timePerDay, TITLE, WITHIN, wordsPerDay, type Named, type TimeOn } from "./stats";
import { addDays, localDay } from "./time";

/** A month or a year looked back on. Only what counts is in it, by the same rules as Today, and from the same queries. */

type Kinds = Record<Category, number>;
/** A day of a month, or a month of a year, and what it would have taken to fill it. */
export type Filled = Kinds & { key: string; goalSeconds: number };

export type Recap = {
  period: string;
  /** Every month and year with something in it, oldest first. */
  periods: string[];
  /** What there is to show of it: nothing from before somebody began, and nothing still to come. */
  from: string;
  to: string;
  seconds: number;
  kinds: Kinds;
  /** The month or year before. `until` is set while this one is still running, and is where that one stood after as many days. Null when there was not a whole one. */
  before: { period: string; seconds: number; until: string | null } | null;
  filled: Filled[];
  /** Days that met the goal. */
  full: number;
  active: number;
  streak: number;
  best: { day: string; seconds: number };
  /** The most of one series in a day, once it is enough to call it that. */
  binge: { name: string; day: string; seconds: number } | null;
  /** The hour of the day with the most in it. */
  hour: number | null;
  words: number;
  cards: number;
  titles: Named[];
  places: PlaceTotals[];
  /** Series that had never been logged before, by how much of them there was. Empty for the first month, when everything is new. */
  fresh: string[];
  /** Everything reached by the end of the period, as badges stay. */
  reached: Milestone[];
  /** Only for the period that is running and the one before it, since it is about now. */
  ahead: Ahead[];
};

/** Sources that saw when something played. The others know the day, or when somebody wrote it down. */
export const CLOCKED = ["plex", "jellyfin", "emby", "youtube-tv", "browser", "player", "reader", "audiobookshelf", "timer"];
/** Fewer than this say nothing about when somebody likes to watch. */
export const ENOUGH = 10;
const BINGE = { seconds: 3600, count: 2 };

const kindsOf = (time: TimeOn[]): Kinds => {
  const sum: Kinds = { watching: 0, listening: 0, reading: 0, study: 0, speaking: 0 };
  for (const { category, seconds } of time) sum[category] += seconds;
  return sum;
};
const between = <T extends { day: string }>(rows: T[], from: string, to: string) => rows.filter((r) => r.day >= from && r.day <= to);
const longest = <T extends { seconds: number }>(rows: T[]) => rows.reduce((a, b) => (b.seconds > a.seconds ? b : a));

/** The one asked for, or else the newest month. Null when nothing was logged yet. */
export async function recap(user: User, language: string | null, wanted?: string): Promise<Recap | null> {
  const asked = await askFor(user, language);
  const [time, saved] = await Promise.all([timePerDay(asked), wordsPerDay(asked)]);
  const all = activeDays(time);
  const periods = periodsOf(all);
  const period = periods.find((p) => p === wanted) ?? periods.findLast((p) => !isYear(p));
  if (!period) return null;
  const today = localDay(new Date(), user.timezone, user.day_start_hour);
  const [start, end] = daysOf(period);
  const began = all[0]!;
  const from = start < began ? began : start;
  // Just before midnight an entry can already be tomorrow's, since a source's clock may be a few minutes ahead.
  const to = today < start || today > end ? end : today < from ? from : today;

  const [id, timezone, hour, languages] = asked;
  const [titles, watched, places, fresh, hours, cards] = await Promise.all([
    namedPerDay(asked, start, to, TITLE, COUNTED),
    namedPerDay(asked, start, to, TITLE, `${COUNTED} AND category = 'watching'`),
    placesPerDay(asked, start, to, COUNTED),
    // Typed by hand, a series can come back in other letters.
    query<{ name: string }>(
      `SELECT unnest(array_agg(DISTINCT series)) AS name FROM entries WHERE ${COUNTED} AND category IN ('watching', 'listening', 'reading') AND series <> ''
       GROUP BY lower(series) HAVING min(${DAY}) BETWEEN $6::date AND $7::date`,
      [...asked, start, to],
    ),
    // By the middle of each entry, so a film that began at 7:50 is one of the evening's.
    query<{ hour: number; count: number }>(
      `SELECT extract(hour FROM (occurred_at + seconds * interval '0.5 seconds') AT TIME ZONE $2)::int AS hour, count(*)::int AS count FROM entries
       WHERE ${COUNTED} AND ${WITHIN} AND category IN ('watching', 'listening') AND source = ANY($8::text[]) GROUP BY 1 ORDER BY sum(seconds) DESC, 1`,
      [...asked, start, to, CLOCKED],
    ),
    one<{ n: number }>(
      `SELECT count(*)::int AS n FROM word_deliveries d JOIN saved_words w ON w.id = d.word_id
       WHERE w.user_id = $1 AND w.language = ANY($4::text[]) AND d.error IS NULL AND ${dayOf("d.sent_at")} BETWEEN $5::date AND $6::date`,
      [id, timezone, hour, languages, start, to],
    ),
  ]);

  const goals = await goalsFor(user, language, time);
  const mine = between(time, start, to);
  const byDay = Map.groupBy(mine, (t) => t.day);
  const days: Filled[] = [];
  for (let day = from; day <= to; day = addDays(day, 1)) days.push({ key: day, goalSeconds: goals.on(day), ...kindsOf(byDay.get(day) ?? []) });
  const months = Map.groupBy(days, (d) => d.key.slice(0, 7));
  const active = between(all.map((day) => ({ day })), start, to).map((d) => d.day);

  // The one before, over as many days as this one has had so far.
  const earlier = periodBefore(period), [earlierStart, earlierEnd] = daysOf(earlier);
  const reachedBy = addDays(earlierStart, days.length - 1);
  const until = to < end && reachedBy < earlierEnd ? reachedBy : null;
  const earlierSeconds = began <= earlierStart ? secondsIn(time, earlierStart, until ?? earlierEnd) : 0;

  const { reached, ahead } = milestones(time, saved, streaks(all, today).current);
  const running = today.slice(0, period.length);
  const binges = watched.filter((w) => w.seconds >= BINGE.seconds && w.count >= BINGE.count);
  const isNew = new Set(fresh.map((f) => f.name));

  return {
    period, periods, from, to,
    seconds: secondsIn(time, start, to),
    kinds: kindsOf(mine),
    before: earlierSeconds > 0 ? { period: earlier, seconds: earlierSeconds, until } : null,
    filled: isYear(period) ? [...months].map(([key, list]) => ({ key, goalSeconds: list.reduce((sum, d) => sum + d.goalSeconds, 0), ...kindsOf(mine.filter((t) => t.day.startsWith(key))) })) : days,
    full: days.filter((d) => d.goalSeconds > 0 && dayTotal(d) >= d.goalSeconds).length,
    active: active.length,
    streak: streaks(active, today).longest,
    best: longest(days.map((d) => ({ day: d.key, seconds: dayTotal(d) }))),
    binge: binges.length ? longest(binges) : null,
    hour: hours.reduce((sum, h) => sum + h.count, 0) >= ENOUGH ? hours[0]!.hour : null,
    words: between(saved, start, to).reduce((sum, s) => sum + s.count, 0),
    cards: cards!.n,
    titles: mostNamed(titles, 5),
    places: addUpPlaces(places, 8),
    fresh: start <= began ? [] : mostNamed(titles, Infinity).filter((t) => isNew.has(t.name)).map((t) => t.name),
    reached: reached.filter((m) => m.day <= to),
    ahead: period === running || period === periodBefore(running) ? ahead : [],
  };
}
