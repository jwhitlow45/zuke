import { Readable } from "node:stream";
import { align } from "./align";
import type { User } from "./auth";
import { open } from "./connections";
import { one, query } from "./db";
import { decideLanguage, pickRule, type AudioTrack } from "./decide";
import { countViewing, InvalidInput, judge, languageContext, type Counted } from "./entries";
import { languageNamedIn, normalizeLanguage } from "./languages";
import { explainError, openStream, requestBytes } from "./net";
import { SOURCES } from "./sources";
import { join, str, type Begun, type Collection, type Connection, type Library, type LibraryItem, type LibraryVideo, type Newest, type Playback, type SubtitleFile } from "./sources/types";
import { soundOnly } from "./soundOnly";
import { steady } from "./steady";
import { decodeSubtitles, readSubtitles } from "./subtitles";
import type { Sent } from "./sentSubtitles";
import { saveTranscript, type Line, type Transcript } from "./transcripts";

/**
 * Videos from a media server, played inside Zuke.
 *
 * The browser never talks to the media server. Its address may only be
 * reachable from this one, and its token can do far more than play a video.
 * So playlists, video, and pictures all pass through here.
 */

export const LIBRARY_TYPES = Object.entries(SOURCES).filter(([, s]) => s.library).map(([type]) => type);

type Row = Parameters<typeof open>[0];
type Opened = { connection: Connection; library: Library };

export const listLibraries = (userId: string) =>
  query<{ id: string; name: string }>("SELECT id, name FROM connections WHERE user_id = $1 AND enabled AND type = ANY($2) ORDER BY created_at, id", [userId, LIBRARY_TYPES]);

export async function openLibrary(userId: string, id: string): Promise<Opened> {
  const row = await one<Row>("SELECT * FROM connections WHERE id::text = $1 AND user_id = $2 AND type = ANY($3)", [id, userId, LIBRARY_TYPES]);
  if (!row) throw new InvalidInput("That media server is not connected.");
  return { connection: open(row), library: SOURCES[row.type]!.library! };
}

export type Shelf = { id: string; name: string; items: LibraryItem[]; error: string | null };

type Learning = Pick<Awaited<ReturnType<typeof languageContext>>, "targets" | "rules">;

/** What each audio track of a video would count as, or the video itself where the server names no tracks. */
const verdicts = ({ tracks, originalLanguage, series, title, library }: Begun["observed"], { targets, rules }: Learning) => (tracks.length ? tracks : [null]).map((_, chosen) =>
  decideLanguage({ tracks: tracks.map((t, i) => ({ ...t, selected: i === chosen })), originalLanguage, targets, rule: pickRule(rules, series ?? title, library) }));

const MOST_BEGUN = 20;

/** What was begun on a server and can go on in a language somebody learns. One whose language is not known stays, since that may be the one. */
async function begun(connection: Connection, library: Library, userId: string): Promise<LibraryItem[]> {
  const [found, learning] = await Promise.all([library.shelf(connection), languageContext(userId, connection.id)]);
  return found.filter(({ observed }) => verdicts(observed, learning).some((v) => v.status !== "skipped")).slice(0, MOST_BEGUN).map((b) => b.item);
}

/** Without a text, what was begun there. One slow or broken server must not hide the others, so each answers for itself. */
export async function browse(userId: string, text: string): Promise<Shelf[]> {
  const libraries = await listLibraries(userId);
  return Promise.all(
    libraries.map(async ({ id, name }) => {
      try {
        const { connection, library } = await openLibrary(userId, id);
        return { id, name, items: await (text ? library.search(connection, text) : begun(connection, library, userId)), error: null };
      } catch (err) {
        return { id, name, items: [], error: explainError(err) };
      }
    }),
  );
}

/** One of `Shelf` with `fresh` episodes, for a show several were added of. */
export type NewShelf = Omit<Shelf, "items"> & { items: (LibraryItem & { fresh: number })[] };
const MOST_NEW = 12;

/** What was added last to each server and can be watched in a language somebody learns. */
export async function newest(userId: string): Promise<NewShelf[]> {
  return Promise.all((await listLibraries(userId)).map(async ({ id, name }) => {
    try {
      const { connection, library } = await openLibrary(userId, id);
      const [found, learning] = await Promise.all([library.newest(connection), languageContext(userId, id)]);
      const fits = ({ observed }: Newest) => verdicts(observed, learning).some(({ status, language }) => status !== "skipped" && language !== null && learning.targets.includes(language));
      return { id, name, items: found.filter(fits).slice(0, MOST_NEW).map((n) => ({ ...n.item, fresh: n.count })), error: null };
    } catch (err) {
      return { id, name, items: [], error: explainError(err) };
    }
  }));
}

export async function episodes(userId: string, id: string, showId: string): Promise<LibraryItem[]> {
  const { connection, library } = await openLibrary(userId, id);
  return library.episodes(connection, showId);
}

const trackLanguage = (t: AudioTrack) => languageNamedIn(t.title) ?? normalizeLanguage(t.language);

export type Track = { id: string; label: string; language: string; counted: boolean; reason: string };
export type Viewing = Omit<LibraryVideo, "observed" | "audio"> & { audio: Track[]; chosen: number };

/** Everything the page needs, with each audio track already judged so it can say up front whether the time will count. */
export async function viewing(user: User, id: string, itemId: string): Promise<Viewing> {
  const { connection, library } = await openLibrary(user.id, id);
  const [{ observed, audio, ...rest }, { targets, rules }] = await Promise.all([library.video(connection, itemId), languageContext(user.id, id)]);
  const rule = pickRule(rules, observed.series ?? observed.title, observed.library);
  const judged = (audio.length ? audio : [{ id: "", label: "Audio" }]).map((a, chosen) => {
    const tracks = observed.tracks.map((t, i) => ({ ...t, selected: i === chosen }));
    const { language, status, reason } = decideLanguage({ tracks, originalLanguage: observed.originalLanguage, targets, rule });
    // The transcript is for studying, so it is in a studied language even under a dub.
    return { ...a, language: targets.find((t) => t === language) ?? targets[0]!, counted: status !== "skipped", reason };
  });
  const studied = observed.tracks.findIndex((t) => targets.includes(trackLanguage(t) ?? ""));
  return { ...rest, audio: judged, chosen: studied >= 0 ? studied : Math.max(0, observed.tracks.findIndex((t) => t.selected)) };
}

// ------------------------------------------------------------------- passing through

const PASSED_BACK = ["content-type", "content-length", "content-range", "accept-ranges"] as const;

async function passThrough({ connection, library }: Opened, path: string, req: Request, extra: Record<string, string>): Promise<Response> {
  const range = req.headers.get("range");
  const reply = await openStream(join(str(connection.config, "url"), path), {
    allowPrivate: connection.allow_private, headers: { ...library.headers(connection), ...(range ? { Range: range } : {}) }, signal: req.signal, timeoutMs: 180_000,
  });
  const headers = new Headers(extra);
  for (const name of PASSED_BACK) {
    const value = reply.headers[name];
    if (value) headers.set(name, String(value));
  }
  return new Response(Readable.toWeb(reply.body) as ReadableStream, { status: reply.status, headers });
}

/** Small ones are drawn twice as sharp as their place in a list. The large one fills a player. */
const PICTURE_WIDTH = { small: 640, large: 1920 };

export async function picture(user: User, id: string, kind: string, itemId: string, req: Request): Promise<Response> {
  const opened = await openLibrary(user.id, id);
  const missing = () => new Response(null, { status: 404, headers: { "Cache-Control": "private, max-age=3600" } });
  let paths: string[];
  try {
    paths = opened.library.pictures(itemId, kind === "show" ? "show" : "video", PICTURE_WIDTH[new URL(req.url).searchParams.has("large") ? "large" : "small"]);
  } catch {
    // Not an id this server could have.
    return missing();
  }
  for (const path of paths) {
    const reply = await passThrough(opened, path, req, { "Cache-Control": "private, max-age=86400", "X-Content-Type-Options": "nosniff" });
    if (reply.status === 200 && reply.headers.get("content-type")?.startsWith("image/")) return reply;
    await reply.body?.cancel();
  }
  return missing();
}

/** Far more than ten seconds of any video. */
const LARGEST_PIECE = 96 * 1024 * 1024;
/** What all pieces on their way may take up in memory together. A server can send any number of large ones, and a player can leave them waiting. */
const MOST_HELD = 384 * 1024 * 1024;
let held = 0;
const PART = 1024 * 1024;

/** A piece of video, held back until it is complete because its frame rate shows only in many frames together. One too large for that passes as it is. */
async function videoPiece(opened: Opened, path: string, req: Request, extra: Record<string, string>, onlySound = false): Promise<Response> {
  // Always all of it, which a server may answer to a request for a part.
  const reply = await passThrough(opened, path, new Request(req.url, { signal: req.signal }), extra);
  if (reply.status !== 200 || !reply.body) return reply;
  const reader = reply.body.getReader();
  let chunks: Uint8Array[] = [], size = 0, complete = false;
  const letGo = () => { held -= size; size = 0; };
  try {
    while (size <= LARGEST_PIECE && held <= MOST_HELD) {
      const { done, value } = await reader.read();
      if (done) { complete = true; break; }
      chunks.push(value);
      size += value.length;
      held += value.length;
    }
  } catch (err) {
    letGo();
    throw err;
  }
  if (complete) {
    let piece = Buffer.concat(chunks);
    if (onlySound) piece = soundOnly(piece) ?? piece;
    else steady(piece);
    // A part at a time, so that the end of it is only gone once the player took it.
    chunks = Array.from({ length: Math.ceil(piece.length / PART) }, (_, i) => piece.subarray(i * PART, (i + 1) * PART));
    reply.headers.set("content-length", String(piece.length));
  }
  return new Response(new ReadableStream({
    async pull(out) {
      const kept = chunks.shift();
      if (!chunks.length) letGo();
      if (kept) return out.enqueue(kept);
      const { done, value } = complete ? { done: true, value: undefined } : await reader.read();
      if (done) out.close();
      else out.enqueue(value);
    },
    cancel(reason) {
      letGo();
      return reader.cancel(reason);
    },
  }), { headers: reply.headers });
}

const PLAYLIST = "application/vnd.apple.mpegurl";
const CREDENTIAL = /^(api_?key|x-plex-token|x-emby-token)$/i;

/** Points every address in a playlist back at Zuke, and drops any token the server wrote into one. */
export function rewritePlaylist(text: string, playlistUrl: string, base: string, prefix: string): string {
  const root = new URL(base).pathname.replace(/\/$/, "");
  const rewrite = (address: string) => {
    const url = new URL(address, playlistUrl);
    for (const key of [...url.searchParams.keys()]) if (CREDENTIAL.test(key)) url.searchParams.delete(key);
    return prefix + (url.pathname.startsWith(`${root}/`) ? url.pathname.slice(root.length) : url.pathname) + url.search;
  };
  return text
    .split(/\r?\n/)
    .map((line) => (line.startsWith("#") ? line.replace(/URI="([^"]+)"/g, (_, uri: string) => `URI="${rewrite(uri)}"`) : line.trim() ? rewrite(line.trim()) : line))
    .join("\n");
}

const isPlaylist = (path: string) => /\.m3u8(\?|$)/.test(path);

async function playlist({ connection, library }: Opened, path: string): Promise<Response> {
  const base = str(connection.config, "url");
  const reply = await requestBytes(join(base, path), { allowPrivate: connection.allow_private, headers: { ...library.headers(connection), Accept: PLAYLIST }, timeoutMs: 60_000 });
  if (reply.status !== 200) throw new InvalidInput(`The media server could not play that. It answered with status ${reply.status}.`);
  return new Response(rewritePlaylist(reply.bytes.toString("utf8"), reply.url, base, `/api/media/${connection.id}/hls`), { headers: { "Content-Type": PLAYLIST, "Cache-Control": "no-store" } });
}

const SESSION = /^[a-z0-9-]{8,64}$/i;

export async function startStream(user: User, id: string, itemId: string, search: URLSearchParams): Promise<Response> {
  const opened = await openLibrary(user.id, id);
  const session = search.get("stream") ?? "";
  if (!SESSION.test(session)) throw new InvalidInput("Missing session.");
  try {
    const reply = await playlist(opened, await opened.library.play(opened.connection, itemId, { audio: search.get("audio") || null, session, hevc: search.get("hevc") === "1", exact: search.get("exact") === "1" }));
    const text = await reply.text();
    if (started.size > 200) started.delete(started.keys().next().value!);
    started.set(`${id}:${session}`, text);
    return new Response(text, { headers: reply.headers });
  } catch (err) {
    throw err instanceof InvalidInput ? err : new InvalidInput(explainError(err));
  }
}

/** The playlist each stream began with. Asking the server for it again would begin the stream again too. */
const started = new Map<string, string>();

/** At the end of the address of a piece that is wanted without its picture. */
const ONLY_SOUND = "only=sound";

/**
 * The same stream for a second player, which goes on from a given second. Named in the playlist, because a player
 * that is told later reads the first piece before it moves, and the server would start over from there.
 */
export async function joinStream(user: User, id: string, search: URLSearchParams): Promise<Response> {
  const opened = await openLibrary(user.id, id);
  const first = started.get(`${id}:${search.get("stream")}`);
  const from = Number(search.get("from"));
  if (!first || !(from >= 0)) return new Response(null, { status: 404 });
  const prefix = `/api/media/${id}/hls`;
  const inner = first.includes("#EXTINF") ? undefined : first.split("\n").find((line) => line.startsWith(prefix))?.slice(prefix.length);
  const whole = inner ? await (await playlist(opened, inner)).text() : first;
  const text = search.get("only") === "sound" ? whole.replace(/^[^#\n]+\.ts(\?[^\n]*)?$/gm, (piece, query) => `${piece}${query ? "&" : "?"}${ONLY_SOUND}`) : whole;
  return new Response(text.replace("#EXTM3U", `#EXTM3U\n#EXT-X-START:TIME-OFFSET=${from.toFixed(2)},PRECISE=YES`), { headers: { "Content-Type": PLAYLIST, "Cache-Control": "no-store" } });
}

export async function streamPart(user: User, id: string, path: string, req: Request): Promise<Response> {
  const opened = await openLibrary(user.id, id);
  const plain = path.replaceAll(/%3a/gi, ":");
  if (!opened.library.streamable.test(plain)) return new Response(null, { status: 404 });
  const asked = new URL(req.url).search, onlySound = asked.endsWith(ONLY_SOUND);
  const search = onlySound ? asked.slice(0, -ONLY_SOUND.length - 1) : asked;
  if (isPlaylist(plain)) return playlist(opened, plain + search);
  const kept = { "Cache-Control": "private, max-age=600" };
  return plain.endsWith(".ts") ? videoPiece(opened, plain + search, req, kept, onlySound) : passThrough(opened, plain + search, req, kept);
}

// ------------------------------------------------------------------- transcripts

export const transcriptKey = (id: string, itemId: string, language: string) => `media:${id}:${itemId}:${language}`;
const reading = new Map<string, Promise<Transcript | null>>();

export async function mediaTranscript(user: Pick<User, "id">, id: string, itemId: string, language: string): Promise<Transcript | null> {
  const opened = await openLibrary(user.id, id);
  const key = transcriptKey(id, itemId, language);
  const saved = await one<Transcript>("SELECT language, automatic, lines, origin, picked, shift FROM transcripts WHERE media_key = $1", [key]);
  if (saved) return saved;
  // Reading a long film can take a while, and a page opened twice should not do it twice.
  let work = reading.get(key);
  if (!work) {
    work = readTranscript(user, opened, itemId, language).then((found) => found && saveTranscript(key, language, found)).finally(() => reading.delete(key));
    reading.set(key, work);
  }
  return work;
}

/** What a collection had nothing for, and when. Opening an episode again should not ask it the same question. */
const fruitless = new Map<string, number>();
const ASK_AGAIN = 3600_000;

type Found = { lines: Line[]; origin: string | null };
type Shared = { connection: Connection; collection: Collection };

async function readTranscript(user: Pick<User, "id">, { connection, library }: Opened, itemId: string, language: string): Promise<Found | null> {
  const lines = await library.subtitles(connection, itemId, language);
  if (lines?.length) return { lines, origin: null };
  const search = (shared: Shared) => `${shared.connection.id}:${connection.id}:${itemId}:${language}`;
  const asked = (await openCollections(user.id, language)).filter((shared) => Date.now() - (fruitless.get(search(shared)) ?? 0) >= ASK_AGAIN);
  if (asked.length === 0) return null;
  const video = await library.video(connection, itemId);
  let others: Promise<Line[] | null> | undefined;
  // Read once, and only when there is something to compare. They can be inside a large file.
  const reference = () => (others ??= library.subtitles(connection, itemId, null));
  let problem: unknown = null;
  for (const shared of asked) {
    try {
      const found = await fetchShared(shared, video, reference, language);
      if (found) return found;
      if (fruitless.size > 1000) fruitless.clear();
      fruitless.set(search(shared), Date.now());
    } catch (err) {
      // Another one may still have it.
      problem ??= err;
    }
  }
  if (problem) throw problem;
  return null;
}

const COLLECTIONS = Object.entries(SOURCES).filter(([, s]) => s.collection).map(([type]) => type);

/** Those somebody has connected that have files in a language, the one made for it first. */
async function openCollections(userId: string, language: string): Promise<Shared[]> {
  const rows = await query<Row>("SELECT * FROM connections WHERE user_id = $1 AND type = ANY($2) AND enabled ORDER BY created_at, id", [userId, COLLECTIONS]);
  return COLLECTIONS.flatMap((type) => {
    const row = rows.find((r) => r.type === type), collection = SOURCES[type]!.collection!;
    return row && collection.has(language) ? [{ connection: open(row), collection }] : [];
  });
}

const TRIES = 4;

/** Takes the first shared file that fits the timing of the video. */
async function fetchShared({ connection, collection }: Shared, { about, item }: LibraryVideo, others: () => Promise<Line[] | null>, language: string): Promise<Found | null> {
  const files = await collection.find(connection, about, language);
  if (files.length === 0) return null;
  const reference = await others();
  let fallback: Found | null = null;
  for (const file of files.slice(0, TRIES)) {
    const lines = readSubtitles(decodeSubtitles(await collection.download(connection, file.url)));
    if (lines.length === 0) continue;
    const fitted = reference && align(reference, lines);
    if (fitted) return { lines: fitted, origin: file.name };
    // With nothing to compare, one of about the right length is worth showing. The person can still shift it.
    const end = lines.at(-1)!.end;
    if (!reference && item.seconds && end < item.seconds + 90 && end > item.seconds * 0.6) fallback ??= { lines, origin: file.name };
  }
  return fallback;
}

export type Choices = { type: string; files: SubtitleFile[]; error: string | null }[];

/** Other files to choose from, by the collection they are in. One that is down must not hide the others. Empty when none is connected that could offer any, and null when there is none for the language. */
export async function subtitleChoices(user: User, id: string, itemId: string, language: string): Promise<Choices | null> {
  const { connection, library } = await openLibrary(user.id, id);
  const collections = await openCollections(user.id, language);
  if (collections.length === 0) return COLLECTIONS.some((type) => SOURCES[type]!.collection!.has(language)) ? [] : null;
  const { about } = await library.video(connection, itemId);
  return Promise.all(collections.map(async ({ connection: c, collection }) => {
    try {
      return { type: c.type, files: await collection.find(c, about, language), error: null };
    } catch (err) {
      return { type: c.type, files: [], error: explainError(err) };
    }
  }));
}

/** The address was chosen in the browser, so it could be anything. */
async function downloadShared(userId: string, language: string, url: string): Promise<Buffer> {
  const from = URL.canParse(url) && (await openCollections(userId, language)).find((s) => s.collection.origin === new URL(url).origin);
  if (!from) throw new InvalidInput("That file is not from a connected\u00a0source.");
  return from.collection.download(from.connection, url);
}

/** Uses a file somebody picked, either their own or a shared one. Fitted when the video has subtitles to compare with. */
export async function applySubtitles(user: User, id: string, itemId: string, language: string, file: { name: string; bytes: Uint8Array } | { name: string; url: string }): Promise<Transcript> {
  const { connection, library } = await openLibrary(user.id, id);
  const lines = readSubtitles(decodeSubtitles("bytes" in file ? file.bytes : await downloadShared(user.id, language, file.url)));
  if (lines.length === 0) throw new InvalidInput("There are no subtitles in that file. Use an SRT, ASS, or VTT file.");
  const reference = await library.subtitles(connection, itemId, null).catch(() => null);
  return saveTranscript(transcriptKey(id, itemId, language), language, { lines: (reference && align(reference, lines)) ?? lines, origin: file.name, picked: true });
}

/** Forgets a chosen file, and reads again what the video itself or a shared collection has. */
export async function resetSubtitles(user: User, id: string, itemId: string, language: string): Promise<Transcript | null> {
  const { connection, library } = await openLibrary(user.id, id), key = transcriptKey(id, itemId, language);
  // First, or the video would seem to have come with them.
  const added = (await one<{ sent: Sent | null }>("SELECT sent FROM transcripts WHERE media_key = $1", [key]))?.sent?.added;
  if (added) await library.removeSubtitles?.(connection, itemId, added);
  await query("DELETE FROM transcripts WHERE media_key = $1", [key]);
  return mediaTranscript(user, id, itemId, language);
}

export async function shiftSubtitles(user: User, id: string, itemId: string, language: string, shift: number): Promise<void> {
  await openLibrary(user.id, id);
  if (!Number.isFinite(shift) || Math.abs(shift) > 3600) throw new InvalidInput("That is too far.");
  await query("UPDATE transcripts SET shift = $2 WHERE media_key = $1", [transcriptKey(id, itemId, language), shift]);
}

// ------------------------------------------------------------------- time and place

const STATES = ["playing", "paused", "stopped"] as const;
type State = Playback["state"];

export type Report = { started: Date; seconds: number; session: string };

/**
 * Logs time watched and passes the place on to the server. Called every few
 * seconds with running totals. A position of zero means it has not moved, and
 * only asks the server to keep the stream going.
 */
export async function recordPlayback(user: User, { started, seconds, session }: Report, input: Record<string, unknown>): Promise<Counted> {
  const id = String(input.connection ?? "");
  const itemId = String(input.item ?? "");
  const { connection, library } = await openLibrary(user.id, id);
  const position = Math.max(0, Number(input.position) || 0);
  const length = Math.max(0, Number(input.length) || 0);
  const stream = String(input.stream ?? "");
  const state = STATES.find((s) => s === input.state) ?? ("paused" satisfies State);
  if (SESSION.test(stream)) {
    // The log matters more than the bookmark, so a server that is busy does not lose the time.
    await library.report(connection, itemId, { session: stream, state, position, seconds: length }).catch((err: unknown) => console.warn(`Could not report progress to ${connection.type}: ${explainError(err)}`));
  }
  if (seconds < 30) return { tracked: true };

  const [{ observed, audio }, context] = await Promise.all([library.video(connection, itemId), languageContext(user.id, id)]);
  const chosen = audio.findIndex((a) => a.id === String(input.audio ?? ""));
  if (chosen >= 0) observed.tracks = observed.tracks.map((t, i) => ({ ...t, selected: i === chosen }));
  const verdict = judge({ ...observed, subtitleLanguage: input.subtitles === "none" ? "none" : normalizeLanguage(String(input.subtitles ?? "")) }, context);
  if (verdict.status === "skipped") return { tracked: false, reason: `${verdict.language_reason} Not counted.` };
  return countViewing(user, { ...verdict, category: observed.category, title: observed.title, source: "player", occurred_at: started, seconds, connection_id: id, external_id: `player:${id}:${itemId}:${chosen}:${session}` });
}
