import { execFile } from "node:child_process";
import { promisify } from "node:util";

const run = promisify(execFile);

/** What ffmpeg makes of something. It writes to a pipe, and reads from one what it is given here. */
export async function ffmpeg(args: string[], input?: Buffer, { timeout = 60_000, maxBuffer = 8 * 1024 * 1024 } = {}): Promise<Buffer> {
  const running = run("ffmpeg", ["-nostdin", "-v", "error", ...args, "pipe:1"], { encoding: "buffer", timeout, maxBuffer });
  // One that stops early closes this, and says why by itself.
  running.child.stdin?.on("error", () => {}).end(input);
  try {
    return (await running).stdout;
  } catch (err) {
    throw (err as { code?: unknown }).code === "ENOENT" ? new Error("ffmpeg is not installed here. It is included in the Docker image.") : err;
  }
}
