import { one, query } from "./db";
import { InvalidInput } from "./entries";
import { explainError } from "./net";
import { lookupPlaylist, type Playlist } from "./youtube";
import { PLAYLIST_ID } from "./youtubeIds";

/**
 * What somebody keeps on the Library page: videos from YouTube and from their
 * own servers, and YouTube playlists. Also what is in a playlist, saved or not.
 */

/** As the pages and `saved.item` name it. */
const VIDEO = /^(?:youtube:[A-Za-z0-9_-]{11}|media:([0-9a-f-]{36}):[^:]{1,100})$/;

export type SavedVideo = { item: string; title: string; series: string | null; seconds: number | null };
export type SavedPlaylist = { id: string; title: string; channel: string | null; count: number; /** The video whose picture stands for it. */ first: string | null };
export type Saved = { playlists: SavedPlaylist[]; videos: SavedVideo[] };

export async function savedOf(userId: string): Promise<Saved> {
  const rows = await query<SavedVideo & { count: number | null; first: string | null }>(
    `SELECT item, title, series, seconds, jsonb_array_length(videos) AS count, videos->0->>'id' AS first FROM saved WHERE user_id = $1 ORDER BY saved_at DESC`, [userId],
  );
  return {
    playlists: rows.flatMap((r) => (r.count === null ? [] : { id: r.item.slice("playlist:".length), title: r.title, channel: r.series, count: r.count, first: r.first })),
    videos: rows.flatMap((r) => (r.count === null ? { item: r.item, title: r.title, series: r.series, seconds: r.seconds } : [])),
  };
}

export const isSaved = async (userId: string, item: string) => (await one("SELECT 1 FROM saved WHERE user_id = $1 AND item = $2", [userId, item])) !== null;

const text = (value: unknown) => (typeof value === "string" ? value.trim().slice(0, 500) || null : null);

/** What the page shows of a video is what is kept of it, so that saving one asks nobody anything. */
export async function save(userId: string, input: Record<string, unknown>): Promise<void> {
  const item = String(input.item ?? "");
  if (item.startsWith("playlist:")) return savePlaylist(userId, item.slice("playlist:".length));
  const [known, connection = null] = VIDEO.exec(item) ?? [];
  if (!known) throw new InvalidInput("That cannot be saved.");
  const seconds = Math.round(Number(input.seconds));
  const rows = await query(
    `INSERT INTO saved (user_id, item, connection_id, title, series, seconds)
     SELECT $1, $2, $3::uuid, $4, $5, $6 WHERE $3::uuid IS NULL OR EXISTS (SELECT 1 FROM connections WHERE id = $3::uuid AND user_id = $1)
     ON CONFLICT (user_id, item) DO UPDATE SET title = excluded.title, series = excluded.series, seconds = excluded.seconds RETURNING item`,
    [userId, item, connection, text(input.title) ?? "Untitled", text(input.series), seconds > 0 && seconds < 86_400 * 7 ? seconds : null],
  );
  if (!rows.length) throw new InvalidInput("That video is not on one of your servers.");
}

/** Whether there was anything to remove. */
export const unsave = async (userId: string, item: string) => (await query("DELETE FROM saved WHERE user_id = $1 AND item = $2 RETURNING item", [userId, item])).length > 0;

// ----------------------------------------------------------------- playlists

/** A channel's uploads can be thousands, and each hundred is another question to YouTube. */
const MOST = 1000;
/** Titles YouTube gives to what nobody else can watch. */
const GONE = new Set(["[Private video]", "[Deleted video]"]);

/** Opening one of its videos asks about the playlist again, moments after the playlist itself was open. */
const FRESH_MS = 5 * 60_000, KEPT = 50;
const lists = new Map<string, { list: Promise<Playlist>; until: number }>();

function ask(id: string): Promise<Playlist> {
  const known = lists.get(id);
  if (known && known.until > Date.now()) return known.list;
  const list = lookupPlaylist(id, MOST).then((found) => {
    // Going on from one that is in it twice would lead back to the first, over and over.
    const seen = new Set<string>();
    return { ...found, videos: found.videos.filter((v) => !GONE.has(v.title) && !seen.has(v.id) && seen.add(v.id)) };
  });
  lists.delete(id);
  if (lists.size >= KEPT) lists.delete(lists.keys().next().value!);
  const asked = { list, until: Date.now() + FRESH_MS };
  lists.set(id, asked);
  list.catch(() => { if (lists.get(id) === asked) lists.delete(id); });
  return list;
}

type Kept = { title: string; series: string | null; videos: Playlist["videos"]; looked_at: Date };
const kept = (userId: string, id: string) => one<Kept>("SELECT title, series, videos, looked_at FROM saved WHERE user_id = $1 AND item = $2", [userId, `playlist:${id}`]);

const keepList = (userId: string, list: Playlist, how: "add" | "update") => query(
  how === "add"
    ? `INSERT INTO saved (user_id, item, title, series, videos, looked_at) VALUES ($1, $2, $3, $4, $5, now())
       ON CONFLICT (user_id, item) DO UPDATE SET title = excluded.title, series = excluded.series, videos = excluded.videos, looked_at = now()`
    : "UPDATE saved SET title = $3, series = $4, videos = $5, looked_at = now() WHERE user_id = $1 AND item = $2",
  [userId, `playlist:${list.id}`, list.title, list.channel, JSON.stringify(list.videos)],
);

async function savePlaylist(userId: string, id: string): Promise<void> {
  if (!PLAYLIST_ID.test(id)) throw new InvalidInput("That is not a playlist.");
  await keepList(userId, await ask(id).catch((err: unknown) => { throw new InvalidInput(explainError(err)); }), "add");
}

export type OpenPlaylist = {
  list: Playlist;
  /** By video, how many seconds of it were watched so far, and when it last was. */
  watched: Record<string, { seconds: number; at: number }>;
  saved: boolean;
  /** When it was like this, for one YouTube did not answer about. */
  since: number | null;
};

async function open(userId: string, list: Playlist, saved: boolean, since: number | null): Promise<OpenPlaylist> {
  const rows = await query<{ video: string; seconds: number; at: Date }>(
    `SELECT media_ref->>'youtube' AS video, sum(seconds)::int AS seconds, max(occurred_at) AS at FROM entries
     WHERE user_id = $1 AND media_ref->>'youtube' = ANY($2) GROUP BY 1`, [userId, list.videos.map((v) => v.id)],
  );
  return { list, watched: Object.fromEntries(rows.map((r) => [r.video, { seconds: r.seconds, at: r.at.getTime() }])), saved, since };
}

/** One that was saved as it was last seen, to show at once. Null for any other. */
export async function keptPlaylist(userId: string, id: string): Promise<OpenPlaylist | null> {
  const copy = await kept(userId, id);
  return copy && open(userId, { id, title: copy.title, channel: copy.series, videos: copy.videos }, true, copy.looked_at.getTime());
}

/** What is in a playlist now. YouTube turns servers away for hours at times, and one that was saved still opens then. */
export async function openPlaylist(userId: string, id: string): Promise<OpenPlaylist> {
  if (!PLAYLIST_ID.test(id)) throw new InvalidInput("That is not a playlist.");
  try {
    const list = await ask(id);
    const saved = await isSaved(userId, `playlist:${id}`);
    if (saved) await keepList(userId, list, "update");
    return await open(userId, list, saved, null);
  } catch (err) {
    const copy = await keptPlaylist(userId, id);
    // yt-dlp puts the id first.
    if (!copy) throw new InvalidInput(explainError(err).replace(/^[\w-]{10,64}: /, ""));
    console.warn(`YouTube playlist ${id}: ${explainError(err)}`);
    return copy;
  }
}
