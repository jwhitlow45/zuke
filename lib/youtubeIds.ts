/** Reads the ids out of any kind of YouTube link. No server code, so the browser can import it. */

export const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;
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
    video: candidate && VIDEO_ID.test(candidate) ? candidate : null,
    playlist: list && /^[A-Za-z0-9_-]{10,64}$/.test(list) ? list : null,
  };
}

/** Reads "90", "90s", and "1h2m3s", the ways YouTube writes a start time. Zero when there is none. */
export function startSeconds(value: string | null | undefined): number {
  const [, h, m, s] = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s?)?$/.exec(value ?? "") ?? [];
  return Number(h ?? 0) * 3600 + Number(m ?? 0) * 60 + Number(s ?? 0);
}

/** The first link in some text. One to YouTube counts without its https://, the way people type it. */
export function findLink(text: string): string | null {
  const whole = /https?:\/\/\S+/i.exec(text)?.[0];
  if (whole) return whole;
  const bare = /(?:^|\s)((?:(?:www|m|music)\.)?(?:youtube\.com|youtu\.be)\/\S+)/i.exec(text)?.[1];
  return bare ? `https://${bare}` : null;
}

/** Where in Zuke a shared link opens. Anything that is not a video here can still be logged. */
export function pageForLink(shared: string): string {
  const link = findLink(shared);
  if (!link) return "/watch";
  const video = youtubeIds(link)?.video;
  if (!video) return `/log?url=${encodeURIComponent(link)}`;
  const params = new URL(link).searchParams;
  const start = startSeconds(params.get("t") ?? params.get("start"));
  return `/watch?v=${video}${start ? `&t=${start}` : ""}`;
}
