import { one, query } from "./db";

/**
 * What YouTube answered, for as long as it is true. YouTube turns a server away
 * that asks too often, and an answer kept only in memory would be asked for
 * again after every restart, by the web server and the worker each.
 *
 * Answers outlive an update of Zuke. One that changes its shape needs a new key.
 */

/** `maxAge` is in milliseconds, for whoever needs a newer answer than the others do. */
export const known = <T>(key: string, maxAge = Infinity) => one<{ answer: T }>(
  "SELECT answer FROM youtube_answers WHERE key = $1 AND until > $2 AND asked_at > $3", [key, new Date(), new Date(maxAge === Infinity ? 0 : Date.now() - maxAge)],
);

export async function keep(key: string, answer: unknown, until: number): Promise<void> {
  await query(
    `INSERT INTO youtube_answers (key, answer, asked_at, until) VALUES ($1, $2, $3, $4)
     ON CONFLICT (key) DO UPDATE SET answer = EXCLUDED.answer, asked_at = EXCLUDED.asked_at, until = EXCLUDED.until`,
    [key, JSON.stringify(answer), new Date(), new Date(until)],
  // Postgres refuses some titles, such as one cut in the middle of an emoji. The answer itself is still good.
  ).catch((err: Error) => console.warn(`An answer from YouTube was not kept: ${err.message}`));
}

export const forget = (key: string) => query("DELETE FROM youtube_answers WHERE key = $1", [key]);

export const forgetOld = () => query("DELETE FROM youtube_answers WHERE until < now()");

const asking = new Map<string, Promise<unknown>>();

/** The answer that is kept, or a new one. A failure is not kept. Whoever asks the same at the same time shares one question. */
export function ask<T>(key: string, question: () => Promise<{ answer: T; until: number }>, maxAge?: number): Promise<T> {
  const asked = asking.get(key);
  if (asked) return asked as Promise<T>;
  const work = (async () => {
    const kept = await known<T>(key, maxAge);
    if (kept) return kept.answer;
    const { answer, until } = await question();
    await keep(key, answer, until);
    return answer;
  })().finally(() => asking.delete(key));
  asking.set(key, work);
  return work;
}
