import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { pipeline } from "node:stream";
import { promisify } from "node:util";
import { atOnce } from "./atOnce";
import { endOf, PAST } from "./clipEnd";
import { one, query } from "./db";
import { inParts } from "./inParts";
import { openLibrary } from "./media";
import { explainError, openStream } from "./net";
import { join, str } from "./sources/types";
import { videoUrl, ytDlp } from "./youtube";
import { VIDEO_ID } from "./youtubeIds";

/**
 * The sound of the sentence a word was saved from, for its flashcard.
 *
 * From videos of a media server, whose files are the person's own. From YouTube
 * only when whoever runs the server turns that on, because its terms forbid
 * downloading and it can start to refuse such requests at any time.
 */

const run = promisify(execFile);

/** In seconds. */
type Span = { start: number; end: number };
/** `audio` is the track it was heard on. */
type LibraryMoment = Span & { connection: string; item: string; audio: string | null };
type YoutubeMoment = Span & { youtube: string };
/** Where in a video a sentence is said. */
export type Moment = LibraryMoment | YoutubeMoment;

export const youtubeAudio = () => process.env.EXPERIMENTAL_YOUTUBE_AUDIO?.trim().toLowerCase() === "true";

/** Longer than any line somebody says without a pause. */
const LONGEST = 30;

/** Null for anything that is not a moment in a video, since a word without one can be saved too. */
export function readMoment(value: unknown): Moment | null {
  if (!value || typeof value !== "object") return null;
  const { youtube, connection, item, audio, start, end } = value as Record<string, unknown>;
  if (typeof start !== "number" || typeof end !== "number" || !(start >= 0 && end > start && end < 1e6)) return null;
  const span = { start, end: Math.min(end, start + LONGEST) };
  if (typeof youtube === "string") return VIDEO_ID.test(youtube) ? { youtube, ...span } : null;
  if (typeof connection !== "string" || typeof item !== "string" || connection.length > 40 || item.length > 100) return null;
  return { connection, item, audio: typeof audio === "string" && audio ? audio.slice(0, 40) : null, ...span };
}

/** Whether Zuke can get hold of the sound there. */
export const canCut = (heardAt: unknown): boolean => { const moment = readMoment(heardAt); return moment !== null && (!("youtube" in moment) || youtubeAudio()); };

const PASSED_ON = ["content-type", "content-length", "content-range", "accept-ranges"] as const;

/**
 * Lends a remote file an address on this machine for as long as `work` takes.
 * ffmpeg never learns where the file really is or the token it takes to read it,
 * both of which would show in the list of running programs, and requests keep to
 * the same rules about private addresses as all others.
 */
async function lend<T>(address: string, options: { allowPrivate: boolean; headers: Record<string, string> }, work: (url: string) => Promise<T>): Promise<T> {
  const path = `/${randomUUID()}`;
  let refused: number | null = null;
  const server = http.createServer((req, res) => {
    if (req.url !== path) return void res.writeHead(404).end();
    // A jump in the file is a new request, and the old one has to end at the other side too.
    const gone = new AbortController();
    res.on("close", () => gone.abort());
    openStream(address, { ...options, headers: { ...options.headers, ...(req.headers.range ? { Range: req.headers.range } : {}) }, signal: gone.signal, timeoutMs: 60_000 }).then(
      (reply) => {
        if (reply.status >= 400) refused = reply.status;
        res.writeHead(reply.status, Object.fromEntries(PASSED_ON.flatMap((name) => (reply.headers[name] ? [[name, reply.headers[name]]] : []))));
        pipeline(reply.body, res, () => {});
      },
      () => { if (!res.headersSent) res.writeHead(502); res.end(); },
    );
  });
  await new Promise<void>((resolve, reject) => { server.once("error", reject); server.listen(0, "127.0.0.1", resolve); });
  try {
    return await work(`http://127.0.0.1:${(server.address() as AddressInfo).port}${path}`);
  } catch (err) {
    throw refused ? new Error(`The media server answered with status ${refused}.`) : err;
  } finally {
    server.close();
    server.closeAllConnections();
  }
}

/** What a video in a library can be. Without this list a file could be a playlist that sends ffmpeg to other addresses. */
const KINDS = "matroska,webm,mov,mp4,m4a,3gp,3g2,mj2,avi,mpegts,mpeg,flv,asf,ogg";

const RATE = 44_100;

function ffmpeg(args: string[], input?: Buffer): Promise<Buffer> {
  const running = run("ffmpeg", ["-nostdin", "-v", "error", ...args, "pipe:1"], { encoding: "buffer", timeout: 60_000, maxBuffer: 8 * 1024 * 1024 });
  // One that stops early closes this, and says why by itself.
  running.child.stdin?.on("error", () => {}).end(input);
  return running.then(({ stdout }) => stdout);
}

async function cut(source: string, track: number, { start, end }: Span, protocols = "http,tcp"): Promise<Buffer> {
  try {
    const sound = await ffmpeg([
      "-protocol_whitelist", protocols, "-format_whitelist", KINDS, "-ss", start.toFixed(2), "-i", source, "-t", (end - start + PAST).toFixed(2),
      "-map", `0:a:${track}`, "-ac", "1", "-ar", String(RATE), "-f", "s16le",
    ]);
    if (sound.length < RATE / 10) throw new Error("That moment has no sound.");
    const { end: last, fade } = endOf(new Int16Array(sound.buffer.slice(sound.byteOffset, sound.byteOffset + (sound.length & ~1))), RATE, end - start);
    return await ffmpeg([
      "-protocol_whitelist", "pipe", "-f", "s16le", "-ar", String(RATE), "-ac", "1", "-t", last.toFixed(3), "-i", "pipe:0",
      // Films are mixed far quieter than speech is recorded, and cards should all be about as loud. The silence at the end is for players that stop a little early.
      "-af", `loudnorm=I=-18:TP=-2:LRA=11,afade=t=in:d=0.01,afade=t=out:st=${(last - fade).toFixed(3)}:d=${fade.toFixed(3)},apad=pad_dur=0.1`,
      "-map_metadata", "-1", "-ar", String(RATE), "-c:a", "libmp3lame", "-b:a", "64k", "-f", "mp3",
    ], sound);
  } catch (err) {
    const e = err as { code?: string | number; killed?: boolean; message: string; stderr?: Buffer };
    if (e.code === "ENOENT") throw new Error("ffmpeg is not installed here. It is included in the Docker image.");
    if (e.killed) throw new Error("The media server took too long to answer.");
    if (e.stderr) console.warn(`ffmpeg: ${e.stderr.toString("utf8").replaceAll(source, "(file)").trim().slice(0, 500)}`);
    throw e.stderr ? new Error("The sound of that video could not be read.") : err;
  }
}

/** Each keeps a core busy for a while, and all of them share a small folder for their files. */
const cutting = atOnce(2);

async function make(userId: string, moment: LibraryMoment): Promise<Buffer> {
  const { connection, library } = await openLibrary(userId, moment.connection);
  const { path, track } = await library.file(connection, moment.item, moment.audio);
  return cutting(() => lend(join(str(connection.config, "url"), path), { allowPrivate: connection.allow_private, headers: library.headers(connection) }, (url) => cut(url, track, moment)));
}

// --------------------------------------------------------------- recordings

/** About a minute of speech, twice as long as any sentence is let to be. */
const LARGEST_RECORDING = 700 * 1024;

/** Quieter than any speech. A browser records protected video as silence instead of refusing. */
const SILENCE_DB = -55;

async function loudest(file: string): Promise<number> {
  const { stderr } = await run("ffmpeg", ["-nostdin", "-hide_banner", "-protocol_whitelist", "file", "-format_whitelist", KINDS, "-i", file, "-map", "0:a:0", "-af", "volumedetect", "-f", "null", "-"], { timeout: 30_000 });
  return Number(/max_volume: (-?[\d.]+|-inf) dB/.exec(stderr)?.[1]?.replace("-inf", "-Infinity") ?? "-Infinity");
}

/** Keeps what the browser extension recorded as the sound of a word, on sites Zuke cannot get it from by itself. Says whether it did. */
export async function keepRecording(wordId: string, encoded: unknown): Promise<boolean> {
  return typeof encoded === "string" && encoded.length <= LARGEST_RECORDING * 1.4 && cutting(() => keep(wordId, encoded));
}

async function keep(wordId: string, encoded: string): Promise<boolean> {
  const folder = await mkdtemp(path.join(tmpdir(), "zuke-recording-"));
  try {
    const file = path.join(folder, "recording");
    await writeFile(file, Buffer.from(encoded, "base64"));
    if ((await loudest(file)) < SILENCE_DB) return false;
    const audio = await cut(file, 0, { start: 0, end: LONGEST }, "file");
    return (await query("INSERT INTO word_audio (word_id, audio) SELECT id, $2 FROM saved_words WHERE id::text = $1 FOR KEY SHARE ON CONFLICT DO NOTHING RETURNING word_id", [wordId, audio])).length > 0;
  } catch (err) {
    // The card has the sentence read aloud then.
    console.warn(`A recording could not be used: ${(err as Error).message.trim().split("\n").at(-1)}`);
    return false;
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}

// ------------------------------------------------------------------- YouTube

/** The sound is still to come. The card waits for it. */
export class AudioPending extends Error {}

/**
 * YouTube turns away an address that asks too often, and everybody here shares
 * one. So only the worker asks, for one sentence at a time and no more than this.
 */
const GAP_MS = 15_000, PER_HOUR = 60, HOUR_MS = 3600_000;
/** Doubles each time YouTube turns Zuke away. */
const pauseAfter = (refusals: number) => Math.min(6 * HOUR_MS, 2 * 60_000 * 2 ** (refusals - 1));
/** A card waits this long for its sound, then goes without. */
const PATIENCE = "interval '30 minutes'";

type Clip = { audio: Buffer | null; error: string | null };

/** Asks for a sentence, or gives what came of asking before. Null when this is turned off, which is not kept as a failure, so that it can still be cut once it is on. */
async function clipOf(moment: YoutubeMoment, language: string): Promise<Clip | null> {
  if (!youtubeAudio()) return null;
  const key = [JSON.stringify(moment), language];
  await query("INSERT INTO youtube_clips (moment, language) VALUES ($1, $2) ON CONFLICT DO NOTHING", key);
  const clip = await one<Clip>("SELECT audio, error FROM youtube_clips WHERE moment = $1 AND language = $2 AND done_at IS NOT NULL", key);
  if (!clip) throw new AudioPending("The sound is on its way.");
  return clip;
}

/** Only the seconds around the sentence are fetched, never the whole video. */
async function fromYoutube({ youtube, start, end }: YoutubeMoment, language: string): Promise<Buffer> {
  const folder = await mkdtemp(path.join(tmpdir(), "zuke-clip-"));
  try {
    await ytDlp([
      // A video can have dubs. The sentence in another language than the word's would be worse on a card than none.
      "--quiet", "--no-playlist", "--format", `bestaudio[language^=?${language}]`,
      // Sound comes in blocks of several seconds. Without the second option the piece starts where its block does.
      "--download-sections", `*${start.toFixed(2)}-${(end + PAST).toFixed(2)}`, "--force-keyframes-at-cuts",
      "--output", path.join(folder, "clip.%(ext)s"), "--", videoUrl(youtube),
    ]);
    const [file] = await readdir(folder);
    if (!file) throw new Error("YouTube did not send the sound.");
    return await cut(path.join(folder, file), 0, { start: 0, end: end - start }, "file");
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}

/** Says something about this one video, so the next can be asked for as usual. Anything else may be YouTube turning Zuke away, which it words in many ways. */
export const aboutTheVideo = (message: string) => /requested format|private|unavailable|removed|members|your age|your country/i.test(message) && !/try again later|rate.?limit/i.test(message);

const pace = { starts: [] as number[], refusals: 0, next: 0 };

/** Fetches the next sentence in line, once it is time for one. Returns the words that wait for nothing now. */
export async function fetchNextClip(now = Date.now()): Promise<{ id: string; user_id: string }[]> {
  if (!youtubeAudio()) return [];
  // Removed again before its turn, or without audio by now. Somebody tapping save on and off asks YouTube for nothing.
  await query("DELETE FROM youtube_clips c WHERE done_at IS NULL AND NOT EXISTS (SELECT 1 FROM saved_words w WHERE w.heard_at = c.moment AND w.language = c.language AND w.with_audio IS NOT FALSE)");
  const done = await query<{ moment: YoutubeMoment; language: string }>(
    `UPDATE youtube_clips SET done_at = now(), error = 'YouTube did not send the sound.' WHERE done_at IS NULL AND asked_at + ${PATIENCE} < $1 RETURNING moment, language`, [new Date(Math.max(now, pace.next))],
  );
  const clip = now < pace.next ? null : await one<{ moment: YoutubeMoment; language: string }>("SELECT moment, language FROM youtube_clips WHERE done_at IS NULL ORDER BY tries, asked_at LIMIT 1");
  if (clip) {
    pace.starts = [...pace.starts.filter((t) => t > now - HOUR_MS), now];
    pace.next = pace.starts.length < PER_HOUR ? now + GAP_MS : pace.starts[0]! + HOUR_MS;
    const { audio, error } = await fromYoutube(clip.moment, clip.language).then((audio) => ({ audio, error: null }), (err: unknown) => ({ audio: null, error: explainError(err) }));
    const key = [JSON.stringify(clip.moment), clip.language];
    if (audio || aboutTheVideo(error!)) {
      pace.refusals = 0;
      await query("UPDATE youtube_clips SET done_at = now(), audio = $3, error = $4 WHERE moment = $1 AND language = $2", [...key, audio, error && (/requested format/i.test(error) ? "YouTube has no sound in that language for this video." : error)]);
      done.push(clip);
    } else {
      pace.next = Math.max(pace.next, now + pauseAfter(++pace.refusals));
      console.warn(`YouTube did not send the sound of a sentence: ${error}`);
      await query("UPDATE youtube_clips SET tries = tries + 1 WHERE moment = $1 AND language = $2", key);
    }
  }
  if (!done.length) return [];
  return query("SELECT id, user_id FROM saved_words WHERE (heard_at, language) IN (SELECT x.moment, x.language FROM jsonb_to_recordset($1) AS x(moment JSONB, language TEXT))", [JSON.stringify(done)]);
}

/** Kept a while, so that a word saved again asks for nothing. */
export const forgetClips = () => query("DELETE FROM youtube_clips WHERE done_at < now() - CASE WHEN audio IS NULL THEN interval '1 hour' ELSE interval '1 day' END");

const making = new Map<string, Promise<Buffer | null>>();

/**
 * The sound of a saved word's sentence, cut the first time somebody asks. Null
 * when there is none. A failure is kept and not tried again, because by then the
 * card has gone out without it. Throws AudioPending while YouTube's is in line.
 */
export async function audioOf(wordId: string): Promise<Buffer | null> {
  const word = await one<{ user_id: string; language: string; heard_at: Moment | null; done: boolean; audio: Buffer | null }>(
    "SELECT w.user_id, w.language, w.heard_at, a.word_id IS NOT NULL AS done, a.audio FROM saved_words w LEFT JOIN word_audio a ON a.word_id = w.id WHERE w.id::text = $1", [wordId],
  );
  if (!word?.heard_at || word.done) return word?.audio ?? null;
  const { user_id, language, heard_at } = word;
  let work = making.get(wordId);
  if (!work) {
    const clip = "youtube" in heard_at ? await clipOf(heard_at, language) : null;
    if ("youtube" in heard_at && !clip) return null;
    work = (clip ? Promise.resolve(clip) : make(user_id, heard_at as LibraryMoment).then((audio) => ({ audio, error: null }), (err: unknown) => ({ audio: null, error: explainError(err) }))).then(async ({ audio, error }) => {
      // The word can be gone by now.
      await query("INSERT INTO word_audio (word_id, audio, error) SELECT id, $2, $3 FROM saved_words WHERE id = $1 FOR KEY SHARE ON CONFLICT DO NOTHING", [wordId, audio, error]);
      return audio;
    }).finally(() => making.delete(wordId));
    making.set(wordId, work);
  }
  return work;
}

export async function audioReply(userId: string, wordId: string, range: string | null): Promise<Response | null> {
  const row = await one<{ audio: Buffer }>("SELECT a.audio FROM word_audio a JOIN saved_words w ON w.id = a.word_id WHERE w.id::text = $1 AND w.user_id = $2 AND a.audio IS NOT NULL", [wordId, userId]);
  if (!row) return null;
  const { audio } = row;
  const headers = { "Content-Type": "audio/mpeg", "Cache-Control": "private, max-age=31536000, immutable", "X-Content-Type-Options": "nosniff" };
  return inParts(audio, headers, range);
}
