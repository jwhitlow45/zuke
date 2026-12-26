import type { Category } from "./categories";
import { InvalidInput } from "./entries";
import { guessOriginalLanguage, languageOfScript, normalizeLanguage } from "./languages";
import { requestBytes, type RequestOptions } from "./net";
import { knownSite, siteAt } from "./places";
import { isoDurationSeconds, lookupPlaylist, lookupVideo, youtubeIds, ytDlp } from "./youtube";
import { findLink } from "./youtubeIds";

/** Turns a pasted link into a filled in log form. */

export type LinkInfo = {
  kind: "single" | "episodes" | "choices" | "playlist";
  url: string;
  source: string;
  /** Where it is watched, or null for a page that only describes it. */
  site: string | null;
  category: Category;
  title: string;
  series: string | null;
  seconds: number | null;
  language: string | null;
  mediaRef: Record<string, string>;
  /** For a whole show: how many episodes there are, each `seconds` long. */
  episodes?: number | null;
  /** For a feed or a playlist: what is in it. */
  choices?: { title: string; seconds: number | null; url: string | null }[];
  playlistId?: string;
  note?: string;
};

const getJson = async <T>(url: string, init?: RequestInit): Promise<T> => {
  const res = await fetch(url, { ...init, signal: AbortSignal.timeout(15_000) });
  if (!res.ok) throw new InvalidInput(`${new URL(url).hostname} answered with status ${res.status}.`);
  return (await res.json()) as T;
};

/** Not every page is in UTF-8. Aozora Bunko and other old Japanese sites write in Shift_JIS, and say so. */
async function getText(address: string, options: RequestOptions): Promise<string> {
  const { bytes, headers } = await requestBytes(address, options);
  const start = bytes.subarray(0, 2048).toString("latin1");
  const named = /charset=["']?([\w-]+)/i.exec(headers["content-type"] ?? "")?.[1] ?? /^\s*<\?xml[^>]+encoding=["']([\w-]+)/i.exec(start)?.[1] ?? /<meta[^>]+charset=["']?([\w-]+)/i.exec(start)?.[1];
  try {
    return new TextDecoder(named).decode(bytes);
  } catch {
    return bytes.toString("utf8");
  }
}

/**
 * Sites handed to yt-dlp. A fixed list, because yt-dlp fetches whatever it is
 * given and follows redirects itself, which would get around lib/net.ts.
 */
const YTDLP_HOSTS = [
  "nicovideo.jp", "nico.ms", "twitch.tv", "tver.jp", "abema.tv", "vimeo.com", "dailymotion.com", "bilibili.com", "nhk.or.jp",
  "nhk.jp", "soundcloud.com", "tiktok.com", "viki.com", "tv.naver.com", "chzzk.naver.com", "rtve.es", "arte.tv", "ardmediathek.de", "zdf.de", "france.tv", "raiplay.it",
];
const onHost = (host: string, domain: string) => host === domain || host.endsWith(`.${domain}`);

async function fromYoutube(address: string, ids: { video: string | null; playlist: string | null }): Promise<Described> {
  if (ids.video) {
    const video = await lookupVideo(ids.video);
    if (!video) throw new InvalidInput("YouTube has no details for that video. It may be private or removed.");
    return {
      kind: "single", url: `https://www.youtube.com/watch?v=${video.id}`, source: "link", category: "watching", title: video.title,
      series: video.channel, seconds: video.seconds || null, language: video.language ?? video.likelyLanguage, mediaRef: { youtube: video.id },
    };
  }
  if (ids.playlist) {
    const list = await lookupPlaylist(ids.playlist);
    return {
      kind: "playlist", url: address, source: "link", category: "watching", title: list.title, series: null, language: null, mediaRef: {},
      playlistId: list.id, seconds: list.videos.reduce((sum, v) => sum + (v.seconds ?? 0), 0),
      choices: list.videos.map((v) => ({ title: v.title, seconds: v.seconds, url: `https://www.youtube.com/watch?v=${v.id}` })),
    };
  }
  throw new InvalidInput("Paste a link to a video or a playlist.");
}

async function fromAnilist(address: string, id: string, mal: boolean): Promise<Described> {
  type Reply = { data?: { Media?: { id: number; title: { native?: string; english?: string; romaji?: string }; episodes?: number; duration?: number; countryOfOrigin?: string } } };
  const reply = await getJson<Reply>("https://graphql.anilist.co", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      query: `query($id:Int){Media(${mal ? "idMal" : "id"}:$id,type:ANIME){id title{romaji native english} episodes duration countryOfOrigin}}`,
      variables: { id: Number(id) },
    }),
  });
  const media = reply.data?.Media;
  if (!media) throw new InvalidInput("AniList does not know that show.");
  const title = media.title.english || media.title.romaji || media.title.native || "Untitled";
  return {
    kind: "episodes", url: address, source: "anilist", category: "watching", title, series: title,
    seconds: media.duration ? media.duration * 60 : null, episodes: media.episodes ?? null,
    language: guessOriginalLanguage({ countries: media.countryOfOrigin ? [media.countryOfOrigin] : [] }), mediaRef: { anilist: String(media.id) },
  };
}

async function fromTmdb(address: string, kind: string, id: string): Promise<Described> {
  const key = process.env.TMDB_API_KEY;
  if (!key) throw new InvalidInput("TMDB links need a TMDB_API_KEY on the server.");
  type Reply = { title?: string; name?: string; runtime?: number; episode_run_time?: number[]; number_of_episodes?: number; original_language?: string; last_episode_to_air?: { runtime?: number } };
  const item = await getJson<Reply>(`https://api.themoviedb.org/3/${kind}/${id}?api_key=${encodeURIComponent(key)}`);
  const title = item.title ?? item.name ?? "Untitled";
  const minutes = item.runtime ?? item.episode_run_time?.[0] ?? item.last_episode_to_air?.runtime;
  return {
    kind: kind === "tv" ? "episodes" : "single", url: address, source: "link", category: "watching", title, series: kind === "tv" ? title : null,
    seconds: minutes ? minutes * 60 : null, episodes: item.number_of_episodes ?? null, language: normalizeLanguage(item.original_language), mediaRef: { tmdb: `${kind}/${id}` },
  };
}

/** How long a film is, by its title and the day it came out. Null when TMDB does not know it or the server has no key. */
export async function filmSeconds(title: string, released: string | undefined): Promise<number | null> {
  const key = process.env.TMDB_API_KEY;
  if (!key || !released) return null;
  type Film = { id: number; title?: string; original_title?: string; release_date?: string };
  const { results } = await getJson<{ results: Film[] }>(`https://api.themoviedb.org/3/search/movie?${new URLSearchParams({ query: title, year: released.slice(0, 4), api_key: key })}`);
  const same = (name: string | undefined) => name?.toLowerCase() === title.toLowerCase();
  // Two films can share a title and a year, so the day decides. A film also opens on other days in other countries.
  const film = results.find((f) => f.release_date === released) ?? results.find((f) => same(f.title) || same(f.original_title));
  if (!film) return null;
  const { runtime } = await getJson<{ runtime?: number }>(`https://api.themoviedb.org/3/movie/${film.id}?api_key=${encodeURIComponent(key)}`);
  return runtime ? runtime * 60 : null;
}

const unescapeXml = (s: string) =>
  s.replace(/<!\[CDATA\[|\]\]>/g, "").replace(/&#(x?)([0-9a-f]+);/gi, (_, x, n) => String.fromCodePoint(Math.min(0x10ffff, parseInt(n, x ? 16 : 10) || 32)))
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&").trim();

export function clockSeconds(value: string | undefined): number | null {
  if (!value || !/^\d+(:\d{1,2}){0,2}(\.\d+)?$/.test(value.trim())) return null;
  return Math.round(value.trim().split(":").reduce((total, part) => total * 60 + Number(part), 0)) || null;
}

/**
 * The text of the first element of this name. Its two ends are looked for one after the other here, and everywhere below:
 * one pattern for both tries each beginning with each end, which takes hours on a page that has many of one and none of the other.
 */
function field(block: string, tag: string): string | undefined {
  const open = new RegExp(`<${tag}(?:\\s[^<>]*)?>`, "i").exec(block);
  if (!open) return undefined;
  const rest = block.slice(open.index + open[0].length), end = rest.search(new RegExp(`</${tag}>`, "i"));
  return end < 0 ? undefined : unescapeXml(rest.slice(0, end));
}

const MOST_EPISODES = 1000;

/** Reads only the handful of podcast feed fields needed here, so no XML library. */
export function readFeed(xml: string) {
  const firstItem = xml.search(/<item[\s>]/i);
  const head = firstItem < 0 ? xml : xml.slice(0, firstItem);
  // What follows the last end is not an episode.
  const blocks = xml.split(/<\/item>/i, MOST_EPISODES + 1).slice(0, -1).flatMap((part) => { const from = part.search(/<item[\s>]/i); return from < 0 ? [] : [part.slice(from)]; });
  const items = blocks.map((block) => ({
    title: field(block, "title") ?? "Untitled",
    seconds: clockSeconds(field(block, "itunes:duration")),
    guid: field(block, "guid") ?? null,
    url: field(block, "link") ?? null,
  }));
  return { title: field(head, "title") ?? "Podcast", language: normalizeLanguage(field(head, "language")), items };
}

function feedInfo(address: string, xml: string): Described {
  const feed = readFeed(xml);
  if (feed.items.length === 0) throw new InvalidInput("That feed has no episodes.");
  return {
    kind: "choices", url: address, source: "podcast", category: "listening", title: feed.title, series: feed.title, seconds: null,
    language: feed.language ?? languageOfScript(feed.title), mediaRef: {},
    choices: feed.items.slice(0, 200).map((i) => ({ title: i.title, seconds: i.seconds, url: i.url && /^https?:/.test(i.url) ? i.url : null })),
  };
}

async function fromApple(address: string, showId: string, episodeId: string | null): Promise<Described> {
  type Reply = { results: { wrapperType?: string; kind?: string; trackId?: number; trackName?: string; trackTimeMillis?: number; collectionName?: string; feedUrl?: string; episodeGuid?: string }[] };
  const { results } = await getJson<Reply>(`https://itunes.apple.com/lookup?id=${showId}&entity=podcastEpisode&limit=200`);
  const show = results.find((r) => r.feedUrl);
  if (!show?.feedUrl) throw new InvalidInput("Apple does not know that podcast.");
  const episodes = results.filter((r) => r.kind === "podcast-episode");
  // The show's own feed is preferred because it states the language. Older shows
  // outlive their web hosts, though, and Apple still has their recent episodes.
  const info = await getText(show.feedUrl, { allowPrivate: false, maxBytes: 40 * 1024 * 1024 }).then(
    (text) => feedInfo(address, text),
    (err: unknown): Described => {
      if (episodes.length === 0) throw err;
      const title = show.collectionName ?? show.trackName ?? "Podcast";
      return {
        kind: "choices", url: address, source: "podcast", category: "listening", title, series: title, seconds: null, mediaRef: {},
        language: languageOfScript([title, ...episodes.map((e) => e.trackName)].join(" ")),
        choices: episodes.map((e) => ({ title: e.trackName ?? "Untitled", seconds: e.trackTimeMillis ? Math.round(e.trackTimeMillis / 1000) : null, url: null })),
      };
    },
  );
  if (!episodeId) return info;
  const episode = results.find((r) => String(r.trackId) === episodeId);
  const choice = info.choices?.find((c) => c.title === episode?.trackName);
  if (!episode && !choice) return { ...info, note: "That episode is not in the recent list. Choose it below." };
  return {
    ...info, kind: "single", choices: undefined, title: episode?.trackName ?? choice!.title,
    seconds: episode?.trackTimeMillis ? Math.round(episode.trackTimeMillis / 1000) : (choice?.seconds ?? null),
  };
}

async function fromYtDlp(address: string): Promise<Described> {
  type Reply = { title?: string; duration?: number; uploader?: string; channel?: string; series?: string; language?: string; vcodec?: string; extractor_key?: string; id?: string };
  const v = JSON.parse(await ytDlp(["-J", "--no-playlist", "--skip-download", "--", address])) as Reply;
  const series = v.series ?? v.channel ?? v.uploader ?? null;
  return {
    kind: "single", url: address, source: "link", category: v.vcodec === "none" ? "listening" : "watching", title: v.title ?? "Untitled", series,
    seconds: v.duration ? Math.round(v.duration) : null, language: normalizeLanguage(v.language) ?? languageOfScript(v.title) ?? languageOfScript(series),
    mediaRef: v.extractor_key && v.id ? { [v.extractor_key.toLowerCase().slice(0, 40)]: v.id } : {},
  };
}

/** Notes and declarations can come before a feed begins. */
function isFeed(page: string): boolean {
  const before = /\s*(?:<\?xml[^>]*>|<!--[\s\S]*?-->)/iy;
  let from = 0;
  while (before.test(page)) from = before.lastIndex;
  const feed = /\s*<rss[\s>]/iy;
  feed.lastIndex = from;
  return feed.test(page);
}

const ABOUT = /(?:property|name)=["'](og:title|og:site_name|video:duration|og:video:duration|music:duration)["']/i;

/** Any other page: whatever it says about itself in its metadata. */
async function fromPage(address: string): Promise<Described> {
  const text = await getText(address, { allowPrivate: false, headers: { "User-Agent": "Mozilla/5.0 (compatible; Zuke)", Accept: "text/html,application/rss+xml,*/*" }, maxBytes: 40 * 1024 * 1024 });
  if (isFeed(text)) return feedInfo(address, text);
  // Up to the last tag that ends, so each one that begins below also finds an end.
  const page = text.slice(0, text.lastIndexOf(">") + 1), meta = new Map<string, string>();
  for (const [tag] of page.matchAll(/<meta\s[^>]*>/gi)) {
    const name = ABOUT.exec(tag)?.[1]!.toLowerCase(), content = name && !meta.has(name) && /content=(?:"([^"]*)"|'([^']*)')/i.exec(tag);
    if (content) meta.set(name, unescapeXml(content[1] ?? content[2] ?? ""));
  }
  const title = meta.get("og:title") ?? field(page, "title") ?? "";
  const seconds = clockSeconds(meta.get("video:duration") ?? meta.get("og:video:duration") ?? meta.get("music:duration")) ?? (isoDurationSeconds(/"duration"\s*:\s*"(P[^"]+)"/.exec(page)?.[1]) || null);
  const root = /<html[^>]*>/i.exec(page)?.[0] ?? "";
  return {
    kind: "single", url: address, source: "link", category: "watching", title: title || new URL(address).hostname, series: meta.get("og:site_name") ?? null, seconds,
    language: normalizeLanguage(/^<html[^>]+lang=["']([^"']+)/i.exec(root)?.[1]) ?? languageOfScript(title), mediaRef: {},
    note: seconds ? undefined : "This site does not say how long it is, so enter the time by hand.",
  };
}

/** What a page says about itself, which leaves out where it is watched. */
type Described = Omit<LinkInfo, "site">;

async function describe(address: string): Promise<Described> {
  // Share sheets often send "Title https://link" as one string.
  const found = findLink(address);
  if (!found || !URL.canParse(found) || found.length > 2000) throw new InvalidInput("Paste a full link, starting with https://.");
  const url = new URL(found);
  const host = url.hostname.toLowerCase();

  const youtube = youtubeIds(found);
  if (youtube) return fromYoutube(found, youtube);
  const id = /^\/anime\/(\d+)/.exec(url.pathname)?.[1];
  if (id && onHost(host, "anilist.co")) return fromAnilist(found, id, false);
  if (id && onHost(host, "myanimelist.net")) return fromAnilist(found, id, true);
  const tmdb = /^\/(movie|tv)\/(\d+)/.exec(url.pathname);
  if (tmdb && onHost(host, "themoviedb.org")) return fromTmdb(found, tmdb[1]!, tmdb[2]!);
  const apple = /\/id(\d+)/.exec(url.pathname)?.[1];
  if (apple && host === "podcasts.apple.com") return fromApple(found, apple, /^\d+$/.exec(url.searchParams.get("i") ?? "")?.[0] ?? null);
  // As it was understood here. yt-dlp can read another host out of the address as it was typed.
  if (YTDLP_HOSTS.some((d) => onHost(host, d))) return fromYtDlp(url.href);
  return fromPage(found);
}

export async function lookupLink(address: string): Promise<LinkInfo> {
  const info = await describe(address);
  // Taken from the link as it came, since YouTube Music's turn into plain YouTube ones.
  const asked = findLink(address)!;
  const kind = knownSite(asked)?.kind;
  return { ...info, site: info.source === "podcast" ? (knownSite(asked)?.name ?? null) : siteAt(asked), category: kind && info.category === "watching" ? kind : info.category };
}
