import type { User } from "./auth";
import { answeredSubtitles, countViewing, InvalidInput, languageContext, readSubtitlesOn, type Counted } from "./entries";
import { languageName, normalizeLanguage } from "./languages";
import { recordPlayback, type Report } from "./media";
import { explainError } from "./net";
import { isKept } from "./saved";
import { lookupPlaying, lookupVideo, namedVideo, videoUrl, YoutubeRefused, type Video } from "./youtube";

/**
 * Time watched inside Zuke's own player.
 *
 * The page reports a running total every few seconds, so a lost message costs
 * nothing: the next one carries the full amount.
 */
export async function recordWatching(user: User, input: Record<string, unknown>): Promise<Counted> {
  const report = readReport(input);
  return input.connection ? recordPlayback(user, report, input) : recordYouTube(user, report, input);
}

/** What a page says about the time spent on it. Also for a book, which is read and not watched. */
export function readReport(input: Record<string, unknown>): Report {
  const session = String(input.session ?? "");
  if (!/^[a-z0-9-]{8,64}$/i.test(session)) throw new InvalidInput("Missing session.");
  const started = new Date(Number(input.started));
  const elapsed = (Date.now() - started.getTime()) / 1000;
  // Days, because a page that could not reach the server keeps its total until it can.
  if (!(elapsed >= -60 && elapsed < 7 * 86_400)) throw new InvalidInput("Bad start time.");
  // A page cannot have played for longer than it has been open.
  return { session, started, seconds: Math.min(Math.max(0, Number(input.seconds) || 0), elapsed + 5) };
}

/** What is known about a video that plays in Zuke. Its name is enough to count the time by. */
const playing = (id: string): Promise<Video | null> => lookupPlaying(id).catch((err: unknown) => {
  if (!(err instanceof YoutubeRefused)) throw err;
  return namedVideo(id);
});

/** What a page needs to play a video from YouTube. */
export type Playable = {
  id: string; title: string; channel: string; seconds: number;
  /** What its transcript is asked for in. */
  language: string;
  /** Filed under music, so that its transcript can be the words of a song. */
  music: boolean;
  /** Whether time spent on it counts. */
  tracked: boolean;
  /** Whether somebody keeps it, by itself or in a playlist. */
  kept: boolean;
};

/** `refused` is when YouTube did not say everything, so that asking again can work. */
export async function openVideo(user: User, id: string): Promise<{ video: Playable | null; refused: boolean }> {
  let refused = false;
  const video = await lookupVideo(id).catch((err: unknown) => {
    console.warn(`YouTube video ${id}: ${explainError(err)}`);
    refused = true;
    return namedVideo(id).catch(() => null);
  });
  if (!video) return { video, refused };
  const languages = user.languages.map((l) => l.language);
  const language = video.language ?? video.likelyLanguage ?? languages[0]!;
  const { title, channel, seconds, music = false } = video;
  return { video: { id, title, channel, seconds, language, music, tracked: languages.includes(language), kept: await isKept(user.id, `youtube:${id}`) }, refused };
}

async function recordYouTube(user: User, { session, started, seconds }: Report, input: Record<string, unknown>): Promise<Counted> {
  const id = String(input.video ?? "");
  const video = await playing(id);
  if (!video) throw new InvalidInput("That video could not be read.");
  if (seconds < 30) return { tracked: true };

  const { targets, subtitles: answers } = await languageContext(user.id, null);
  const chosen = normalizeLanguage(typeof input.language === "string" ? input.language : null);
  const language = video.language ?? chosen ?? video.likelyLanguage;
  if (!language || !targets.includes(language)) {
    return { tracked: false, reason: language ? `This video is in ${languageName(language)}, so it is not counted.` : "The language of this video is unknown, so it is not counted." };
  }
  // Missing while the page does not have the transcript, or could not get it.
  const subtitles = readSubtitlesOn(input.subtitles) ?? answeredSubtitles(answers, { series: video.channel, title: video.title });
  return countViewing(user, {
    status: "logged", language, language_reason: video.language ? `The video is spoken in ${languageName(language)}.` : "Watched in Zuke.",
    category: "watching", title: video.title, series: video.channel, source: "player", url: videoUrl(video.id), occurred_at: started, seconds,
    subtitle_language: subtitles, asks_subtitles: subtitles === null, media_ref: { youtube: video.id }, external_id: `player:${video.id}:${session}`,
  });
}
