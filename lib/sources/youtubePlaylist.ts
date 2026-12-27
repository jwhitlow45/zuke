import { judge, videoAlreadyLogged } from "../entries";
import { lookupPlaylist, lookupVideo, videoItem, youtubeIds } from "../youtube";
import { str, type PollResult, type Source } from "./types";

/**
 * Watches one YouTube playlist and logs whatever is added to it.
 *
 * YouTube gives no app access to watch history, but "Save to playlist" exists
 * in its phone and TV apps, which makes a playlist the closest thing to
 * automatic tracking on a phone.
 */

const MAX_LOOKUPS_PER_POLL = 10;

export const youtubePlaylist: Source = {
  intervalSeconds: 600,

  async test(c) {
    const id = youtubeIds(str(c.config, "url"))?.playlist;
    if (!id) throw new Error("Paste the link to a YouTube playlist.");
    const list = await lookupPlaylist(id);
    return { message: `Found "${list.title}" with ${list.videos.length} videos. Videos you add from now on are logged at full length.` };
  },

  async poll(c, context) {
    const id = youtubeIds(str(c.config, "url"))?.playlist;
    if (!id) throw new Error("The playlist link is not valid.");
    const list = await lookupPlaylist(id, { maxAge: 0 });
    // Missing for connections from before it was kept, which have only ever followed one playlist as far as Zuke knows.
    const sameList = c.state.playlist === undefined || c.state.playlist === id;
    const seen = Array.isArray(c.state.seen) && sameList ? new Set(c.state.seen as string[]) : null;
    // The first look only notes what is already there.
    if (!seen) return { name: list.title, state: { playlist: id, seen: list.videos.map((v) => v.id) } };

    const entries: NonNullable<PollResult["entries"]> = [];
    let lookups = 0;
    for (const { id: videoId } of list.videos.filter((v) => !seen.has(v.id))) {
      if (lookups >= MAX_LOOKUPS_PER_POLL) break;
      const video = await lookupVideo(videoId);
      // A live stream has no length until it ends. Not counted as a lookup, or a few that never end would keep the rest waiting.
      if (video && !video.seconds) continue;
      lookups++;
      seen.add(videoId);
      const now = new Date();
      if (!video || (await videoAlreadyLogged(c.user_id, videoId, now))) continue;
      entries.push({
        onDuplicate: "ignore",
        entry: {
          ...judge(videoItem(video), context),
          source: "youtube-playlist",
          occurred_at: now,
          seconds: video.seconds,
          estimated: true,
          connection_id: c.id,
          external_id: `youtube-playlist:${c.id}:${videoId}`,
        },
      });
    }
    return { name: list.title, entries, state: { playlist: id, seen: [...seen] } };
  },
};
