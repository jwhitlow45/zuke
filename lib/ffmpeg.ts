import { execFile } from "node:child_process";
import { promisify } from "node:util";

const run = promisify(execFile);
type Limits = { timeout?: number; maxBuffer?: number };

/** Runs ffmpeg, and gives back what it made and what it said. */
export async function runFfmpeg(args: string[], { input, timeout = 60_000, maxBuffer = 8 * 1024 * 1024 }: Limits & { input?: Buffer } = {}): Promise<{ stdout: Buffer; stderr: Buffer }> {
  const running = run("ffmpeg", ["-nostdin", ...args], { encoding: "buffer", timeout, maxBuffer });
  // One that stops early closes this, and says why by itself.
  running.child.stdin?.on("error", () => {}).end(input);
  try {
    return await running;
  } catch (err) {
    throw (err as { code?: unknown }).code === "ENOENT" ? new Error("ffmpeg is not installed here. It is included in the Docker image.") : err;
  }
}

/** What ffmpeg makes of something. It writes to a pipe, and reads from one what it is given here. */
export const ffmpeg = async (args: string[], input?: Buffer, limits: Limits = {}) => (await runFfmpeg(["-v", "error", ...args, "pipe:1"], { input, ...limits })).stdout;
