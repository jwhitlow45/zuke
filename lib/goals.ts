import type { User } from "./auth";
import { keepBefore, keepGoal } from "./dailyGoals";
import { one, query, transaction, type Queryable } from "./db";
import { InvalidInput } from "./entries";
import { dailyOf, goalOn, NO_PAST, type Goal, type GoalChange, type Past } from "./goalMath";
import { isDay } from "./historyFilter";
import { readToday, USUAL_TODAY } from "./sections";
import { askFor, COUNTED, timePerDay, WITHIN, type TimeOn } from "./stats";
import { addDays, localDay } from "./time";

/** Goals by a date, and what the goal of each day was. */

const COLUMNS = "id, language, name, day::text, hours, since::text, hours_before, sets_daily, shows_daily, shows_graph";
const MOST_GOALS = 20, MOST_HOURS = 100_000;

export const goalsOf = (user: Pick<User, "id" | "languages">) =>
  query<Goal>(`SELECT ${COLUMNS} FROM goals WHERE user_id = $1 AND language = ANY($2::text[]) ORDER BY day, created_at`, [user.id, user.languages.map((l) => l.language)]);

/** Shows a new one right under what fills up, and forgets one that is gone. */
async function putGoal(db: Queryable, userId: string, id: string) {
  const chosen = (await db.query<{ today_sections: unknown }>("SELECT today_sections FROM users WHERE id = $1", [userId])).rows[0]?.today_sections;
  const order = Array.isArray(chosen) ? readToday(chosen) : [...USUAL_TODAY];
  order.splice(order.indexOf("today") + 1, 0, `goal:${id}`);
  await db.query("UPDATE users SET today_sections = $2 WHERE id = $1", [userId, JSON.stringify(order)]);
}
const takeGoal = (db: Queryable, userId: string, id: string) => db.query("UPDATE users SET today_sections = today_sections - $2 WHERE id = $1 AND jsonb_typeof(today_sections) = 'array'", [userId, `goal:${id}`]);

/** Everything somebody has done in one language, a number for each day. `time` is in the order of its days. */
function pastOf(time: TimeOn[], language: string, today: string, goals: GoalChange[]): Past {
  const mine = time.filter((t) => t.language === language && t.day <= today && t.seconds > 0), first = mine[0]?.day;
  if (!first) return { ...NO_PAST(today), goals };
  const byDay = new Map<string, number>();
  for (const { day, seconds } of mine) byDay.set(day, (byDay.get(day) ?? 0) + seconds);
  const seconds: number[] = [];
  for (let day = first; day <= today; day = addDays(day, 1)) seconds.push(byDay.get(day) ?? 0);
  return { first, seconds, goals };
}

export type Goals = {
  /** Those by a date, the next one first, for every language that is learned. */
  list: Goal[];
  /** By language, for those that were asked about. */
  pasts: Record<string, Past>;
  /** Seconds to have on a day, in all of those together. */
  on: (day: string) => number;
};

/**
 * What somebody aims for in one language, or in all they learn. `time` is their
 * time in just those, and saves asking for it again. A total by a date sets a
 * new goal each morning, which is worked out here and noted, so that days that
 * are over keep the one they had. For today it follows the log until the day
 * ends. Days nobody looked at are caught up on.
 */
export async function goalsFor(user: User, language: string | null, time?: TimeOn[]): Promise<Goals> {
  const today = localDay(new Date(), user.timezone, user.day_start_hour);
  const [list, changes, all] = await Promise.all([
    goalsOf(user), query<GoalChange & { language: string }>("SELECT language, day::text, minutes FROM daily_goals WHERE user_id = $1 ORDER BY day", [user.id]),
    time ?? askFor(user, language).then(timePerDay),
  ]);
  const pasts: Record<string, Past> = {}, news: [string, string, number][] = [];
  for (const { language: code, goal_minutes } of user.languages.filter((l) => language === null || l.language === language)) {
    const goals = changes.filter((c) => c.language === code).map(({ day, minutes }) => ({ day, minutes }));
    const past = pasts[code] = pastOf(all, code, today, goals), setter = list.find((g) => g.sets_daily && g.language === code);
    if (setter) {
      const last = goals.at(-1)?.day ?? today;
      for (let day = last < today ? addDays(last, 1) : today; day <= today; day = addDays(day, 1)) {
        const minutes = dailyOf(setter, past, goal_minutes, day), known = goals.at(-1);
        if (known?.minutes === minutes && (known.day === day || day > setter.day)) continue;
        if (known?.day === day) known.minutes = minutes;
        else goals.push({ day, minutes });
        news.push([code, day, minutes]);
      }
    }
    if (goals.length === 0) goals.push({ day: today, minutes: goal_minutes });
  }
  if (news.length > 0) await transaction(async (db) => { for (const change of news) await keepGoal(db, user.id, ...change); });
  return { list, pasts, on: (day) => Object.values(pasts).reduce((sum, p) => sum + goalOn(p.goals, day) * 60, 0) };
}

/** How much of the goal for today is done, from 0 to 1. Null without a goal. */
export async function todayShare(user: User): Promise<number | null> {
  // Only a total by a date needs to know everything that was logged.
  const today = localDay(new Date(), user.timezone, user.day_start_hour), set = await one("SELECT 1 FROM goals WHERE user_id = $1 AND sets_daily LIMIT 1", [user.id]);
  const goal = (await goalsFor(user, null, set ? undefined : [])).on(today);
  if (goal <= 0) return null;
  const { seconds } = (await one<{ seconds: number }>(`SELECT COALESCE(sum(seconds), 0)::int AS seconds FROM entries WHERE ${COUNTED} AND ${WITHIN}`, [...(await askFor(user, null)), today, today]))!;
  return Math.min(1, seconds / goal);
}

function readGoal(user: User, input: Record<string, unknown>, today: string, was?: Goal): Omit<Goal, "id"> {
  const { language, day, hours = null, since = null, hours_before = 0 } = { ...was, ...input };
  const name = String(input.name ?? was?.name ?? "").trim().slice(0, 60);
  if (!user.languages.some((l) => l.language === language)) throw new InvalidInput("Choose one of your languages.");
  if (!isDay(day) || day > addDays(today, 36_525)) throw new InvalidInput("Choose a date.");
  if (day < today && day !== was?.day) throw new InvalidInput("Choose a date in the\u00a0future.");
  const whole = (n: unknown, least: number): n is number => Number.isInteger(n) && (n as number) >= least && (n as number) <= MOST_HOURS;
  if (hours !== null && !whole(hours, 1)) throw new InvalidInput("Goal hours must be a whole\u00a0number.");
  if (!whole(hours_before, 0)) throw new InvalidInput("Hours before start must be a whole\u00a0number.");
  if (since !== null && (!isDay(since) || since > day)) throw new InvalidInput("The start must be before the goal\u00a0date.");
  const yes = (key: "sets_daily" | "shows_daily" | "shows_graph", otherwise: boolean) => (typeof input[key] === "boolean" ? input[key] : (was?.[key] ?? otherwise));
  return { language: language as string, name, day, hours, since, hours_before, sets_daily: hours !== null && yes("sets_daily", false), shows_daily: yes("shows_daily", true), shows_graph: yes("shows_graph", false) };
}

/** Makes one, or changes the one with this id. Null when it is not theirs. */
export async function saveGoal(user: User, id: string | null, input: Record<string, unknown>): Promise<string | null> {
  const today = localDay(new Date(), user.timezone, user.day_start_hour);
  return transaction(async (db) => {
    await db.query("SELECT 1 FROM users WHERE id = $1 FOR UPDATE", [user.id]);
    const { rows } = await db.query<Goal>(`SELECT ${COLUMNS} FROM goals WHERE user_id = $1`, [user.id]), was = rows.find((g) => g.id === id);
    if (id && !was) return null;
    if (!was && rows.length >= MOST_GOALS) throw new InvalidInput(`The limit is ${MOST_GOALS} goals.`);
    const g = readGoal(user, input, today, was);
    for (const language of new Set([g.language, ...(was ? [was.language] : [])])) await keepBefore(db, user.id, language, today);
    // One at a time sets what to do each day.
    if (g.sets_daily) await db.query("UPDATE goals SET sets_daily = false WHERE user_id = $1 AND language = $2 AND id IS DISTINCT FROM $3::uuid", [user.id, g.language, id]);
    const values = [user.id, g.language, g.name, g.day, g.hours, g.since, g.hours_before, g.sets_daily, g.shows_daily, g.shows_graph];
    const saved = was
      ? await db.query<{ id: string }>("UPDATE goals SET language = $2, name = $3, day = $4, hours = $5, since = $6, hours_before = $7, sets_daily = $8, shows_daily = $9, shows_graph = $10 WHERE user_id = $1 AND id = $11 RETURNING id", [...values, id])
      : await db.query<{ id: string }>("INSERT INTO goals (user_id, language, name, day, hours, since, hours_before, sets_daily, shows_daily, shows_graph) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING id", values);
    if (!was) await putGoal(db, user.id, saved.rows[0]!.id);
    await backToChosen(db, user, today, [g, was]);
    return saved.rows[0]!.id;
  });
}

/** Starts today over with the goal somebody chose for every day. Where a total by a date sets it, the next look at it does. */
async function backToChosen(db: Queryable, user: User, today: string, changed: (Pick<Goal, "language" | "sets_daily"> | undefined)[]) {
  for (const language of new Set(changed.filter((g) => g?.sets_daily).map((g) => g!.language))) {
    await keepGoal(db, user.id, language, today, user.languages.find((l) => l.language === language)?.goal_minutes ?? 0);
  }
}

export async function deleteGoal(user: User, id: string): Promise<boolean> {
  const today = localDay(new Date(), user.timezone, user.day_start_hour);
  return transaction(async (db) => {
    const [gone] = (await db.query<Goal>(`DELETE FROM goals WHERE user_id = $1 AND id::text = $2 RETURNING ${COLUMNS}`, [user.id, id])).rows;
    if (!gone) return false;
    await takeGoal(db, user.id, id);
    await backToChosen(db, user, today, [gone]);
    return true;
  });
}
