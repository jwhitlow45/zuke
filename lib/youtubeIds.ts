/** Reads the ids out of any kind of YouTube link. No server code, so the browser can import it. */

export const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;
/** Watch later ("WL") and liked videos ("LL") are shorter, and nobody but their owner can see those. */
export const PLAYLIST_ID = /^[A-Za-z0-9_-]{10,64}$/;
/** Mixes, which YouTube makes up anew for each viewer. Those of YouTube Music ("RDCLAK") are the same for everybody. */
const MIX = /^RD(?!CLAK)/;
const YOUTUBE_HOSTS = new Set(["youtube.com", "www.youtube.com", "m.youtube.com", "music.youtube.com", "youtu.be", "www.youtube-nocookie.com"]);

export function youtubeIds(address: string): { video: string | null; playlist: string | null } | null {
  let url: URL;
  try {
    url = new URL(address);
  } catch {
    return null;
  }
  if (!YOUTUBE_HOSTS.has(url.hostname)) return null;
  const [first, second] = url.pathname.split("/").filter(Boolean);
  const candidate =
    url.hostname === "youtu.be" ? first : ["shorts", "live", "embed", "v"].includes(first ?? "") ? second : url.searchParams.get("v");
  const list = url.searchParams.get("list");
  return {
    // Followed by whatever else the link was written into, such as a full stop.
    video: /^[A-Za-z0-9_-]{11}(?![A-Za-z0-9_-])/.exec(candidate ?? "")?.[0] ?? null,
    playlist: list && PLAYLIST_ID.test(list) ? list : null,
  };
}

/** Reads "90", "90s", and "1h2m3s", the ways YouTube writes a start time. Null when there is none, since "0" asks for the beginning of a video that was left further on. */
export function startSeconds(value: string | null | undefined): number | null {
  const [any, h, m, s] = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s?)?$/.exec(value ?? "") ?? [];
  return !any ? null : Number(h ?? 0) * 3600 + Number(m ?? 0) * 60 + Number(s ?? 0);
}

const OPENS: Record<string, string> = { ")": "(", "]": "[", "}": "{", "）": "（", "」": "「", "』": "『", "】": "【", "〉": "〈", "》": "《" };

/** Takes off what ends the sentence around a link. A closing bracket stays when the link itself opens one. */
function withoutEnding(link: string): string {
  const last = link.at(-1)!;
  const partOfSentence = last in OPENS ? !link.includes(OPENS[last]!) : /[.,;:!?'、。，．！？…]/.test(last);
  return partOfSentence ? withoutEnding(link.slice(0, -1)) : link;
}

/** The first link in some text. One to YouTube counts without its https://, the way people type it. */
export function findLink(text: string): string | null {
  const whole = /https?:\/\/[^\s<>"]+/i.exec(text)?.[0];
  // By itself, a link is taken as it is, since some do end this way.
  if (whole) return whole === text.trim() ? whole : withoutEnding(whole);
  const bare = /(?:^|\s)((?:(?:www|m|music)\.)?(?:youtube\.com|youtu\.be)\/\S+)/i.exec(text)?.[1];
  return bare ? `https://${bare}` : null;
}

/** Where in Zuke a shared link opens. Anything that is no video or playlist here can still be logged. */
export function pageForLink(shared: string): string {
  const link = findLink(shared);
  if (!link) return "/watch";
  const ids = youtubeIds(link), video = ids?.video;
  const list = ids?.playlist && !MIX.test(ids.playlist) ? ids.playlist : null;
  if (!video) return list ? `/watch?list=${list}` : `/log?url=${encodeURIComponent(link)}`;
  const params = new URL(link).searchParams;
  const start = startSeconds(params.get("t") ?? params.get("start"));
  return `/watch?v=${video}${list ? `&list=${list}` : ""}${start === null ? "" : `&t=${start}`}`;
}
