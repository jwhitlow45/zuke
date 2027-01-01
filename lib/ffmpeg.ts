import { execFile } from "node:child_process";
import { promisify } from "node:util";

const run = promisify(execFile);
type Limits = { timeout?: number; maxBuffer?: number; /** Ends it when nobody waits for it anymore. */ signal?: AbortSignal };

/** Runs ffmpeg, and gives back what it made and what it said. */
export async function runFfmpeg(args: string[], { input, timeout = 60_000, maxBuffer = 8 * 1024 * 1024, signal }: Limits & { input?: Buffer } = {}): Promise<{ stdout: Buffer; stderr: Buffer }> {
  // Asked to end, it can first finish what it is at. There is nothing it would have to put in order.
  const running = run("ffmpeg", ["-nostdin", ...args], { encoding: "buffer", timeout, maxBuffer, killSignal: "SIGKILL" });
  // Given the signal, Node would only ask, no longer look at the time, and not wait for the end.
  const end = () => { running.child.kill("SIGKILL"); };
  if (signal?.aborted) end(); else signal?.addEventListener("abort", end, { once: true });
  // One that stops early closes this, and says why by itself.
  running.child.stdin?.on("error", () => {}).end(input);
  try {
    return await running;
  } catch (err) {
    throw (err as { code?: unknown }).code === "ENOENT" ? new Error("ffmpeg is not installed here. It is included in the Docker image.") : err;
  } finally {
    signal?.removeEventListener("abort", end);
  }
}

/** What ffmpeg makes of something. It writes to a pipe, and reads from one what it is given here. */
export const ffmpeg = async (args: string[], input?: Buffer, limits: Limits = {}) => (await runFfmpeg(["-v", "error", ...args, "pipe:1"], { input, ...limits })).stdout;
