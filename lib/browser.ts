import type { User } from "./auth";
import { countViewing, InvalidInput, judge, languageContext, LIMITS, webUrl, type Observed } from "./entries";
import { languageOfScript, normalizeLanguage } from "./languages";
import { lookupVideo, videoItem, youtubeIds } from "./youtube";

/**
 * Time watched on other sites, reported by the browser extension.
 *
 * The extension only counts and describes the page. Everything about languages
 * and names is decided here, because somebody would have to install the
 * extension again to get a change to it.
 */

/** `spoken` is for sites with nearly everything in one language. `made` is only a hint, for sites that also offer dubs. */
type Site = { name: string; spoken?: string; made?: string };
const SITES: Record<string, Site> = {
  // Before youtube.com, which it also ends with.
  "music.youtube.com": { name: "YouTube Music" },
  "youtube.com": { name: "YouTube" },
  "netflix.com": { name: "Netflix" },
  "crunchyroll.com": { name: "Crunchyroll", made: "ja" },
  "hidive.com": { name: "HIDIVE", made: "ja" },
  "disneyplus.com": { name: "Disney+" },
  "primevideo.com": { name: "Prime Video" },
  "viki.com": { name: "Viki" },
  "tver.jp": { name: "TVer", spoken: "ja" },
  "nicovideo.jp": { name: "Niconico", spoken: "ja" },
  "abema.tv": { name: "ABEMA", spoken: "ja" },
  "unext.jp": { name: "U-NEXT", made: "ja" },
};

export function siteOf(address: string): Site {
  const host = new URL(address).hostname.replace(/^www\./, "");
  const known = Object.keys(SITES).find((s) => host === s || host.endsWith(`.${s}`));
  return known ? SITES[known]! : { name: host };
}

const string = (value: unknown) => (typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, LIMITS.title) || null : null);

/** "Watch The Cafe | Season 1 - TVer" with the name of the site taken off. */
export function withoutSite(title: string, site: string): string {
  const plain = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
  const parts = title.split(/\s+[-|–—・:]\s+|\s*[|｜]\s*/);
  const brand = plain(site.split(".")[0]!);
  while (parts.length > 1 && plain(parts.at(-1)!).includes(brand)) parts.pop();
  // Keeps the title's own separators between the parts that stay.
  const end = title.lastIndexOf(parts.at(-1)!) + parts.at(-1)!.length;
  return title.slice(0, end).replace(new RegExp(`\\s+on ${site.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, "i"), "").replace(/^watch\s+(?=\S)/i, "").trim() || title;
}

export type Watched = { tracked: boolean; title: string | null; reason?: string };

export async function recordBrowsing(user: User, input: Record<string, unknown>): Promise<Watched> {
  const session = String(input.session ?? "");
  if (!/^[a-z0-9-]{8,64}$/i.test(session)) throw new InvalidInput("Missing session.");
  const started = new Date(Number(input.started));
  const elapsed = (Date.now() - started.getTime()) / 1000;
  // Reports wait in the browser while Zuke cannot be reached, so an old one is fine.
  if (!(elapsed >= -60 && elapsed < 30 * 86_400)) throw new InvalidInput("Bad start time.");
  const seconds = Math.min(Math.max(0, Number(input.seconds) || 0), elapsed + 5);
  const url = webUrl(input.url);
  if (!url) throw new InvalidInput("Missing address.");

  const observed = await describe(url, input);
  if (!observed) return { tracked: false, title: null, reason: "This video could not be read." };
  // Asking about every video that says nothing would drown the questions worth asking.
  if (observed.mediaRef.youtube && !observed.tracks[0]!.language && !observed.originalLanguage) return { tracked: false, title: observed.title, reason: "The language of this video is unknown, so it is not counted." };
  const verdict = judge(observed, await languageContext(user.id, null));
  if (verdict.status === "skipped") return { tracked: false, title: observed.title, reason: verdict.language_reason ?? undefined };
  if (seconds >= 30) {
    const { tracked, reason } = await countViewing(user, { ...verdict, category: observed.category, title: observed.title, source: "browser", occurred_at: started, seconds, external_id: `browser:${session}` });
    return { tracked, title: observed.title, reason };
  }
  return { tracked: true, title: observed.title, reason: verdict.status === "review" ? "Zuke is not sure about the language. Answer once in History." : undefined };
}

async function describe(url: string, input: Record<string, unknown>): Promise<Observed | null> {
  const playing = (input.playing ?? {}) as { title?: unknown; series?: unknown; audio?: { language?: unknown; name?: unknown } | null; subtitles?: unknown };
  const audio = { language: string(playing.audio?.language), title: string(playing.audio?.name), selected: true };
  const subtitleLanguage = playing.subtitles === "none" ? "none" : normalizeLanguage(string(playing.subtitles));
  const category = input.kind === "audio" || new URL(url).hostname === "music.youtube.com" ? "listening" : "watching";

  const site = siteOf(url);
  const id = youtubeIds(url)?.video;
  if (id) {
    const video = await lookupVideo(id);
    if (!video) return null;
    const item = videoItem(video, subtitleLanguage);
    return { ...item, category, library: site.name, tracks: audio.language ? [audio] : item.tracks };
  }

  const page = string(input.page);
  const title = string(playing.title) ?? string(input.session_title) ?? string(input.heading) ?? (page && withoutSite(page, site.name)) ?? site.name;
  const series = [string(playing.series), string(input.show), string(input.session_album), string(input.session_artist)].find((s) => s && s !== title && s !== site.name) ?? null;
  return {
    category, title, series, library: site.name, url, subtitleLanguage, mediaRef: {},
    originalLanguage: site.made ?? languageOfScript(title) ?? languageOfScript(series) ?? languageOfScript(page),
    tracks: [audio.language ? audio : { language: site.spoken ?? null, title: null, selected: true }],
  };
}
