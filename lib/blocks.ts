import { InvalidInput } from "./entries";
import { openLibrary } from "./media";
import { mediaItem, readItem, youtubeItem } from "./items";
import type { LibraryItem } from "./sources/types";
import { LIST_MS, lookupPlaylist, type Playlist } from "./youtube";
import { PLAYLIST_ID } from "./youtubeIds";

/** What is in a playlist or a show, wherever it is. */

/** `item` is its name, as in lib/items.ts, and `by` is the channel or the show. */
export type ListVideo = { item: string; title: string; by: string | null; seconds: number | null };
/** Several videos that belong together somewhere else: a playlist from there, or a show. */
export type Block = { title: string | null; by: string | null; videos: ListVideo[] };

export const fromYouTube = (v: Playlist["videos"][number]): ListVideo => ({ item: youtubeItem(v.id), title: v.title, by: v.channel, seconds: v.seconds });
export const fromLibrary = (connection: string, i: LibraryItem): ListVideo => ({ item: mediaItem(connection, i.id), title: i.title, by: i.series, seconds: i.seconds && Math.round(i.seconds) });

/** A channel's uploads can be thousands, and each hundred is another question to YouTube. */
const MOST = 1000;
/** Titles YouTube gives to what nobody else can watch. */
const GONE = new Set(["[Private video]", "[Deleted video]"]);

/** Opening one of its videos asks about the playlist again, moments after the playlist itself was open. */
const FRESH_MS = 5 * 60_000, KEPT = 100;
const answers = new Map<string, { answer: Promise<unknown>; until: number }>();

function once<T>(key: string, ask: () => Promise<T>): Promise<T> {
  const known = answers.get(key);
  if (known && known.until > Date.now()) return known.answer as Promise<T>;
  const answer = ask(), asked = { answer, until: Date.now() + FRESH_MS };
  answers.delete(key);
  if (answers.size >= KEPT) answers.delete(answers.keys().next().value!);
  answers.set(key, asked);
  answer.catch(() => { if (answers.get(key) === asked) answers.delete(key); });
  return answer;
}

/** Going on from a video that is in there twice would lead back to the first, over and over. */
export function eachOnce<T>(videos: T[], name: (video: T) => string): T[] {
  const seen = new Set<string>();
  return videos.filter((v) => !seen.has(name(v)) && seen.add(name(v)));
}

export async function youtubeList(id: string): Promise<Playlist> {
  if (!PLAYLIST_ID.test(id)) throw new InvalidInput("That is not a playlist.");
  const found = await lookupPlaylist(id, { most: MOST, maxAge: LIST_MS });
  return { ...found, videos: eachOnce(found.videos.filter((v) => !GONE.has(v.title)), (v) => v.id) };
}

/** What is in one now. Fails when its platform does not say. */
export async function inside(userId: string, item: string): Promise<Block> {
  const { block, kind, connection, id } = readItem(item) ?? {};
  if (!block || !connection || !id) {
    const { title, channel, videos } = await youtubeList(block && id ? id : "");
    return { title, by: channel, videos: videos.map(fromYouTube) };
  }
  // First, because only this knows whose server it is.
  const { connection: server, library } = await openLibrary(userId, connection);
  const items = await once(item, () => (kind === "show" ? library.episodes(server, id) : library.playlist(server, id)));
  const videos = eachOnce(items.filter((i) => i.kind === "video").slice(0, MOST).map((i) => fromLibrary(connection, i)), (v) => v.item);
  return kind === "show" ? { title: items[0]?.series ?? null, by: server.name, videos } : { title: null, by: server.name, videos };
}
