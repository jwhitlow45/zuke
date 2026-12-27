import { normalizeLanguage } from "./languages";
import { requestBytes } from "./net";
import { forgetVideoInfo, videoInfo, type SoundFormat } from "./youtube";
import { ask, forget } from "./youtubeAnswers";
import { VIDEO_ID } from "./youtubeIds";

/**
 * The sound of a YouTube video as a stream of its own, so a phone can go on
 * playing it while it is locked. It stops YouTube's player then.
 *
 * Only when whoever runs the server turns it on, because YouTube's terms forbid
 * it, and YouTube can start to refuse at any time. The sound is not stored: each
 * piece passes through as the phone asks for it.
 */

export const youtubeBackground = () => process.env.EXPERIMENTAL_YOUTUBE_BACKGROUND?.trim().toLowerCase() === "true";

type Piece = { offset: number; size: number; seconds: number };
/** `head` is how many bytes come before the first piece. They describe the sound, and every player needs them first. */
export type Index = { head: number; pieces: Piece[] };
type Found = Index & { url: string; headers: Record<string, string>; until: number };
type Sound = Found & { steady: ReturnType<typeof steadily> };

/**
 * Reads where each piece of the file is, from the index near its start (the
 * `sidx` box of an MP4). Null when these bytes do not hold all of it.
 */
export function readIndex(bytes: Buffer): Index | null {
  let head = 0;
  for (let at = 0; at + 8 <= bytes.length; ) {
    const size = bytes.readUInt32BE(at), type = bytes.toString("latin1", at + 4, at + 8);
    if (size < 8) return null;
    if (type !== "sidx") { at += size; head = at; continue; }
    if (at + size > bytes.length) return null;
    const long = bytes[at + 8] !== 0;
    const timescale = bytes.readUInt32BE(at + 16);
    const first = at + size + (long ? Number(bytes.readBigUInt64BE(at + 28)) : bytes.readUInt32BE(at + 24));
    let offset = first;
    const list = at + (long ? 36 : 28);
    const pieces = Array.from({ length: bytes.readUInt16BE(list + 2) }, (_, i) => {
      const entry = list + 4 + i * 12;
      const piece = { offset, size: bytes.readUInt32BE(entry) & 0x7fffffff, seconds: bytes.readUInt32BE(entry + 4) / timescale };
      offset += piece.size;
      return piece;
    });
    return pieces.length && timescale ? { head, pieces } : null;
  }
  return null;
}

/**
 * The one Apple's players read, in the language that is studied. A video with
 * dubs has one for each, and without a fitting one the original is what plays.
 */
export function chooseSound(formats: SoundFormat[], language: string): SoundFormat | null {
  // The same sound also comes with its volume evened out ("drc"), which YouTube's player leaves to the viewer.
  const all = formats.filter((f) => f.container === "m4a_dash" && f.protocol === "https" && f.acodec?.startsWith("mp4a") && !f.format_id.endsWith("drc"));
  const spoken = all.filter((f) => !f.language || normalizeLanguage(f.language) === language);
  const original = Math.max(...all.map((f) => f.language_preference ?? -1));
  const fitting = spoken.length ? spoken : all.filter((f) => (f.language_preference ?? -1) === original);
  return fitting.reduce<SoundFormat | null>((best, f) => (best && (best.abr ?? 0) >= (f.abr ?? 0) ? best : f), null);
}

/** What a player reads first: where each piece is, and the second to start at. */
export function playlistOf({ pieces }: Index, address: string, language: string, from: number): string {
  const of = (part: string | number) => `${address}/${part}?language=${encodeURIComponent(language)}`;
  return [
    "#EXTM3U", "#EXT-X-VERSION:7", "#EXT-X-PLAYLIST-TYPE:VOD", `#EXT-X-TARGETDURATION:${Math.ceil(Math.max(...pieces.map((p) => p.seconds)))}`,
    `#EXT-X-START:TIME-OFFSET=${from.toFixed(2)},PRECISE=YES`, `#EXT-X-MAP:URI="${of("start")}"`,
    ...pieces.flatMap((p, i) => [`#EXTINF:${p.seconds.toFixed(3)},`, of(i)]), "#EXT-X-ENDLIST", "",
  ].join("\n");
}

/**
 * How long each request has to wait so that they come one per step, after a few
 * at once. An iPhone loads as far ahead as it is let, which to YouTube is a
 * download, and not somebody listening.
 */
export function steadily(stepMs: number, atOnce: number, now = Date.now) {
  let taken = 0;
  return {
    wait: () => {
      taken = Math.max(taken, now() - atOnce * stepMs) + stepMs;
      return Math.max(0, taken - now());
    },
    /**
     * Somebody starts to listen, and has nothing to play yet. What was asked for
     * before still has its place in the line, though a phone that came back and
     * left again no longer wants it.
     */
    begin: () => { taken = Math.min(taken, now() - FIRST * stepMs); },
  };
}

/** Pieces are ten seconds long, so this stays well ahead of the listener. */
const STEP_MS = 2_000, AT_ONCE = 5, FIRST = 3;

const HOUR_MS = 3600_000;
/** YouTube says when an address of its files ends. This much earlier, so that nobody is left without the next piece. */
const SPARE_MS = 10 * 60_000;
/** Everybody here shares one address on the internet, which YouTube turns away when it asks too often. */
const GAP_MS = 10_000, PER_HOUR = 40, LONGEST_WAIT_MS = 30_000;
const pace = { starts: [] as number[], refusals: 0, next: 0 };

const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));

async function turn(): Promise<void> {
  const now = Date.now(), at = Math.max(now, pace.next);
  if (at - now > LONGEST_WAIT_MS) throw new Error("YouTube was asked too often. Try again in a few minutes.");
  pace.starts = [...pace.starts.filter((t) => t > now - HOUR_MS), at];
  pace.next = pace.starts.length < PER_HOUR ? at + GAP_MS : pace.starts[0]! + HOUR_MS;
  await sleep(at - now);
}

const refused = () => { pace.next = Math.max(pace.next, Date.now() + Math.min(HOUR_MS, 30_000 * 2 ** pace.refusals++)); };

/** YouTube often refuses one question and answers the same one a moment later. */
export async function askedTwice<T>(ask: () => Promise<T>, pause = 4_000): Promise<T> {
  try {
    return await ask();
  } catch {
    await sleep(pause);
    return ask();
  }
}

async function find(videoId: string, language: string): Promise<Found | null> {
  await turn();
  try {
    const format = chooseSound((await askedTwice(() => videoInfo(videoId))).formats ?? [], language);
    if (!format) return null;
    // YouTube refuses a new address for its first few seconds.
    const early = (format.available_at ?? 0) * 1000 - Date.now();
    if (early > 0) await sleep(Math.min(early, 15_000));
    const headers = format.http_headers ?? {};
    const reply = await requestBytes(format.url, { allowPrivate: false, headers: { ...headers, Range: "bytes=0-131071" }, maxBytes: 256 * 1024 });
    if (reply.status !== 206) throw new Error(`YouTube answered with status ${reply.status}.`);
    pace.refusals = 0;
    const index = readIndex(reply.bytes);
    const expires = Number(new URL(format.url).searchParams.get("expire")) * 1000;
    return index && { ...index, url: format.url, headers, until: (expires || Date.now() + HOUR_MS) - SPARE_MS };
  } catch (err) {
    refused();
    throw err;
  }
}

const sounds = new Map<string, { sound: Promise<Sound | null>; until: number }>();
const keyOf = (videoId: string, language: string) => `sound:${videoId}:${language}`;

/**
 * Null for a video without such a sound, such as a live one. Finding one takes
 * longer than iOS lets a page go on in silence, so a sound that a page counts on
 * has to be at hand after a restart as well.
 */
async function soundOf(videoId: string, language: string): Promise<Sound | null> {
  if (!VIDEO_ID.test(videoId)) return null;
  const key = keyOf(videoId, language), known = sounds.get(key);
  if (known && known.until > Date.now()) return known.sound;
  const found = ask(key, async () => {
    const answer = await find(videoId, language);
    return { answer, until: answer?.until ?? Date.now() + HOUR_MS };
  });
  const asked = { sound: found.then((s) => s && { ...s, steady: steadily(STEP_MS, AT_ONCE) }), until: Infinity };
  sounds.delete(key);
  if (sounds.size >= 200) sounds.delete(sounds.keys().next().value!);
  sounds.set(key, asked);
  try {
    const sound = await asked.sound;
    asked.until = sound?.until ?? Date.now() + HOUR_MS;
    return sound;
  } catch (err) {
    if (sounds.get(key) === asked) sounds.delete(key);
    throw err;
  }
}

const nothing = () => new Response(null, { status: 404 });

/** Finds the sound while the video still plays, so that it is at hand the moment the phone locks. */
export const prepareSound = async (videoId: string, language: string) => ({ ready: youtubeBackground() && (await soundOf(videoId, language)) !== null });

export async function soundPlaylist(videoId: string, language: string, from: number): Promise<Response> {
  const sound = youtubeBackground() ? await soundOf(videoId, language) : null;
  if (!sound || !(from >= 0)) return nothing();
  sound.steady.begin();
  return new Response(playlistOf(sound, `/api/youtube/${videoId}/sound`, language, from), { headers: { "Content-Type": "application/vnd.apple.mpegurl", "Cache-Control": "no-store" } });
}

/** One piece, or with "start" what comes before all of them. */
export async function soundPiece(videoId: string, language: string, which: string, signal: AbortSignal): Promise<Response> {
  if (!youtubeBackground()) return nothing();
  // An address can stop working before its time, and then a new one is asked for once.
  for (const last of [false, true]) {
    const sound = await soundOf(videoId, language);
    const part = which === "start" ? sound && { offset: 0, size: sound.head } : /^\d{1,5}$/.test(which) ? sound?.pieces[Number(which)] : null;
    if (!sound || !part) return nothing();
    if (which !== "start" && !last) await sleep(sound.steady.wait());
    // Skipped past or unlocked while it waited.
    if (signal.aborted) return nothing();
    const reply = await requestBytes(sound.url, { allowPrivate: false, headers: { ...sound.headers, Range: `bytes=${part.offset}-${part.offset + part.size - 1}` }, maxBytes: part.size });
    if (reply.status === 206 && reply.bytes.length === part.size) return new Response(new Uint8Array(reply.bytes), { headers: { "Content-Type": "audio/mp4", "Cache-Control": "private, max-age=3600", "X-Content-Type-Options": "nosniff" } });
    if (last) { refused(); break; }
    const key = keyOf(videoId, language), known = sounds.get(key);
    if (known && (await known.sound.catch(() => null)) === sound) { sounds.delete(key); forgetVideoInfo(videoId); await forget(key); }
  }
  throw new Error("YouTube did not send the sound.");
}
