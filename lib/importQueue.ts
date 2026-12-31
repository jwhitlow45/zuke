import { pollContext } from "./connections";
import { one, query, transaction } from "./db";
import { insertEntry, judge, videoAlreadyLogged } from "./entries";
import { explainError } from "./net";
import { lookupVideo, videoItem, YoutubeRefused } from "./youtube";
import { youtubeIds } from "./youtubeIds";

/**
 * YouTube videos from a history file or a playlist, which wait in line because
 * YouTube has to be asked about each. One that failed for good stays listed for
 * a week with its `error`.
 */

/** Puts them in line, and says how many. */
export async function queueVideos(userId: string, items: { url: string; title: string; occurred_at: Date }[]): Promise<number> {
  const [urls, titles, times] = [items.map((i) => i.url), items.map((i) => i.title), items.map((i) => i.occurred_at)];
  // Importing the file again is how somebody asks for another try at what failed, which stays listed for a week.
  const again = await query(
    `UPDATE import_items SET error = NULL, attempts = 0, retry_at = now()
     WHERE user_id = $1 AND error IS NOT NULL AND (url, occurred_at) IN (SELECT * FROM unnest($2::text[], $3::timestamptz[])) RETURNING id`,
    [userId, urls, times],
  );
  const added = await query(
    `INSERT INTO import_items (user_id, url, title, occurred_at)
     SELECT $1, * FROM unnest($2::text[], $3::text[], $4::timestamptz[]) ON CONFLICT DO NOTHING RETURNING id`,
    [userId, urls, titles, times],
  );
  return again.length + added.length;
}

/** How many still wait, and the last ones that failed. */
export async function importQueue(userId: string): Promise<{ waiting: number; failed: { title: string | null; url: string; error: string }[] }> {
  const [waiting, failed] = await Promise.all([
    one<{ n: number }>("SELECT count(*)::int AS n FROM import_items WHERE user_id = $1 AND error IS NULL", [userId]),
    query<{ title: string | null; url: string; error: string }>("SELECT title, url, error FROM import_items WHERE user_id = $1 AND error IS NOT NULL ORDER BY id DESC LIMIT 20", [userId]),
  ]);
  return { waiting: waiting!.n, failed };
}

const MOST_ATTEMPTS = 3;
const PAUSE_MS = 5 * 60_000;
let pausedUntil = 0;

/** YouTube turned Zuke away or could not be reached, which says nothing about the video that was asked for. */
const isNoAnswer = (err: unknown) => err instanceof YoutubeRefused || err instanceof TypeError || (err as Error).name === "TimeoutError";

/** For the worker: looks up the next one and logs it. */
export async function importNext(): Promise<boolean> {
  if (Date.now() < pausedUntil) return false;
  const [item] = await query<{ id: string; user_id: string; url: string; title: string | null; occurred_at: Date; attempts: number }>(
    "SELECT * FROM import_items WHERE error IS NULL AND retry_at <= now() ORDER BY id LIMIT 1",
  );
  if (!item) return false;
  try {
    const id = youtubeIds(item.url)?.video;
    const video = id ? await lookupVideo(id) : null;
    if (!video) throw new Error("The video is private or was removed.");
    if (!(await videoAlreadyLogged(item.user_id, video.id, item.occurred_at))) {
      const context = await pollContext(item.user_id, null);
      await transaction((db) =>
        insertEntry(db, item.user_id, {
          ...judge(videoItem(video), context), source: "youtube", occurred_at: item.occurred_at, seconds: video.seconds, estimated: true,
          external_id: `youtube-import:${video.id}:${item.occurred_at.getTime()}`,
        }),
      );
    }
    await query("DELETE FROM import_items WHERE id = $1", [item.id]);
  } catch (err) {
    if (isNoAnswer(err)) {
      // The others would fare the same, and an attempt for each would lose a long history to one bad hour. This one goes last, in case it is the reason after all.
      pausedUntil = Date.now() + PAUSE_MS;
      await query("UPDATE import_items SET retry_at = now() + interval '1 hour' WHERE id = $1", [item.id]);
      return false;
    }
    const last = item.attempts + 1 >= MOST_ATTEMPTS;
    await query("UPDATE import_items SET attempts = attempts + 1, retry_at = now() + interval '5 minutes', error = $2 WHERE id = $1", [
      item.id, last ? explainError(err).slice(0, 300) : null,
    ]);
  }
  return true;
}

export const forgetFailed = () => query("DELETE FROM import_items WHERE error IS NOT NULL AND retry_at < now() - interval '7 days'");
