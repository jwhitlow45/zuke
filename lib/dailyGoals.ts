import type { Queryable } from "./db";

/** What the goal of each day was. Only changes are noted, each from its day on. */

export const keepGoal = (db: Queryable, userId: string, language: string, day: string, minutes: number) =>
  db.query("INSERT INTO daily_goals (user_id, language, day, minutes) VALUES ($1, $2, $3, $4) ON CONFLICT (user_id, language, day) DO UPDATE SET minutes = EXCLUDED.minutes", [userId, language, day, minutes]);

/** Notes what a goal was until yesterday, before it changes for the first time. A language that is new had none. */
export const keepBefore = (db: Queryable, userId: string, language: string, today: string) => db.query(
  `INSERT INTO daily_goals (user_id, language, day, minutes)
   SELECT $1, $2, $3::date - 1, COALESCE((SELECT goal_minutes FROM user_languages WHERE user_id = $1 AND language = $2), 0)
   WHERE NOT EXISTS (SELECT 1 FROM daily_goals WHERE user_id = $1 AND language = $2)`,
  [userId, language, today],
);
