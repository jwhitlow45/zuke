import { query, type Queryable } from "./db";
import type { TimedAnswer } from "./sources/types";

/**
 * How long answers in Zuke took, for apps that take an answer but not its time.
 * They wait with the connection until the next look at the app, which says how
 * many answers there were.
 */

/** Longer than this somebody has walked away. It is what Anki counts at most, unless told otherwise. */
export const LONGEST_ANSWER_MS = 60_000;

export const keepTime = (connectionId: string, answer: TimedAnswer) =>
  query("UPDATE connections SET state = jsonb_set(state, '{timed}', COALESCE(state->'timed', '[]') || $2::jsonb) WHERE id = $1", [connectionId, JSON.stringify(answer)]);

export const keptTimes = async (connectionId: string): Promise<TimedAnswer[]> =>
  (await query<{ timed: TimedAnswer[] | null }>("SELECT state->'timed' AS timed FROM connections WHERE id = $1", [connectionId]))[0]?.timed ?? [];

/** Once they are logged. More can have been added at the end in the meantime. */
export const dropTimes = (db: Queryable, connectionId: string, { read, left }: { read: number; left: TimedAnswer[] }) =>
  db.query(
    `UPDATE connections SET state = jsonb_set(state, '{timed}', $3::jsonb || COALESCE(
       (SELECT jsonb_agg(answer ORDER BY place) FROM jsonb_array_elements(state->'timed') WITH ORDINALITY AS kept(answer, place) WHERE place > $2), '[]'))
     WHERE id = $1 AND state ? 'timed'`,
    [connectionId, read, JSON.stringify(left)],
  );
