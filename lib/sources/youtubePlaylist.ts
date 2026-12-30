import { judge, lastLogged, videoAlreadyLogged, type Entry } from "../entries";
import { between } from "../shuffle";
import { lookupPlaylist, lookupVideo, videoItem, youtubeIds, type Video } from "../youtube";
import { str, type PollResult, type Source } from "./types";

/**
 * Watches one YouTube playlist and logs whatever is added to it.
 *
 * YouTube gives no app access to watch history, but "Save to playlist" exists
 * in its phone and TV apps, which makes a playlist the closest thing to
 * automatic tracking on a phone.
 */

const MAX_LOOKUPS_PER_POLL = 10;
/** More than this many at once is a playlist that was sorted, or that YouTube left out for a while, rather than somebody watching all of them again. */
const MOST_AGAIN = 3;
/** In seconds. */
const SAME_VIEWING = 12 * 3600, HOUR = 3600;

/**
 * In seconds. Looking at a playlist takes a few requests each time, and at an
 * even pace all day they would be nearly all that YouTube hears from a server,
 * which it then takes for a bot. Somebody who saved a video tends to save more.
 */
const BUSY = [600, 1200] as const, QUIET = [2100, HOUR] as const, BUSY_FOR = 2 * HOUR;
/** Longer than this can be cut short by somebody who opens Zuke to see what was logged. */
export const SOON = 900;
export const soon = () => Math.round(between(600, SOON));

/** When it is looked at next. `added` is when something new was last found in it. */
function next(added: unknown) {
  const busy = typeof added === "string" && Date.now() - Date.parse(added) < BUSY_FOR * 1000;
  const [least, most] = busy ? BUSY : QUIET;
  return { wait: Math.round(between(least, most)) };
}

/**
 * Which of the videos in a playlist were taken out and saved again, which is how
 * somebody says that they watched one again. One that was away for a look and is
 * back is easy to tell. One that came back between two looks has only moved to
 * the end, past others that kept their order. That is where YouTube adds what is
 * saved, or at the start (`top`) of a playlist that is set to it.
 */
export function savedAgain(before: string[], now: string[], seen: Set<string>, top = false): string[] {
  const back = now.filter((id) => seen.has(id) && !before.includes(id));
  const was = before.filter((id) => now.includes(id)), is = now.filter((id) => before.includes(id));
  let moved: string[] = [];
  for (let n = 1; n <= MOST_AGAIN && n * 2 <= is.length && was.join() !== is.join(); n++) {
    const ends = top ? is.slice(0, n) : is.slice(-n);
    if (was.filter((id) => !ends.includes(id)).join() !== is.filter((id) => !ends.includes(id)).join()) continue;
    moved = ends;
    break;
  }
  const again = [...back, ...moved];
  return again.length > MOST_AGAIN ? [] : again;
}

export const youtubePlaylist: Source = {
  intervalSeconds: 600,
  wait: ({ wait }, failed) => Math.min(HOUR, (Number(wait) || 600) * 2 ** failed),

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
    const now = [...new Set(list.videos.map((v) => v.id))];
    if (!seen) return { name: list.title, state: { playlist: id, seen: now, order: now, ...next(null) } };
    // Missing for connections from before it was kept, whose next look starts from what is there now.
    const order = Array.isArray(c.state.order) && sameList ? (c.state.order as string[]) : null;
    // YouTube sometimes answers with an empty list. Everything in it would be back at the next look.
    if (order?.length && now.length === 0) return { name: list.title, state: next(c.state.added) };
    // A new one shows where this playlist puts what is saved to it.
    const top = now.some((v) => seen.has(v)) && now.some((v) => !seen.has(v)) ? !seen.has(now[0]!) && seen.has(now.at(-1)!) : c.state.top === true;
    const again = order ? savedAgain(order, now, seen, top) : [];

    const entries: NonNullable<PollResult["entries"]> = [];
    let lookups = 0;
    const log = (video: Video, key: string, last?: Entry | null) => entries.push({
      onDuplicate: "ignore",
      entry: {
        ...judge(videoItem(video), context),
        // What somebody answered or corrected the last time holds for this time.
        ...(last && { status: last.status, language: last.language, language_reason: last.language_reason, dub: last.dub, category: last.category, title: last.title, series: last.series, subtitle_language: last.subtitle_language, asks_subtitles: last.asks_subtitles }),
        source: "youtube-playlist",
        occurred_at: new Date(),
        seconds: video.seconds,
        estimated: true,
        connection_id: c.id,
        external_id: `youtube-playlist:${c.id}:${key}`,
      },
    });
    for (const videoId of again) {
      const last = await lastLogged(c.user_id, videoId), listed = list.videos.find((v) => v.id === videoId)!;
      // The log and the playlist say all there is to know about one that was logged before, which spares YouTube a question.
      const video = last && listed.seconds ? { id: videoId, title: listed.title, channel: listed.channel ?? "", seconds: listed.seconds, language: null, likelyLanguage: null } : await lookupVideo(videoId);
      if (!video?.seconds || last?.status === "skipped") continue;
      const since = last ? (Date.now() - last.occurred_at.getTime()) / 1000 : Infinity;
      // Nobody has seen it twice in less time than it takes. Another source that has it from today was there for the same viewing.
      if (since < video.seconds || (last?.source !== "youtube-playlist" && since < SAME_VIEWING)) continue;
      log(video, `${videoId}:${new Date().toISOString()}`, last);
    }
    for (const videoId of now.filter((v) => !seen.has(v))) {
      if (lookups >= MAX_LOOKUPS_PER_POLL) break;
      const video = await lookupVideo(videoId);
      // A live stream has no length until it ends. Not counted as a lookup, or a few that never end would keep the rest waiting.
      if (video && !video.seconds) continue;
      lookups++;
      seen.add(videoId);
      if (!video || (await videoAlreadyLogged(c.user_id, videoId, new Date()))) continue;
      log(video, videoId);
    }
    const added = entries.length ? new Date().toISOString() : c.state.added;
    return { name: list.title, entries, state: { playlist: id, seen: [...seen], order: now, top, added, ...next(added) } };
  },
};
