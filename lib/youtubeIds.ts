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
