import { execFile } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";

/** Makes recordings of single words from different places sound alike: as loud as each other, and without the silence around them. */

const run = promisify(execFile);

/** What single words are recorded as. Without this list a file could be a playlist that sends ffmpeg to other addresses. */
const KINDS = "wav,mp3,ogg,flac";
const RATE = 44_100;
/** In decibels: how loud a word is all in all, and what its loudest moment stays under. */
const LOUD = -20, PEAK = -1.5, HIGHEST = -1;
/** This much quieter than the loudest moment is silence, or the noise of the room. */
const SILENCE = 40;
/** In seconds. Longer than anybody takes for a word or a set phrase, so more than that was recorded. */
const SHORTEST = 0.12, LONGEST = 5;

/** The recording has no word in it, or a lot more than one. */
export class Unusable extends Error {}

type Levels = { mean: number; peak: number; seconds: number };

async function ffmpeg(file: string, filters: string, out: string[]): Promise<{ stdout: Buffer; levels: Levels }> {
  try {
    const { stdout, stderr } = await run("ffmpeg", [
      "-nostdin", "-hide_banner", "-protocol_whitelist", "file", "-format_whitelist", KINDS, "-t", "30", "-i", file, "-map", "0:a:0", "-map_metadata", "-1",
      "-af", `aresample=${RATE},aformat=channel_layouts=mono,${filters}volumedetect`, ...out,
    ], { encoding: "buffer", timeout: 30_000, maxBuffer: 4 * 1024 * 1024 });
    // The last ones, since ffmpeg can start over within the first moments, and then also says what it had by then.
    const said = stderr.toString("utf8"), number = (name: string) => Number([...said.matchAll(new RegExp(`${name}: (-?[\\d.]+)`, "g"))].at(-1)?.[1] ?? "-Infinity");
    return { stdout, levels: { mean: number("mean_volume"), peak: number("max_volume"), seconds: number("n_samples") / RATE } };
  } catch (err) {
    const e = err as { code?: string | number | null; killed?: boolean };
    if (e.code === "ENOENT") throw new Error("ffmpeg is not installed here. It is included in the Docker image.");
    throw typeof e.code === "number" || e.killed ? new Unusable("The recording could not be read.") : err;
  }
}

/** An MP3 of the word alone. `tags` go into the file, so that whoever made the recording is named wherever the card ends up. */
export async function evenOut(sound: Buffer, tags: Record<string, string>): Promise<Buffer> {
  const folder = await mkdtemp(path.join(tmpdir(), "zuke-word-"));
  try {
    const file = path.join(folder, "word");
    await writeFile(file, sound);
    const { levels: raw } = await ffmpeg(file, "", ["-f", "null", "-"]);
    if (!(raw.peak > -60)) throw new Unusable("The recording is silent.");
    const start = (kept: number) => `silenceremove=start_periods=1:start_silence=${kept}:start_threshold=${raw.peak - SILENCE}dB,`;
    const word = `${start(0.05)}areverse,${start(0.1)}areverse,`;
    const { levels } = await ffmpeg(file, word, ["-f", "null", "-"]);
    if (!(levels.seconds >= SHORTEST && levels.seconds <= LONGEST)) throw new Unusable(`The recording is ${levels.seconds.toFixed(1)} seconds long.`);
    let louder = Math.min(LOUD - levels.mean, PEAK - levels.peak);
    for (;;) {
      const { stdout } = await ffmpeg(file, `${word}volume=${louder.toFixed(2)}dB,`, [
        ...Object.entries(tags).flatMap(([name, value]) => ["-metadata", `${name}=${value}`]), "-id3v2_version", "3", "-c:a", "libmp3lame", "-b:a", "64k", "-f", "mp3", "pipe:1",
      ]);
      // Packed as an MP3, the loudest moment can come out a little louder.
      const made = path.join(folder, "made");
      await writeFile(made, stdout);
      const over = (await ffmpeg(made, "", ["-f", "null", "-"])).levels.peak - HIGHEST;
      if (over < 0) return stdout;
      louder -= over + 0.3;
    }
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}
