import type { User } from "./auth";
import { answeredSubtitles, countViewing, InvalidInput, languageContext, readReport, readSubtitlesOn, type Counted, type Report } from "./entries";
import { youtubeItem } from "./items";
import { languageName, normalizeLanguage } from "./languages";
import { recordPlayback } from "./media";
import { explainError } from "./net";
import { isKept } from "./saved";
import { knownVideo, lookupOpened, lookupPlaying, lookupVideo, namedVideo, videoUrl, YoutubeRefused, type Video } from "./youtube";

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
  /** Only its name is sure, and the page has yet to ask for the rest. */
  guessed?: boolean;
};

async function playable(user: User, { id, title, channel, seconds, music = false, ...of }: Video): Promise<Playable> {
  const languages = user.languages.map((l) => l.language);
  const language = of.language ?? of.likelyLanguage ?? languages[0]!;
  return { id, title, channel, seconds, language, music, tracked: languages.includes(language), kept: await isKept(user.id, youtubeItem(id)) };
}

/**
 * What a page can show at once. A video that is new here has only its name then,
 * and the rest comes with its transcript (`aboutVideo`). `refused` is when
 * YouTube did not answer at all, so that asking again can work.
 */
export async function openVideo(user: User, id: string): Promise<{ video: Playable | null; refused: boolean }> {
  const before = await knownVideo(id), name = before ? null : await namedVideo(id).catch(() => null);
  if (name) return { video: { ...(await playable(user, name)), guessed: true }, refused: false };
  let refused = false;
  // It is private, gone, or not to be shown on other sites, and its own page says which.
  const video = before ? before.answer : await lookupVideo(id).catch((err: unknown) => {
    console.warn(`YouTube video ${id}: ${explainError(err)}`);
    refused = true;
    return null;
  });
  return { video: video && (await playable(user, video)), refused };
}

/** All there is to know about a video that is open, or about to be. Takes seconds for one that is new here. */
export async function aboutVideo(user: User, id: string): Promise<{ video: Playable | null }> {
  const video = await lookupOpened(id).catch((err: unknown) => {
    console.warn(`YouTube video ${id}: ${explainError(err)}`);
    return namedVideo(id).catch(() => null);
  });
  return { video: video && (await playable(user, video)) };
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
