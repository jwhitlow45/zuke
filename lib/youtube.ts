import { execFile } from "node:child_process";
import { promisify } from "node:util";
import type { Observed } from "./entries";
import { languageOfScript, normalizeLanguage } from "./languages";
import { VIDEO_ID, youtubeIds } from "./youtubeIds";

export { youtubeIds };

/** What can be learned about a YouTube video without an account or an API key. */

const run = promisify(execFile);

export type Video = {
  id: string;
  title: string;
  channel: string;
  seconds: number;
  /** Spoken language, when YouTube knows it. */
  language: string | null;
  /** A weaker guess, used only to decide whether to ask the user. */
  likelyLanguage: string | null;
};

type CaptionTrack = { languageCode: string; kind?: string };
type PlayerResponse = {
  videoDetails?: { videoId: string; title: string; author: string; lengthSeconds: string };
  playabilityStatus?: { status?: string; reason?: string };
  captions?: { playerCaptionsTracklistRenderer?: { captionTracks?: CaptionTrack[] } };
  /** Names the audio of videos that come in several languages, such as "en-US.4". The number says how it was made. */
  streamingData?: { adaptiveFormats?: { audioTrack?: { id?: string } }[] };
};

const ORIGINAL_AUDIO = ".4";

/**
 * YouTube never states the spoken language on the page, but it does transcribe
 * most videos, and the automatic caption track is in whatever language it
 * heard. That beats the uploader's own language setting, which is usually blank.
 * A dubbed video has one for every dub, so there the audio itself has to say
 * which one is the original.
 */
export function readPlayerResponse(html: string): Video | null {
  const match = /ytInitialPlayerResponse\s*=\s*(\{.*?\});(?:var|<\/script>)/s.exec(html);
  if (!match) return null;
  const player = JSON.parse(match[1]!) as PlayerResponse;
  const details = player.videoDetails;
  if (!details) return null;
  const captions = player.captions?.playerCaptionsTracklistRenderer?.captionTracks ?? [];
  const automatic = captions.filter((c) => c.kind === "asr");
  const original = player.streamingData?.adaptiveFormats?.find((f) => f.audioTrack?.id?.endsWith(ORIGINAL_AUDIO))?.audioTrack?.id;
  const heard = normalizeLanguage(original ? original.slice(0, -ORIGINAL_AUDIO.length) : automatic.length === 1 ? automatic[0]!.languageCode : null);
  const written = [...new Set(captions.filter((c) => c.kind !== "asr").map((c) => normalizeLanguage(c.languageCode)))];
  const script = languageOfScript(details.title) ?? languageOfScript(details.author);
  // An uploader who writes their own captions gets no automatic track. One
  // caption language that matches the title's script is as good as being told.
  const agreed = written.length === 1 && written[0] === script ? script : null;
  return {
    id: details.videoId,
    title: details.title,
    channel: details.author,
    seconds: Number(details.lengthSeconds) || 0,
    language: heard ?? agreed,
    likelyLanguage: script ?? (written.length === 1 ? written[0]! : null),
  };
}

type ApiVideo = { snippet: { title: string; channelTitle: string; defaultAudioLanguage?: string }; contentDetails: { duration?: string } };

export function isoDurationSeconds(value: string | undefined): number {
  const m = /^P(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/.exec(value ?? "");
  return m ? Number(m[1] ?? 0) * 86400 + Number(m[2] ?? 0) * 3600 + Number(m[3] ?? 0) * 60 + Number(m[4] ?? 0) : 0;
}

/** The official API, used only when a key is configured and the page did not work. */
async function viaApi(id: string): Promise<Video | null> {
  const key = process.env.YOUTUBE_API_KEY;
  if (!key) return null;
  const url = `https://www.googleapis.com/youtube/v3/videos?part=snippet,contentDetails&id=${id}&key=${encodeURIComponent(key)}`;
  const res = await fetch(url, { signal: AbortSignal.timeout(10_000) });
  if (!res.ok) return null;
  const item = ((await res.json()) as { items?: ApiVideo[] }).items?.[0];
  if (!item) return null;
  return {
    id,
    title: item.snippet.title,
    channel: item.snippet.channelTitle,
    seconds: isoDurationSeconds(item.contentDetails.duration),
    language: normalizeLanguage(item.snippet.defaultAudioLanguage),
    likelyLanguage: languageOfScript(item.snippet.title) ?? languageOfScript(item.snippet.channelTitle),
  };
}

// A TV reports the same video every few seconds, so remember recent answers.
const recent = new Map<string, Video>();

export async function lookupVideo(id: string): Promise<Video | null> {
  if (!VIDEO_ID.test(id)) return null;
  const known = recent.get(id);
  if (known) return known;
  let video: Video | null = null;
  try {
    const res = await fetch(`https://www.youtube.com/watch?v=${id}`, {
      // The cookie answers the consent page shown in Europe.
      headers: { "Accept-Language": "en", Cookie: "SOCS=CAI" },
      signal: AbortSignal.timeout(15_000),
    });
    if (res.ok) video = readPlayerResponse(await res.text());
  } catch (err) {
    if (!process.env.YOUTUBE_API_KEY) throw err;
  }
  video ??= await viaApi(id);
  if (video) {
    if (recent.size > 500) recent.delete(recent.keys().next().value!);
    recent.set(id, video);
  }
  return video;
}

export const videoUrl = (id: string) => `https://www.youtube.com/watch?v=${id}`;

export function videoItem(video: Video, subtitleLanguage: string | null = null): Observed {
  return {
    category: "watching",
    title: video.title,
    series: video.channel,
    library: null,
    url: videoUrl(video.id),
    tracks: [{ language: video.language, title: null, selected: true }],
    originalLanguage: video.likelyLanguage,
    subtitleLanguage,
    mediaRef: { youtube: video.id },
  };
}

export type Playlist = { id: string; title: string; videos: { id: string; title: string; seconds: number | null }[] };

/** Lists a public or unlisted playlist. yt-dlp needs no API key and is in the Docker image. */
export async function lookupPlaylist(id: string): Promise<Playlist> {
  const out = await ytDlp(["--flat-playlist", "-J", "--", `https://www.youtube.com/playlist?list=${id}`]);
  const list = JSON.parse(out) as { title?: string; entries?: { id: string; title?: string; duration?: number }[] };
  return {
    id,
    title: list.title ?? "Playlist",
    videos: (list.entries ?? []).filter((e) => VIDEO_ID.test(e.id)).map((e) => ({ id: e.id, title: e.title ?? "Untitled", seconds: e.duration ?? null })),
  };
}

export async function ytDlp(args: string[]): Promise<string> {
  try {
    const { stdout } = await run("yt-dlp", ["--no-warnings", "--ignore-config", "--no-cache-dir", "--socket-timeout", "15", ...args], {
      timeout: 60_000,
      maxBuffer: 64 * 1024 * 1024,
    });
    return stdout;
  } catch (err) {
    const e = err as { code?: string | number; stderr?: string; killed?: boolean };
    if (e.code === "ENOENT") throw new Error("yt-dlp is not installed here. It is included in the Docker image.");
    if (e.killed) throw new Error("That site took too long to answer.");
    const line = e.stderr?.split("\n").find((l) => l.startsWith("ERROR:"))?.replace(/^ERROR:\s*(\[[^\]]+\]\s*)?/, "");
    throw new Error(line?.slice(0, 300) || "That link could not be read.");
  }
}
