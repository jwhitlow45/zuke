import type { ListVideo } from "./blocks";
import type { OpenPlaylist } from "./playlists";

/** How much of a video was watched, and how far somebody is in a playlist. No server code, so the browser can import it. */

/** From here on a video counts as watched. Few people sit through the credits. */
export const WATCHED_FROM = 0.8;

type Watched = OpenPlaylist["watched"];
type Video = Pick<ListVideo, "item" | "seconds">;
/** Up to 1. One whose length nobody knows is over once it began. */
export function shareOf(v: Video, watched: Watched): number {
  const { seconds = 0, marked } = watched[v.item] ?? {};
  return marked !== undefined ? 1 : v.seconds ? Math.min(1, seconds / v.seconds) : seconds ? 1 : 0;
}
export const isWatched = (v: Video, watched: Watched) => shareOf(v, watched) >= WATCHED_FROM;

/**
 * The one to go on with: what was watched last while it is not over, and
 * otherwise the one after it. Those that somebody marked as watched are passed
 * over, and after a mark so is everything that was watched, since a mark says
 * nothing about where somebody is. Of several marked at once the last counts.
 */
export function upNext(videos: ListVideo[], watched: Watched): ListVideo | undefined {
  const last = videos.reduce((best, v, i) => ((watched[v.item]?.at ?? -1) >= (watched[videos[best]?.item ?? ""]?.at ?? 0) ? i : best), -1);
  if (last < 0 || !isWatched(videos[last]!, watched)) return videos[last];
  const { at, marked } = watched[videos[last]!.item]!;
  const isOver = (v: ListVideo) => (marked === at ? isWatched(v, watched) : watched[v.item]?.marked !== undefined);
  return videos.slice(last + 1).find((v) => !isOver(v)) ?? videos[last + 1];
}
