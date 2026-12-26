import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { chmod, copyFile, mkdir, readdir, readFile, rename, rm, symlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";

const run = promisify(execFile);

/**
 * yt-dlp reads websites, which change often, and an old one stops working long
 * before there is a new Zuke. So the app looks for a newer one once a day.
 */

/** The build whose files lie ready in a folder starts in a tenth of the time on macOS, where the other one is checked for viruses at every start. */
const BUILDS: Record<string, string> = { "win32-x64": "yt-dlp_win.zip", "darwin-arm64": "yt-dlp_macos.zip", "darwin-x64": "yt-dlp_macos.zip", "linux-x64": "yt-dlp_linux", "linux-arm64": "yt-dlp_linux_aarch64" };
export const program = process.platform === "win32" ? "yt-dlp.exe" : "yt-dlp";

/** Windows has a tar that reads zip files too. The one Git brings along is often found first and does not. */
export const tar = process.platform === "win32" ? path.join(process.env.SystemRoot ?? "C:\\Windows", "System32", "tar.exe") : "tar";

/** `file` is one of BUILDS. */
export async function unpackYtDlp(file: string, folder: string): Promise<void> {
  if (!file.endsWith(".zip")) await copyFile(file, path.join(folder, program));
  else {
    await run(tar, ["-xf", file, "-C", folder]);
    if (process.platform !== "win32") await rename(path.join(folder, "yt-dlp_macos"), path.join(folder, program));
  }
  await chmod(path.join(folder, program), 0o755);
}

const RELEASES = "https://github.com/yt-dlp/yt-dlp/releases";

async function get(address: string): Promise<Buffer> {
  const reply = await fetch(address, { signal: AbortSignal.timeout(10 * 60_000) });
  if (!reply.ok) throw new Error(`${address} answered with status ${reply.status}`);
  return Buffer.from(await reply.arrayBuffer());
}

async function versionIn(folder: string): Promise<string | null> {
  return run(path.join(folder, program), ["--version"], { timeout: 60_000, windowsHide: true }).then(({ stdout }) => stdout.trim(), () => null);
}

/**
 * Puts a newer yt-dlp than the app's own in `current`, a folder that comes
 * first on the PATH of Zuke. Each version has a folder of its own, since
 * Windows cannot replace a program while it runs.
 */
export async function renewYtDlp(own: string, tools: string, log: (message: string) => void): Promise<void> {
  const build = BUILDS[`${process.platform}-${process.arch}`];
  if (!build) return;
  const newest = (await fetch(`${RELEASES}/latest`, { method: "HEAD", redirect: "manual", signal: AbortSignal.timeout(30_000) })).headers.get("location")?.split("/").at(-1);
  if (!newest || !/^\d{4}\.\d{2}\.\d{2}(\.\d+)?$/.test(newest)) return;
  const current = path.join(tools, "current");
  if (newest === ((await versionIn(current)) ?? (await versionIn(own)))) return;

  const folder = path.join(tools, newest), download = path.join(tools, build);
  await rm(folder, { recursive: true, force: true });
  await mkdir(folder, { recursive: true });
  const from = `${RELEASES}/download/${newest}`;
  const [file, sums] = await Promise.all([get(`${from}/${build}`), get(`${from}/SHA2-256SUMS`)]);
  const wanted = sums.toString("utf8").split("\n").find((line) => line.endsWith(`  ${build}`))?.split(" ")[0];
  if (createHash("sha256").update(file).digest("hex") !== wanted) throw new Error(`yt-dlp ${newest} arrived damaged`);
  await writeFile(download, file);
  await unpackYtDlp(download, folder);
  await rm(download);
  if ((await versionIn(folder)) !== newest) throw new Error(`yt-dlp ${newest} does not run here`);

  await rm(current, { recursive: true, force: true });
  await symlink(folder, current, "junction");
  log(`yt-dlp is now ${newest}`);
  // One that is still running stays until the next time.
  for (const old of await readdir(tools)) if (![newest, "current"].includes(old)) await rm(path.join(tools, old), { recursive: true, force: true }).catch(() => {});
}
