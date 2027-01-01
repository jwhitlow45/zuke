import type { User } from "./auth";
import { fromLibrary, fromYouTube, inside, youtubeList, type Block, type ListVideo } from "./blocks";
import { one, query, transaction } from "./db";
import { FROM_SERVER, InvalidInput, SECONDS_WATCHED, VIDEO_OF } from "./entries";
import { partsOf, playlistItem, readItem, showItem, youtubeItem } from "./items";
import { browse, listLibraries, openLibrary } from "./media";
import { explainError } from "./net";
import { isKept, isSaved, keepList, notTheirs, OWN_SERVER, playlistsOf, readKept, savedOf } from "./saved";
import { lookupVideo, namedVideo, type Playlist } from "./youtube";
import { findLink, PLAYLIST_ID, youtubeIds } from "./youtubeIds";

/**
 * Playlists, from YouTube and made in Zuke. One of Zuke's own holds single
 * videos from anywhere, and blocks: a playlist from elsewhere or a show, which
 * stays together, follows what changes there, and comes out again as a whole.
 */

/** A video, or a block with what is in it. `since` is when a block was like this, while its platform does not answer. */
export type Part = ListVideo & { videos?: ListVideo[]; since?: number | null };
export type OpenPlaylist = {
  id: string; title: string; by: string | null;
  /** Made in Zuke, so it can be changed here. */
  mine: boolean;
  parts: Part[];
  /** By video, how many seconds of it were watched so far. One that somebody `marked` as watched is, however few those are. `at` is the later one of when it last played and when it was marked. */
  watched: Record<string, { seconds: number; at: number; marked?: number }>;
  /** Whether it is on the Library page, which one's own always are. */
  kept: boolean;
  /** When it was like this, for one YouTube did not answer about. */
  since: number | null;
};

const OWN = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
/** Both kinds have the same address, and YouTube's ids never look like this. */
export const isOwn = (id: string) => OWN.test(id);
export const isPlaylist = (id: string) => isOwn(id) || PLAYLIST_ID.test(id);

const videosIn = (parts: Part[]) => parts.flatMap((p) => p.videos ?? [p]).map((v) => v.item);

type Times = { item: string; all: number; seconds: number; at: Date; marked: Date | null };
/** What the log and the marks have of each of these videos. `all` also counts what was taken back by a mark that says not watched. */
export async function timesOf(userId: string, items: string[]): Promise<Map<string, Times>> {
  const videos = items.map(partsOf);
  const rows = await query<Times>(
    `SELECT item, COALESCE(sum(seconds), 0)::int AS all, ${SECONDS_WATCHED} AS seconds, GREATEST(max(occurred_at), max(m.marked_at) FILTER (WHERE m.watched)) AS at, max(m.marked_at) FILTER (WHERE m.watched) AS marked FROM (
       SELECT ${VIDEO_OF} AS item, seconds, occurred_at
       FROM entries e ${FROM_SERVER} WHERE e.user_id = $1
         AND (media_ref->>'youtube' = ANY($3) OR (c.id IS NOT NULL AND media_ref->>c.type = ANY($4)))
     ) e FULL JOIN (SELECT * FROM watched_marks WHERE user_id = $1 AND item = ANY($2)) m USING (item) GROUP BY 1 HAVING item = ANY($2)`,
    [userId, items, videos.filter((v) => !v.connection).map((v) => v.id), videos.filter((v) => v.connection).map((v) => v.id)],
  );
  return new Map(rows.map((r) => [r.item, r]));
}

export async function watchedOf(userId: string, items: string[]): Promise<OpenPlaylist["watched"]> {
  const times = [...(await timesOf(userId, items)).values()].filter((t) => t.seconds > 0 || t.marked);
  return Object.fromEntries(times.map((t) => [t.item, { seconds: t.seconds, at: t.at.getTime(), ...(t.marked && { marked: t.marked.getTime() }) }]));
}

// ------------------------------------------------------------------- from YouTube

const open = async (userId: string, list: Playlist, kept: boolean, since: number | null): Promise<OpenPlaylist> => {
  const parts = list.videos.map(fromYouTube);
  return { id: list.id, title: list.title, by: list.channel, mine: false, parts, watched: await watchedOf(userId, videosIn(parts)), kept, since };
};

async function savedCopy(userId: string, id: string): Promise<OpenPlaylist | null> {
  const copy = await one<{ title: string; series: string | null; videos: Playlist["videos"]; looked_at: Date }>("SELECT title, series, videos, looked_at FROM saved WHERE user_id = $1 AND item = $2", [userId, playlistItem(id)]);
  return copy && open(userId, { id, title: copy.title, channel: copy.series, videos: copy.videos }, true, copy.looked_at.getTime());
}

/** What is in a playlist now. YouTube turns servers away for hours at times, and one that was saved still opens then. */
async function openYouTube(userId: string, id: string): Promise<OpenPlaylist> {
  try {
    const list = await youtubeList(id);
    if (await isSaved(userId, playlistItem(id))) await keepList(userId, list, "update");
    return await open(userId, list, await isKept(userId, playlistItem(id)), null);
  } catch (err) {
    const copy = await savedCopy(userId, id);
    // yt-dlp puts the id first.
    if (!copy) throw new InvalidInput(explainError(err).replace(/^[\w-]{10,64}: /, ""));
    console.warn(`YouTube playlist ${id}: ${explainError(err)}`);
    return copy;
  }
}

// ------------------------------------------------------------------- made in Zuke

type Row = { item: string; title: string; series: string | null; seconds: number | null; videos: ListVideo[] | null; looked_at: Date | null };
const rowsOf = (list: string) => query<Row>("SELECT item, title, series, seconds, videos, looked_at FROM playlist_items WHERE playlist_id = $1 ORDER BY position", [list]);
const partOf = (r: Row, since: number | null = null): Part => ({ item: r.item, title: r.title, by: r.series, seconds: r.seconds, ...(r.videos && { videos: r.videos, since }) });

/** YouTube turns away who asks a lot, and a playlist can hold many of its playlists. */
const YOUTUBE_ASKED_EVERY = 3600_000;

/** Looks at a block again, and keeps what changed. */
async function refresh(userId: string, list: string, row: Row): Promise<Part> {
  if (!row.videos || (!readItem(row.item)?.connection && Date.now() - (row.looked_at?.getTime() ?? 0) < YOUTUBE_ASKED_EVERY)) return partOf(row);
  try {
    const { title, by, videos } = await inside(userId, row.item);
    const now = { ...row, title: title ?? row.title, series: by ?? row.series, videos };
    await query("UPDATE playlist_items SET title = $3, series = $4, videos = $5, looked_at = now() WHERE playlist_id = $1 AND item = $2", [list, row.item, now.title, now.series, JSON.stringify(videos)]);
    return partOf(now);
  } catch (err) {
    console.warn(`Playlist ${row.item}: ${explainError(err)}`);
    return partOf(row, row.looked_at?.getTime() ?? null);
  }
}

async function openOwn(userId: string, id: string, how: "kept" | "now"): Promise<OpenPlaylist | null> {
  const list = await one<{ name: string }>("SELECT name FROM playlists WHERE id = $1 AND user_id = $2", [id, userId]);
  if (!list) return null;
  const rows = await rowsOf(id);
  const parts = how === "now" ? await Promise.all(rows.map((r) => refresh(userId, id, r))) : rows.map((r) => partOf(r));
  return { id, title: list.name, by: null, mine: true, parts, watched: await watchedOf(userId, videosIn(parts)), kept: true, since: null };
}

/** As it was when it was last looked at, to show at once. Null for one from YouTube that nobody saved. */
export const keptPlaylist = (userId: string, id: string) => (isOwn(id) ? openOwn(userId, id, "kept") : savedCopy(userId, id));

export async function openPlaylist(userId: string, id: string): Promise<OpenPlaylist> {
  if (!isOwn(id)) return openYouTube(userId, id);
  const list = await openOwn(userId, id, "now");
  if (!list) throw gone();
  return list;
}

const gone = () => new InvalidInput("That playlist is not there anymore.");

function readName(value: unknown): string {
  const name = typeof value === "string" ? value.trim().replace(/\s+/g, " ").slice(0, 100) : "";
  if (!name) throw new InvalidInput("Give the playlist a name.");
  return name;
}

/** With `item`, that is the first thing in it. */
export async function createPlaylist(userId: string, input: Record<string, unknown>): Promise<{ id: string }> {
  const name = readName(input.name), first = input.item === undefined ? null : await readPart(userId, input);
  const { id } = (await one<{ id: string }>("INSERT INTO playlists (user_id, name) VALUES ($1, $2) RETURNING id", [userId, name]))!;
  if (first) await insert(userId, id, first);
  return { id };
}

export async function renamePlaylist(userId: string, id: string, name: unknown): Promise<void> {
  if (!(await query("UPDATE playlists SET name = $3 WHERE id::text = $1 AND user_id = $2 RETURNING id", [id, userId, readName(name)])).length) throw gone();
}

export const deletePlaylist = async (userId: string, id: string) => (await query("DELETE FROM playlists WHERE id::text = $1 AND user_id = $2 RETURNING id", [id, userId])).length > 0;

const MOST_PARTS = 500;

type NewPart = ReturnType<typeof readKept> & { videos: ListVideo[] | null };
async function readPart(userId: string, input: Record<string, unknown>): Promise<NewPart> {
  const part = readKept(input);
  if (!part.block) return { ...part, videos: null };
  const found: Block = await inside(userId, part.item).catch((err: unknown) => { throw new InvalidInput(explainError(err)); });
  if (!found.videos.length) throw new InvalidInput("There are no videos in that.");
  return { ...part, title: found.title ?? part.title, by: found.by ?? part.by, seconds: null, videos: found.videos };
}

async function insert(userId: string, list: string, { item, connection, title, by, seconds, videos }: NewPart): Promise<void> {
  await transaction(async (db) => {
    // Locked, so that two at once do not get the same place.
    const mine = await db.query("UPDATE playlists SET changed_at = now() WHERE id::text = $1 AND user_id = $2 RETURNING id", [list, userId]);
    if (!mine.rowCount) throw gone();
    const { rows } = await db.query<{ n: number; last: number; has: boolean }>("SELECT count(*)::int AS n, COALESCE(max(position), 0) AS last, COALESCE(bool_or(item = $2), false) AS has FROM playlist_items WHERE playlist_id = $1", [list, item]);
    const { n, last, has } = rows[0]!;
    if (has) return;
    if (n >= MOST_PARTS) throw new InvalidInput(`A playlist holds ${MOST_PARTS} videos and playlists at most.`);
    const added = await db.query(
      `INSERT INTO playlist_items (playlist_id, item, position, connection_id, title, series, seconds, videos, looked_at)
       SELECT $1, $2, $3, $4::uuid, $5, $6, $7, $8::jsonb, CASE WHEN $8::jsonb IS NULL THEN NULL ELSE now() END WHERE ${OWN_SERVER("$4", "$9")}`,
      [list, item, last + 1, connection, title, by, seconds, videos && JSON.stringify(videos), userId],
    );
    if (!added.rowCount) throw notTheirs();
  });
}

export const addTo = async (userId: string, list: string, input: Record<string, unknown>) => insert(userId, list, await readPart(userId, input));

export const takeFrom = async (userId: string, list: string, item: string) => (await query(
  "DELETE FROM playlist_items i USING playlists p WHERE p.id = i.playlist_id AND p.id::text = $1 AND p.user_id = $2 AND i.item = $3 RETURNING i.item", [list, userId, item],
)).length > 0;

/** `items` in their new order. What was added from another device meanwhile stays after them. */
export async function orderPlaylist(userId: string, list: string, items: unknown): Promise<void> {
  const names = Array.isArray(items) ? items.map(String).slice(0, MOST_PARTS) : [];
  if (!(await one("SELECT 1 FROM playlists WHERE id::text = $1 AND user_id = $2", [list, userId]))) throw gone();
  await query(
    `UPDATE playlist_items i SET position = n.place FROM (
       SELECT item, row_number() OVER (ORDER BY array_position($2::text[], item) NULLS LAST, position) AS place FROM playlist_items WHERE playlist_id = $1
     ) n WHERE i.playlist_id = $1 AND i.item = n.item`, [list, names],
  );
}

/** Where something is kept, and where it could be. */
export async function whereIs(userId: string, item: string): Promise<{ saved: boolean; playlists: { id: string; name: string; count: number; first: string | null; has: boolean }[] }> {
  const [saved, mine, rows] = await Promise.all([
    isSaved(userId, item), playlistsOf(userId),
    query<{ id: string }>("SELECT p.id FROM playlist_items i JOIN playlists p ON p.id = i.playlist_id WHERE p.user_id = $1 AND i.item = $2", [userId, item]),
  ]);
  const has = new Set(rows.map((r) => r.id));
  return { saved, playlists: mine.map((p) => ({ ...p, has: has.has(p.id) })) };
}

// ------------------------------------------------------------------- finding something to add

/** Something that could go in. `count` is for what holds several videos. */
export type Found = ListVideo & { count?: number | null; first?: string | null };
export type FoundGroup = { title: string | null; found: Found[] };

const MOST_FOUND = 20;

/** Videos somebody has watched, the last one first. The words of `text` can be in the title or the name of the channel. */
const watchedVideos = (userId: string, text: string) => query<Found>(
  `SELECT 'youtube:' || video AS item, title, series AS by, NULL::int AS seconds FROM (
     SELECT DISTINCT ON (media_ref->>'youtube') media_ref->>'youtube' AS video, title, series, occurred_at FROM entries
     WHERE user_id = $1 AND status = 'logged' AND media_ref ? 'youtube' AND position(lower($2) IN lower(title || ' ' || COALESCE(series, ''))) > 0 ORDER BY media_ref->>'youtube', occurred_at DESC
   ) v ORDER BY occurred_at DESC LIMIT $3`, [userId, text, text ? MOST_FOUND : 12],
);

/** A server that is slow or down hides nothing else. */
const serverPlaylists = async (userId: string) => (await Promise.all((await listLibraries(userId)).map(async ({ id, name }) => {
  const lists = await openLibrary(userId, id).then(({ connection, library }) => library.playlists(connection)).catch((err: unknown) => { console.warn(`Playlists of ${name}: ${explainError(err)}`); return []; });
  return lists.map((l): Found => ({ item: playlistItem(id, l.id), title: l.title, by: name, seconds: null, count: l.count || null }));
}))).flat();

async function behindLink(link: string): Promise<FoundGroup[]> {
  const ids = youtubeIds(link);
  if (!ids?.video && !ids?.playlist) throw new InvalidInput("Paste a link to a YouTube video or\u00a0playlist.");
  const [video, list] = await Promise.all([
    ids.video ? lookupVideo(ids.video).catch(() => namedVideo(ids.video!)) : null,
    // For a video in a playlist, which is what the link is about, the rest is an offer.
    ids.playlist ? youtubeList(ids.playlist).catch((err: unknown) => { if (ids.video) return null; throw new InvalidInput(explainError(err).replace(/^[\w-]{10,64}: /, "")); }) : null,
  ]);
  if (ids.video && !video && !list) throw new InvalidInput("YouTube has no details for that video. It may be private or\u00a0removed.");
  return [{ title: null, found: [
    ...(video ? [{ item: youtubeItem(video.id), title: video.title, by: video.channel, seconds: video.seconds }] : []),
    ...(list ? [{ item: playlistItem(list.id), title: list.title, by: list.channel, seconds: null, count: list.videos.length, first: list.videos[0] ? youtubeItem(list.videos[0].id) : null }] : []),
  ] }];
}

/** What matches a title, what is behind a link, or without either what somebody may well want. */
export async function findToAdd(user: Pick<User, "id">, text: string): Promise<{ groups: FoundGroup[]; problem: string | null }> {
  const link = findLink(text);
  if (link) return { groups: await behindLink(link), problem: null };
  const [{ lists, videos }, elsewhere, watched] = await Promise.all([savedOf(user.id), serverPlaylists(user.id), watchedVideos(user.id, text)]);
  const matches = (f: Found) => `${f.title} ${f.by ?? ""}`.toLowerCase().includes(text.toLowerCase());
  const saved: Found[] = [...lists, ...videos].map((s) => ({ seconds: null, ...s })).filter(matches);
  const known = new Set(saved.map((s) => s.item));
  const rest = watched.filter((w) => !known.has(w.item));
  if (!text) return { groups: [{ title: "Saved", found: saved }, { title: "Playlists", found: elsewhere }, { title: "Watched recently", found: rest }].filter((g) => g.found.length), problem: null };
  const shelves = await browse(user.id, text);
  const groups = [
    ...shelves.map((s) => ({ title: s.name, found: s.items.map((i): Found => (i.kind === "show" ? { item: showItem(s.id, i.id), title: i.title, by: "Series", seconds: null, first: showItem(s.id, i.id) } : fromLibrary(s.id, i))).filter((f) => !known.has(f.item)) })),
    { title: "Playlists", found: elsewhere.filter(matches) },
    { title: "Saved", found: saved },
    { title: "YouTube", found: rest },
  ];
  return { groups: groups.filter((g) => g.found.length), problem: shelves.filter((s) => s.error).map((s) => `${s.name}: ${s.error}`).join(" ") || null };
}

/** What is in something that holds several, for somebody who wants only some of it. */
export const lookInside = async (userId: string, item: string): Promise<Block> => {
  if (!readItem(item)?.block) throw new InvalidInput("That is not a playlist.");
  return inside(userId, item).catch((err: unknown) => { throw new InvalidInput(explainError(err)); });
};
