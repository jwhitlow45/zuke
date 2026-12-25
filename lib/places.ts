import type { Category } from "./categories";
import { CATALOG, sourceLabel } from "./sources/catalog";

/**
 * Where something was watched, and by which way Zuke heard about it.
 *
 * YouTube on the TV, in a browser, and in Zuke's own player are three sources
 * but one place, so the stats add them up under one name. Places are worked out
 * whenever they are shown, not stored, so a better guess here also corrects
 * everything logged before. Only a place somebody chose is stored.
 *
 * No server code, so the browser can import it.
 */

/** `spoken` is for sites with nearly everything in one language. `made` is only a hint, for sites that also offer dubs. */
export type Site = { name: string; kind: Category; spoken?: string; made?: string };

const SITES: Record<string, Site> = {
  // Before youtube.com, which it also ends with.
  "music.youtube.com": { name: "YouTube Music", kind: "listening" },
  "youtube.com": { name: "YouTube", kind: "watching" },
  "youtu.be": { name: "YouTube", kind: "watching" },
  "netflix.com": { name: "Netflix", kind: "watching" },
  "crunchyroll.com": { name: "Crunchyroll", kind: "watching", made: "ja" },
  "hidive.com": { name: "HIDIVE", kind: "watching", made: "ja" },
  "disneyplus.com": { name: "Disney+", kind: "watching" },
  "primevideo.com": { name: "Prime Video", kind: "watching" },
  "hulu.com": { name: "Hulu", kind: "watching" },
  "hulu.jp": { name: "Hulu", kind: "watching" },
  "tv.apple.com": { name: "Apple TV", kind: "watching" },
  "viki.com": { name: "Viki", kind: "watching" },
  "tver.jp": { name: "TVer", kind: "watching", spoken: "ja" },
  "nicovideo.jp": { name: "Niconico", kind: "watching", spoken: "ja" },
  "nico.ms": { name: "Niconico", kind: "watching", spoken: "ja" },
  "abema.tv": { name: "ABEMA", kind: "watching", spoken: "ja" },
  "unext.jp": { name: "U-NEXT", kind: "watching", made: "ja" },
  "nhk.or.jp": { name: "NHK", kind: "watching" },
  "nhk.jp": { name: "NHK", kind: "watching" },
  "twitch.tv": { name: "Twitch", kind: "watching" },
  "bilibili.com": { name: "Bilibili", kind: "watching" },
  "vimeo.com": { name: "Vimeo", kind: "watching" },
  "dailymotion.com": { name: "Dailymotion", kind: "watching" },
  "tiktok.com": { name: "TikTok", kind: "watching" },
  "spotify.com": { name: "Spotify", kind: "listening" },
  "podcasts.apple.com": { name: "Apple Podcasts", kind: "listening" },
  "music.apple.com": { name: "Apple Music", kind: "listening" },
  "soundcloud.com": { name: "SoundCloud", kind: "listening" },
  "audible.com": { name: "Audible", kind: "listening" },
  "audible.co.jp": { name: "Audible", kind: "listening" },
  "voicy.jp": { name: "Voicy", kind: "listening" },
  "radiko.jp": { name: "radiko", kind: "listening" },
  "bookwalker.jp": { name: "BookWalker", kind: "reading" },
  "syosetu.com": { name: "Syosetu", kind: "reading" },
  "kakuyomu.jp": { name: "Kakuyomu", kind: "reading" },
  "aozora.gr.jp": { name: "Aozora Bunko", kind: "reading" },
  "satorireader.com": { name: "Satori Reader", kind: "reading" },
  "webtoons.com": { name: "WEBTOON", kind: "reading" },
  "bunpro.jp": { name: "Bunpro", kind: "study" },
  "wanikani.com": { name: "WaniKani", kind: "study" },
  "ankiweb.net": { name: "Anki", kind: "study" },
  "duolingo.com": { name: "Duolingo", kind: "study" },
  "lingq.com": { name: "LingQ", kind: "study" },
  "renshuu.org": { name: "Renshuu", kind: "study" },
  "jpdb.io": { name: "jpdb", kind: "study" },
  "italki.com": { name: "italki", kind: "speaking" },
  "preply.com": { name: "Preply", kind: "speaking" },
  "hellotalk.com": { name: "HelloTalk", kind: "speaking" },
};

/** Places without an address of their own that Zuke would know. */
const APPS: Site[] = [
  { name: "Plex", kind: "watching" }, { name: "Jellyfin", kind: "watching" }, { name: "Emby", kind: "watching" },
  { name: "Audiobookshelf", kind: "listening" }, { name: "Kindle", kind: "reading" },
];

/** Everything to choose from when logging by hand. */
export const PLACES: Site[] = [...new Map([...Object.values(SITES), ...APPS].map((s) => [s.name, s])).values()].sort((a, b) => a.name.localeCompare(b.name));
const byName = new Map(PLACES.map((s) => [s.name.toLowerCase(), s]));
export const placeNamed = (name: string | null | undefined): Site | null => byName.get(name?.trim().toLowerCase() ?? "") ?? null;

/** These describe a show. Nobody watches it there. */
const CATALOGS: Record<string, string> = { "anilist.co": "AniList", "myanimelist.net": "MyAnimeList", "themoviedb.org": "TMDB" };

const hostOf = (address: string) => (URL.canParse(address) ? new URL(address).hostname.toLowerCase().replace(/^www\./, "") : "");
const on = (host: string, domain: string) => host === domain || host.endsWith(`.${domain}`);

/** The site at an address, when it is one with a name here. */
export function knownSite(address: string): Site | null {
  const host = hostOf(address);
  const known = host && Object.keys(SITES).find((s) => on(host, s));
  return known ? SITES[known]! : null;
}

/** What to call the site at an address: its host name when nothing better is known. */
export function siteAt(address: string | null | undefined): string | null {
  const host = hostOf(address ?? "");
  if (!host || Object.keys(CATALOGS).some((s) => on(host, s))) return null;
  return knownSite(address!)?.name ?? host;
}

/** What to call the page at an address in a link to it, catalogs included. */
export function linkName(address: string): string | null {
  const host = hostOf(address);
  const catalog = Object.keys(CATALOGS).find((s) => on(host, s));
  return catalog ? CATALOGS[catalog]! : siteAt(address);
}

export type Way = "browser" | "tv" | "app" | "zuke" | "music" | "podcasts" | "import" | "playlist" | "hand";

/**
 * What each way is called, and its color where one place is split up by them.
 * Any two can end up next to each other, so every pair was checked with a color
 * blindness validator in both modes. A color stands in for two ways only where
 * no place can have both.
 */
export const WAYS: Record<Way, { label: string; color: string }> = {
  browser: { label: "Browser", color: "var(--stat-1)" },
  tv: { label: "TV", color: "var(--stat-2)" },
  app: { label: "App", color: "var(--stat-2)" },
  music: { label: "Music", color: "var(--stat-2)" },
  zuke: { label: "Zuke", color: "var(--stat-3)" },
  podcasts: { label: "Podcasts", color: "var(--stat-3)" },
  import: { label: "Import", color: "var(--way-import)" },
  playlist: { label: "Playlist", color: "var(--way-playlist)" },
  hand: { label: "By Hand", color: "var(--way-hand)" },
};

/** Kept as the library, which is what tells the two apart. */
export const SPOTIFY_MUSIC = "Spotify (Music)";
export const SPOTIFY_PODCASTS = "Spotify (Podcasts)";

/** Sources whose library is a part of the place, and says nothing more next to it. */
export const NAMED_BY_LIBRARY = ["browser", "spotify"];

const BY_HAND = ["manual", "timer", "link", "podcast", "anilist", "api"];
const FROM_FILES: Record<string, string | null> = { youtube: "YouTube", netflix: "Netflix", import: null };

export type Origin = {
  source: string;
  library?: string | null;
  /** The place somebody chose. */
  site?: string | null;
  url?: string | null;
  /** For Zuke's own player: whose video it was. */
  played?: string | null;
};
export type Place = { site: string | null; way: Way };

export function placeOf({ source, library, site, url, played }: Origin): Place {
  const place = (found: string | null | undefined, way: Way): Place => ({ site: site || found || null, way });
  if (source === "browser") return place(knownSite(`https://${library}`)?.name ?? library ?? siteAt(url), "browser");
  if (source === "youtube-tv") return place("YouTube", "tv");
  if (source === "youtube-playlist") return place("YouTube", "playlist");
  if (source === "player") return place(played === "youtube" ? "YouTube" : played && sourceLabel(played), "zuke");
  if (source === "reader") return place("Books in Zuke", "app");
  if (source === "spotify") return place("Spotify", library === SPOTIFY_MUSIC ? "music" : "podcasts");
  if (BY_HAND.includes(source)) return place(siteAt(url), "hand");
  if (source in FROM_FILES) return place(FROM_FILES[source] ?? siteAt(url), "import");
  if (CATALOG.some((c) => c.type === source)) return place(sourceLabel(source), "app");
  // Somebody's own script, which can name itself anything.
  return siteAt(url) ? place(siteAt(url), "hand") : place(source, "app");
}

/** "YouTube (TV)". What came from a place's own app needs no more than its name. */
export function placeLabel(origin: Origin): string {
  const { site, way } = placeOf(origin);
  if (!site) return sourceLabel(origin.source);
  return way === "app" ? site : `${site}\u00a0(${WAYS[way].label.replace(" ", "\u00a0")})`;
}

/** One way of using one place, which is what can be left out of the time. The way is empty for what has no place. */
export type Part = { place: string; way: Way | "" };
export function partOf(origin: Origin): Part {
  const { site, way } = placeOf(origin);
  return site ? { place: site, way } : { place: sourceLabel(BY_HAND.includes(origin.source) ? "manual" : origin.source), way: "" };
}
export const samePart = (a: Part, b: Part) => a.place === b.place && a.way === b.way;

/** `uncounted` is time somebody chose to leave out. It is never part of `seconds`. */
export type Totals = { seconds: number; uncounted: number; count: number };
/** `others` marks the smallest places told as one, which no single place stands for. */
export type PlaceTotals = Totals & { name: string; ways: (Totals & { way: Way })[]; others?: true };

/** Adds up what was watched in one place, whichever way it got here. The longest come first. What has no place has no ways either. */
export function addUpPlaces(rows: (Origin & Totals)[], most = 10): PlaceTotals[] {
  const places = new Map<string, PlaceTotals>();
  const add = (to: Totals, from: Totals) => { to.seconds += from.seconds; to.uncounted += from.uncounted; to.count += from.count; };
  for (const row of rows) {
    const { place: name, way } = partOf(row);
    const place = places.get(name) ?? { name, seconds: 0, uncounted: 0, count: 0, ways: [] };
    places.set(name, place);
    add(place, row);
    if (!way) continue;
    let part = place.ways.find((w) => w.way === way);
    if (!part) place.ways.push((part = { way, seconds: 0, uncounted: 0, count: 0 }));
    add(part, row);
  }
  const longest = <T extends Totals>(list: T[]) => list.sort((a, b) => b.seconds + b.uncounted - a.seconds - a.uncounted);
  const sorted = longest([...places.values()]);
  for (const place of sorted) longest(place.ways);
  if (sorted.length <= most) return sorted;
  // Any site can be added, so the smallest are told as one to keep the list short and still adding up.
  const rest = sorted.slice(most - 1);
  const others: PlaceTotals = { name: `${rest.length} others`, seconds: 0, uncounted: 0, count: 0, ways: [], others: true };
  for (const place of rest) add(others, place);
  return [...sorted.slice(0, most - 1), others];
}
