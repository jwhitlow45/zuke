import { readItem, youtubeList, type ListVideo } from "./blocks";
import { one, query } from "./db";
import { InvalidInput } from "./entries";
import { explainError } from "./net";
import type { Playlist } from "./youtube";

/** What somebody keeps on the Library page: videos and shows from anywhere, YouTube playlists, and playlists of their own. */

/** One that holds several videos. `count` is null where only the page of it knows, and `first` is the video whose picture stands for it. */
export type SavedList = { item: string; title: string; by: string | null; count: number | null; first: string | null };
export type Saved = { /** Made in Zuke, by its id. */ mine: { id: string; name: string; count: number; first: string | null }[]; lists: SavedList[]; videos: ListVideo[] };

/** Every playlist somebody made, the one changed last first. */
export const playlistsOf = (userId: string) => query<Saved["mine"][number]>(
  `SELECT p.id, p.name, v.count, v.first FROM playlists p CROSS JOIN LATERAL (
     SELECT count(DISTINCT video)::int AS count, (array_agg(video ORDER BY position, n))[1] AS first FROM (
       SELECT item AS video, position, 0 AS n FROM playlist_items WHERE playlist_id = p.id AND videos IS NULL
       UNION ALL SELECT v->>'item', position, n FROM playlist_items, jsonb_array_elements(videos) WITH ORDINALITY AS inside(v, n) WHERE playlist_id = p.id
     ) all_of_them
   ) v WHERE user_id = $1 ORDER BY changed_at DESC`, [userId],
);

export async function savedOf(userId: string): Promise<Saved> {
  const [mine, rows] = await Promise.all([playlistsOf(userId), query<ListVideo & { count: number | null; first: string | null }>(
    `SELECT item, title, series AS by, seconds, jsonb_array_length(videos) AS count, 'youtube:' || (videos->0->>'id') AS first FROM saved WHERE user_id = $1 ORDER BY saved_at DESC`, [userId],
  )]);
  const holdsOthers = (item: string) => readItem(item)?.block;
  return {
    mine,
    lists: rows.filter((r) => holdsOthers(r.item)).map(({ item, title, by, count, first }) => ({ item, title, by, count, first: item.startsWith("show:") ? item : first })),
    videos: rows.filter((r) => !holdsOthers(r.item)).map(({ item, title, by, seconds }) => ({ item, title, by, seconds })),
  };
}

export const isSaved = async (userId: string, item: string) => (await one("SELECT 1 FROM saved WHERE user_id = $1 AND item = $2", [userId, item])) !== null;

/** What is kept about something that is on the Library page, by itself or in a playlist there. Null when it is not. */
export const keptAs = (userId: string, item: string) => one<{ title: string; by: string | null }>(
  "SELECT title, series AS by FROM saved WHERE user_id = $1 AND item = $2 UNION ALL SELECT i.title, i.series FROM playlist_items i JOIN playlists p ON p.id = i.playlist_id WHERE p.user_id = $1 AND i.item = $2 LIMIT 1", [userId, item],
);
export const isKept = async (userId: string, item: string) => (await keptAs(userId, item)) !== null;

const text = (value: unknown) => (typeof value === "string" ? value.trim().slice(0, 500) || null : null);

/** What a page says about something somebody keeps. What it shows is what is kept, so that saving a video asks nobody anything. */
export function readKept(input: Record<string, unknown>) {
  const item = String(input.item ?? ""), what = readItem(item), seconds = Math.round(Number(input.seconds));
  if (!what) throw new InvalidInput("That cannot be saved.");
  return { item, ...what, title: text(input.title) ?? "Untitled", by: text(input.by), seconds: seconds > 0 && seconds < 86_400 * 7 ? seconds : null };
}

/** A condition for storing what is on a server, which has to be one of somebody's own. */
export const OWN_SERVER = (connection: string, user: string) => `(${connection}::uuid IS NULL OR EXISTS (SELECT 1 FROM connections WHERE id = ${connection}::uuid AND user_id = ${user}))`;
export const notTheirs = () => new InvalidInput("That is not on one of your servers.");

export async function save(userId: string, input: Record<string, unknown>): Promise<void> {
  const { item, block, connection, title, by, seconds } = readKept(input);
  if (block && !connection) {
    const list = await youtubeList(item.slice("playlist:".length)).catch((err: unknown) => { throw new InvalidInput(explainError(err)); });
    await keepList(userId, list, "add");
    return;
  }
  // The Library page has no page of its own for these to open.
  if (block && !item.startsWith("show:")) throw new InvalidInput("That can only go in a playlist.");
  const rows = await query(
    `INSERT INTO saved (user_id, item, connection_id, title, series, seconds) SELECT $1, $2, $3::uuid, $4, $5, $6 WHERE ${OWN_SERVER("$3", "$1")}
     ON CONFLICT (user_id, item) DO UPDATE SET title = excluded.title, series = excluded.series, seconds = excluded.seconds RETURNING item`,
    [userId, item, connection, title, by, seconds],
  );
  if (!rows.length) throw notTheirs();
}

/** Whether there was anything to remove. */
export const unsave = async (userId: string, item: string) => (await query("DELETE FROM saved WHERE user_id = $1 AND item = $2 RETURNING item", [userId, item])).length > 0;

export const keepList = (userId: string, list: Playlist, how: "add" | "update") => query(
  how === "add"
    ? `INSERT INTO saved (user_id, item, title, series, videos, looked_at) VALUES ($1, $2, $3, $4, $5, now())
       ON CONFLICT (user_id, item) DO UPDATE SET title = excluded.title, series = excluded.series, videos = excluded.videos, looked_at = now()`
    : "UPDATE saved SET title = $3, series = $4, videos = $5, looked_at = now() WHERE user_id = $1 AND item = $2",
  [userId, `playlist:${list.id}`, list.title, list.channel, JSON.stringify(list.videos)],
);
