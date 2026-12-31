import { PLAYLIST_ID } from "./youtubeIds";

/**
 * What videos, songs, books, and whatever holds several videos are called,
 * everywhere they are kept: `youtube:<video>`, `media:<connection>:<id>`,
 * `spotify:<song>`, `book:<book>`, and for the ones that hold others
 * `playlist:<YouTube's id>`, `playlist:<connection>:<id>`, and
 * `show:<connection>:<id>`. No server code, so the browser can import it.
 */

export const youtubeItem = (video: string) => `youtube:${video}`;
export const mediaItem = (connection: string, id: string) => `media:${connection}:${id}`;
export const showItem = (connection: string, id: string) => `show:${connection}:${id}`;
export const songItem = (song: string) => `spotify:${song}`;
export const bookItem = (book: string) => `book:${book}`;
/** One from YouTube by its id, or one on a server by its connection and id. */
export const playlistItem = (...of: [id: string] | [connection: string, id: string]) => ["playlist", ...of].join(":");

type Parts = { kind: string; connection: string | null; id: string };
/** For a name made here. One from outside goes through `readItem`. */
export function partsOf(item: string): Parts {
  const [kind = "", first = "", ...rest] = item.split(":");
  return rest.length ? { kind, connection: first, id: rest.join(":") } : { kind, connection: null, id: first };
}

const CONNECTION = "[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}";
const VIDEO = new RegExp(`^(?:youtube:[A-Za-z0-9_-]{11}|media:${CONNECTION}:[^:]{1,100})$`);
const ON_SERVER = new RegExp(`^(?:playlist|show):${CONNECTION}:[^:]{1,100}$`);

/** Whether it holds several videos. */
export const holdsOthers = (item: string) => item.startsWith("playlist:") || item.startsWith("show:");

/** What the name of a video, or of something that holds several, is of. `block` is the latter. Null for anything else. */
export function readItem(item: string): Parts & { block: boolean } | null {
  const parts = partsOf(item), block = holdsOthers(item);
  const known = block ? ON_SERVER.test(item) || (parts.kind === "playlist" && parts.connection === null && PLAYLIST_ID.test(parts.id)) : VIDEO.test(item);
  return known ? { ...parts, block } : null;
}

/** Where it opens. `list` is the playlist a video is opened from. Null for a playlist on somebody's own server, which only plays inside one of Zuke's. */
export function addressOf(item: string, list?: string | null): string | null {
  const { kind, connection, id: plain } = partsOf(item), id = encodeURIComponent(plain);
  const from = list ? `&list=${list}` : "";
  switch (kind) {
    case "youtube": return `/watch?v=${id}${from}`;
    case "media": return `/watch?c=${connection}&id=${id}${from}`;
    case "show": return `/watch?c=${connection}&show=${id}`;
    case "spotify": return `/watch?s=${id}`;
    case "book": return `/read?b=${id}`;
    default: return connection === null ? `/watch?list=${id}` : null;
  }
}

export function pictureOf(item: string): string | null {
  const { kind, connection, id } = partsOf(item);
  if (kind === "youtube") return `https://i.ytimg.com/vi/${id}/mqdefault.jpg`;
  return kind === "media" || kind === "show" ? `/api/media/${connection}/image/${kind === "show" ? "show" : "video"}/${encodeURIComponent(id)}` : null;
}

// ------------------------------------------------------------------- their text

/** What a transcript or lyrics are kept under. The same video can have one in each language. */
export const textKey = (item: string, language: string) => `${item}:${language}`;
export function readTextKey(key: string): { item: string; language: string } {
  const end = key.lastIndexOf(":");
  return { item: key.slice(0, end), language: key.slice(end + 1) };
}

/** What the text of a chapter is kept under. A book is in one language. */
export const chapterKey = (book: string, chapter: number) => `${bookItem(book)}:${chapter}`;
const BOOK = /^book:([0-9a-f-]{36})(?::(\d{1,4}))?$/;
/** A whole book, or a chapter of one. Null for anything else. */
export function readBook(name: string): { book: string; chapter: number | null } | null {
  const [, book, chapter] = BOOK.exec(name) ?? [];
  return book ? { book, chapter: chapter === undefined ? null : Number(chapter) } : null;
}
