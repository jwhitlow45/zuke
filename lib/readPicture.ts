import { once } from "node:events";
import { existsSync } from "node:fs";
import path from "node:path";
import { Worker } from "node:worker_threads";
import { atOnce } from "./atOnce";
import { InvalidInput } from "./entries";
import { ffmpeg } from "./ffmpeg";
import type { Pixels, Reading } from "./ocr";
import { pictureFacts } from "./pictures";
import { LONGEST_SIDE, type PictureRow } from "./pictureText";

/**
 * Reads the Japanese text in a picture somebody sends. The reading itself is
 * done by a thread, because it keeps the processor busy for up to a few seconds
 * and everybody else would wait for that long. Nothing of a picture is kept or
 * logged.
 */

/** How many pictures are here at the same time, being read or waiting for their turn, and how many of one person. */
const PLACES = 8, PLACES_EACH = 2;

export class NoPlace extends Error {
  constructor() { super("Zuke is still reading other pictures."); }
}

/**
 * The pixels of a JPEG. What it says about its size decides how much memory
 * they get, and a file can say one size and hold another, so ffmpeg gets the
 * same limit and anything but exactly that many bytes is refused.
 */
export async function unpackJpeg(jpeg: Buffer, over?: AbortSignal): Promise<Pixels> {
  const facts = pictureFacts(jpeg);
  if (facts?.type !== "image/jpeg" || Math.max(facts.width, facts.height) > LONGEST_SIDE) throw new InvalidInput(`Only a JPEG of up to ${LONGEST_SIDE} by ${LONGEST_SIDE} pixels can be read.`);
  const { width, height } = facts, size = width * height * 3;
  const data = await ffmpeg(
    ["-protocol_whitelist", "pipe", "-max_pixels", String(LONGEST_SIDE ** 2), "-noautorotate", "-f", "mjpeg", "-i", "pipe:0", "-frames:v", "1", "-pix_fmt", "rgb24", "-f", "rawvideo"],
    jpeg, { timeout: 10_000, maxBuffer: size, signal: over },
  ).catch((err: Error & { stdout?: unknown }) => {
    // The error of a program that failed carries all it wrote, which is the picture, and must not get into the log.
    throw err.stdout === undefined ? err : new InvalidInput("That picture could not be unpacked.");
  });
  if (data.length !== size) throw new InvalidInput("That picture could not be unpacked.");
  // Small ones share their memory with other things, and this is handed to the thread for good.
  return { width, height, data: new Uint8Array(data) };
}

/** With everything as shares of the picture, whatever size it is shown at. */
function rowsOf(blocks: Reading[][], { width, height }: Pixels): PictureRow[] {
  const short = (n: number) => Math.round(n * 1e5) / 1e5, share = ([x, y]: Reading["from"]): PictureRow["from"] => [short(x / width), short(y / height)];
  return blocks.flatMap((rows, block) => rows.map(({ text, ends, from, along, across, upright }) => ({ text, block, from: share(from), along: share(along), across: share(across), ends: ends.map(short), ...(upright && { upright }) })));
}

const endOf = (signal: AbortSignal) => new Promise<never>((_, reject) => { signal.addEventListener("abort", () => reject(signal.reason as Error), { once: true }); });

/** `program` is what the thread runs, `patience` how long somebody waits at most, and `rest` how long the thread stays without anything to do. It takes a third of a second to start and holds on to a lot of memory. Both in milliseconds. */
export function pictureReader({ program, unpack, patience, rest }: { program: string; unpack: (jpeg: Buffer, over: AbortSignal) => Promise<Pixels>; patience: number; rest: number }) {
  const inTurn = atOnce(1), own = new Map<string, number>();
  let taken = 0, thread: Worker | null = null, resting: NodeJS.Timeout | undefined;

  const stop = () => { void thread?.terminate(); thread = null; };

  function start(): Worker {
    const started = new Worker(program);
    // Without somebody who listens, one that fails between two pictures would take the whole server along.
    started.on("error", () => { if (thread === started) thread = null; });
    return started;
  }

  async function read(picture: Pixels, tooLong: AbortSignal): Promise<Reading[][]> {
    clearTimeout(resting);
    const asked = (thread ??= start());
    asked.ref();
    try {
      // Fails along with the thread.
      const answer = once(asked, "message", { signal: tooLong });
      asked.postMessage(picture, [picture.data.buffer as ArrayBuffer]);
      return ((await answer) as [Reading[][]])[0];
    } catch (err) {
      // Nothing else ends a reading that takes too long.
      stop();
      throw err;
    } finally {
      asked.unref();
      resting = setTimeout(stop, rest).unref();
    }
  }

  /** `gone` is when nobody waits for the answer anymore. The upload only begins once there is a place for it, and ends along with that. */
  return async function readPicture(userId: string, gone: AbortSignal, upload: (over: AbortSignal) => Promise<Buffer>): Promise<PictureRow[]> {
    if (!existsSync(program)) throw new InvalidInput("This copy of Zuke has no text recognition.");
    const mine = own.get(userId) ?? 0;
    if (taken >= PLACES || mine >= PLACES_EACH) throw new NoPlace();
    taken++;
    own.set(userId, mine + 1);
    const tooLong = AbortSignal.timeout(patience), over = AbortSignal.any([gone, tooLong]), ended = endOf(over);
    const work = Promise.race([upload(over), ended]).then((jpeg) => inTurn(async () => {
      const picture = await unpack(jpeg, over);
      over.throwIfAborted();
      return rowsOf(await read(picture, tooLong), picture);
    }, over));
    // One that waits is out of the line at once. A reading nobody waits for still goes on to its end, and keeps the place it has among all.
    void work.catch(() => {}).then(() => { taken--; });
    try {
      return await Promise.race([work, ended]);
    } catch (err) {
      if (gone.aborted) throw new InvalidInput("The page is gone.");
      throw tooLong.aborted ? new InvalidInput("Reading the picture took too long.") : err;
    } finally {
      const left = own.get(userId)! - 1;
      if (left) own.set(userId, left);
      else own.delete(userId);
    }
  };
}

export const readPicture = pictureReader({ program: path.join(process.cwd(), "dist", "ocr", "thread.mjs"), unpack: unpackJpeg, patience: 45_000, rest: 5 * 60_000 });
