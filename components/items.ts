/** Where a video, a show, or a playlist opens, and its picture. Named as in lib/blocks.ts. */

/** `list` is the playlist it is opened from. Null for a playlist on somebody's own server, which only plays inside one of Zuke's. */
export function addressOf(item: string, list?: string | null): string | null {
  const [kind, id = "", inner] = item.split(":");
  const from = list ? `&list=${list}` : "";
  if (kind === "youtube") return `/watch?v=${id}${from}`;
  if (kind === "media") return `/watch?c=${id}&id=${encodeURIComponent(inner ?? "")}${from}`;
  if (kind === "show") return `/watch?c=${id}&show=${encodeURIComponent(inner ?? "")}`;
  return inner === undefined ? `/watch?list=${id}` : null;
}

export function pictureOf(item: string): string | null {
  const [kind, id = "", inner = ""] = item.split(":");
  if (kind === "youtube") return `https://i.ytimg.com/vi/${id}/mqdefault.jpg`;
  return kind === "media" || kind === "show" ? `/api/media/${id}/image/${kind === "show" ? "show" : "video"}/${encodeURIComponent(inner)}` : null;
}

/** Whether it holds several videos. */
export const holdsOthers = (item: string) => item.startsWith("playlist:") || item.startsWith("show:");
