import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { pipeline } from "node:stream";
import { promisify } from "node:util";
import { one, query } from "./db";
import { openLibrary } from "./media";
import { explainError, openStream } from "./net";
import { join, str } from "./sources/types";

/**
 * The sound of the sentence a word was saved from, for its flashcard.
 *
 * Only for videos of a media server, whose files are the person's own. YouTube's
 * terms forbid downloading, and it turns such requests down.
 */

const run = promisify(execFile);

/** Where in a video a sentence is said, in seconds. `audio` is the track it was heard on. */
export type Moment = { connection: string; item: string; audio: string | null; start: number; end: number };

/** Longer than any line somebody says without a pause. */
const LONGEST = 30;

/** Null for anything that is not a moment in a video, since a word without one can be saved too. */
export function readMoment(value: unknown): Moment | null {
  if (!value || typeof value !== "object") return null;
  const { connection, item, audio, start, end } = value as Record<string, unknown>;
  if (typeof connection !== "string" || typeof item !== "string" || typeof start !== "number" || typeof end !== "number") return null;
  if (!(start >= 0 && end > start && end < 1e6) || connection.length > 40 || item.length > 100) return null;
  return { connection, item, audio: typeof audio === "string" && audio ? audio.slice(0, 40) : null, start, end: Math.min(end, start + LONGEST) };
}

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

async function cut(url: string, track: number, { start, end }: Moment): Promise<Buffer> {
  try {
    const { stdout } = await run("ffmpeg", [
      "-nostdin", "-v", "error", "-protocol_whitelist", "http,tcp", "-format_whitelist", KINDS,
      "-ss", start.toFixed(2), "-i", url, "-t", (end - start).toFixed(2), "-map", `0:a:${track}`, "-map_metadata", "-1", "-map_chapters", "-1",
      // Films are mixed far quieter than speech is recorded, and cards should all be about as loud.
      "-af", "loudnorm=I=-18:TP=-2:LRA=11", "-ac", "1", "-ar", "44100", "-c:a", "libmp3lame", "-b:a", "64k", "-f", "mp3", "pipe:1",
    ], { encoding: "buffer", timeout: 60_000, maxBuffer: 4 * 1024 * 1024 });
    if (stdout.length < 500) throw new Error("That moment has no sound.");
    return stdout;
  } catch (err) {
    const e = err as { code?: string | number; killed?: boolean; message: string; stderr?: Buffer };
    if (e.code === "ENOENT") throw new Error("ffmpeg is not installed here. It is included in the Docker image.");
    if (e.killed) throw new Error("The media server took too long to answer.");
    if (e.stderr) console.warn(`ffmpeg: ${e.stderr.toString("utf8").replaceAll(url, "(file)").trim().slice(0, 500)}`);
    throw e.stderr ? new Error("The sound of that video could not be read.") : err;
  }
}

async function make(userId: string, moment: Moment): Promise<Buffer> {
  const { connection, library } = await openLibrary(userId, moment.connection);
  const { path, track } = await library.file(connection, moment.item, moment.audio);
  return lend(join(str(connection.config, "url"), path), { allowPrivate: connection.allow_private, headers: library.headers(connection) }, (url) => cut(url, track, moment));
}

const making = new Map<string, Promise<Buffer | null>>();

/**
 * The sound of a saved word's sentence, cut the first time somebody asks. Null
 * when there is none. A failure is kept and not tried again, because by then the
 * card has gone out without it.
 */
export async function audioOf(wordId: string): Promise<Buffer | null> {
  const word = await one<{ user_id: string; heard_at: Moment | null; done: boolean; audio: Buffer | null }>(
    "SELECT w.user_id, w.heard_at, a.word_id IS NOT NULL AS done, a.audio FROM saved_words w LEFT JOIN word_audio a ON a.word_id = w.id WHERE w.id::text = $1", [wordId],
  );
  if (!word?.heard_at || word.done) return word?.audio ?? null;
  const { user_id, heard_at } = word;
  let work = making.get(wordId);
  if (!work) {
    work = make(user_id, heard_at).then((audio) => ({ audio, error: null }), (err: unknown) => ({ audio: null, error: explainError(err) })).then(async ({ audio, error }) => {
      // The word can be gone by now.
      await query("INSERT INTO word_audio (word_id, audio, error) SELECT id, $2, $3 FROM saved_words WHERE id = $1 FOR KEY SHARE ON CONFLICT DO NOTHING", [wordId, audio, error]);
      return audio;
    }).finally(() => making.delete(wordId));
    making.set(wordId, work);
  }
  return work;
}

/** Sends the sound as a player asks for it. Safari plays nothing it cannot ask for in parts. */
export async function audioReply(userId: string, wordId: string, range: string | null): Promise<Response | null> {
  const row = await one<{ audio: Buffer }>("SELECT a.audio FROM word_audio a JOIN saved_words w ON w.id = a.word_id WHERE w.id::text = $1 AND w.user_id = $2 AND a.audio IS NOT NULL", [wordId, userId]);
  if (!row) return null;
  const { audio } = row;
  const headers = { "Content-Type": "audio/mpeg", "Accept-Ranges": "bytes", "Cache-Control": "private, max-age=31536000, immutable", "X-Content-Type-Options": "nosniff" };
  const asked = /^bytes=(\d*)-(\d*)$/.exec(range ?? "");
  if (!asked || (!asked[1] && !asked[2])) return new Response(new Uint8Array(audio), { headers });
  const from = asked[1] ? Number(asked[1]) : Math.max(0, audio.length - Number(asked[2]));
  const to = Math.min(asked[1] && asked[2] ? Number(asked[2]) : Infinity, audio.length - 1);
  if (from > to) return new Response(null, { status: 416, headers: { "Content-Range": `bytes */${audio.length}` } });
  return new Response(new Uint8Array(audio.subarray(from, to + 1)), { status: 206, headers: { ...headers, "Content-Range": `bytes ${from}-${to}/${audio.length}` } });
}
