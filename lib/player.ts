import type { User } from "./auth";
import { transaction } from "./db";
import { insertEntry, InvalidInput, languageContext } from "./entries";
import { languageName, normalizeLanguage } from "./languages";
import { recordPlayback, type Report } from "./media";
import { lookupVideo, videoUrl } from "./youtube";

/**
 * Time watched inside Zuke's own player.
 *
 * The page reports a running total every few seconds, so a lost message costs
 * nothing: the next one carries the full amount.
 */
export async function recordWatching(user: User, input: Record<string, unknown>): Promise<{ tracked: boolean; reason?: string }> {
  const session = String(input.session ?? "");
  if (!/^[a-z0-9-]{8,64}$/i.test(session)) throw new InvalidInput("Missing session.");
  const started = new Date(Number(input.started));
  const elapsed = (Date.now() - started.getTime()) / 1000;
  if (!(elapsed >= -60 && elapsed < 86_400)) throw new InvalidInput("Bad start time.");
  // A page cannot have played for longer than it has been open.
  const seconds = Math.min(Math.max(0, Number(input.seconds) || 0), elapsed + 5);
  const report = { session, started, seconds };
  return input.connection ? recordPlayback(user, report, input) : recordYouTube(user, report, input);
}

async function recordYouTube(user: User, { session, started, seconds }: Report, input: Record<string, unknown>) {
  const video = await lookupVideo(String(input.video ?? ""));
  if (!video) throw new InvalidInput("That video could not be read.");
  if (seconds < 30) return { tracked: true };

  const { targets } = await languageContext(user.id, null);
  const chosen = normalizeLanguage(typeof input.language === "string" ? input.language : null);
  const language = video.language ?? chosen ?? video.likelyLanguage;
  if (!language || !targets.includes(language)) {
    return { tracked: false, reason: language ? `This video is in ${languageName(language)}, so it is not counted.` : "The language of this video is unknown, so it is not counted." };
  }
  await transaction((db) =>
    insertEntry(
      db,
      user.id,
      {
        status: "logged", language, language_reason: video.language ? `The video is spoken in ${languageName(language)}.` : "You watched it in Zuke.",
        category: "watching", title: video.title, series: video.channel, source: "player", url: videoUrl(video.id), occurred_at: started, seconds,
        subtitle_language: input.subtitles === "none" ? "none" : language, media_ref: { youtube: video.id }, external_id: `player:${video.id}:${session}`,
      },
      "set",
    ),
  );
  return { tracked: true };
}
