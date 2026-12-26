/**
 * Puts everything the app needs beside its own code in `bundle`: Zuke's server,
 * built before with `pnpm build` in the folder above, and the programs in
 * programs.json for the computer this runs on. With "server" or "programs" it
 * does only that half.
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { chmod, copyFile, cp, mkdir, readdir, readFile, readlink, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import programs from "../programs.json" with { type: "json" };
import { tar, unpackYtDlp } from "../src/ytDlp.ts";

const desktop = path.join(import.meta.dirname, ".."), root = path.join(desktop, "..");
const bundle = path.join(desktop, "bundle"), downloads = path.join(desktop, "downloads");
const target = `${process.platform}-${process.arch}`;
const windows = process.platform === "win32";
const exe = windows ? ".exe" : "";

/** GitHub is out of breath now and then, and says so with a 503 that is over a moment later. */
async function download(address: string): Promise<Buffer> {
  for (let left = 4; ; left--) {
    const reply = await fetch(address).catch((err: Error) => err);
    if (!(reply instanceof Error) && reply.ok) return Buffer.from(await reply.arrayBuffer());
    if (left === 0) throw new Error(`${address}: ${reply instanceof Error ? reply.message : `status ${reply.status}`}`);
    await new Promise((resolve) => setTimeout(resolve, (5 - left) * 5000));
  }
}

/** The file, from an earlier run when it is still there. Nothing is used that is not exactly what programs.json names. */
async function obtain(address: string, sha256: string): Promise<string> {
  const file = path.join(downloads, path.basename(address));
  const sum = async () => createHash("sha256").update(await readFile(file)).digest("hex");
  if (existsSync(file) && (await sum()) === sha256) return file;
  await writeFile(file, await download(address));
  if ((await sum()) !== sha256) throw new Error(`${address} is not the file that programs.json names.`);
  return file;
}

async function program(name: keyof typeof programs): Promise<string> {
  const { from, targets } = programs[name];
  const found = (targets as Record<string, string[]>)[target];
  if (!found) throw new Error(`There is no ${name} for ${target} in programs.json.`);
  return obtain(from + found[0], found[1]!);
}

async function unpack(archive: string): Promise<string> {
  const folder = path.join(downloads, "unpacked", path.basename(archive));
  await rm(folder, { recursive: true, force: true });
  await mkdir(folder, { recursive: true });
  execFileSync(tar, ["-xf", archive, "-C", folder]);
  return folder;
}

/** What a running database never opens, most of it for people who build things with PostgreSQL. A third of it is a compiler that the settings turn off. */
const NEEDLESS = /^include|^lib[/\\](bitcode|pgxs|pkgconfig)|\.(a|lib|bc|json)$|LLVM|llvmjit|libecpg|libpgtypes|python|pltcl|plperl|^README|^LICENSE|^COPYRIGHT/i;
const KEPT = ["postgres", "initdb", "pg_ctl"].map((name) => name + exe);

async function postgres() {
  const unpacked = await unpack(await program("postgres"));
  const folder = path.join(unpacked, (await readdir(unpacked))[0]!), into = path.join(bundle, "postgres"), notices = path.join(bundle, "licenses", "postgresql");
  await rename(path.join(folder, "dependency-notices"), notices);
  await copyFile(path.join(folder, "COPYRIGHT"), path.join(notices, "COPYRIGHT"));
  await cp(folder, into, {
    recursive: true, verbatimSymlinks: true,
    filter: (from) => {
      const name = path.relative(folder, from);
      if (NEEDLESS.test(name)) return false;
      return !name.startsWith(`bin${path.sep}`) || KEPT.includes(path.basename(name)) || name.endsWith(".dll");
    },
  });
  if (windows) {
    // Microsoft's own libraries, which PostgreSQL expects to find on every computer and not every computer has. They come with Visual Studio, and may be passed on with a program.
    const vswhere = path.join(process.env["ProgramFiles(x86)"]!, "Microsoft Visual Studio", "Installer", "vswhere.exe");
    const found = execFileSync(vswhere, ["-latest", "-products", "*", "-find", "VC\\Redist\\MSVC\\*\\x64\\Microsoft.VC*.CRT\\vcruntime140.dll"], { encoding: "utf8" }).trim().split(/\r?\n/).sort().at(-1);
    if (!found) throw new Error("Visual Studio's libraries are not here.");
    for (const name of ["msvcp140.dll", "vcruntime140.dll", "vcruntime140_1.dll"]) await copyFile(path.join(path.dirname(found), name), path.join(into, "bin", name));
  }
}

async function tools() {
  const into = path.join(bundle, "tools");
  await mkdir(into);
  const ffmpeg = path.join(into, `ffmpeg${exe}`);
  await copyFile(path.join(await unpack(await program("ffmpeg")), `ffmpeg${exe}`), ffmpeg);
  await chmod(ffmpeg, 0o755);
  await unpackYtDlp(await program("yt-dlp"), into);
}

async function licenses() {
  const folder = path.join(bundle, "licenses");
  await copyFile(path.join(root, "LICENSE"), path.join(folder, "Zuke.txt"));
  const ffmpeg = `https://raw.githubusercontent.com/jellyfin/jellyfin-ffmpeg/v${programs.ffmpeg.version}/COPYING.GPLv3`;
  const ytDlp = `https://raw.githubusercontent.com/yt-dlp/yt-dlp/${programs["yt-dlp"].version}`;
  for (const [address, name] of [[ffmpeg, "ffmpeg.txt"], [`${ytDlp}/LICENSE`, "yt-dlp.txt"], [`${ytDlp}/THIRD_PARTY_LICENSES.txt`, "yt-dlp-parts.txt"]] as const) await writeFile(path.join(folder, name), await download(address));
  await writeFile(path.join(folder, "README.txt"), [
    "Zuke comes with these programs. Their licenses are in this folder, and their source code is at these addresses.",
    "",
    "Zuke: https://github.com/jwhitlow45/zuke",
    `PostgreSQL ${programs.postgres.version}: https://github.com/theseus-rs/postgresql-binaries and https://www.postgresql.org/ftp/source/`,
    `ffmpeg ${programs.ffmpeg.version}: https://github.com/jellyfin/jellyfin-ffmpeg/tree/v${programs.ffmpeg.version}`,
    `yt-dlp ${programs["yt-dlp"].version}: https://github.com/yt-dlp/yt-dlp/tree/${programs["yt-dlp"].version}`,
    "Electron: https://github.com/electron/electron. Its license and those of Chromium are beside this folder, or beside the app.",
    "",
  ].join("\n"));
}

/** The same files as in the Docker image. */
async function server() {
  const into = path.join(bundle, "server"), built = path.join(root, ".next/standalone");
  if (existsSync(path.join(built, "node_modules/.pnpm"))) throw new Error("Install Zuke's packages and build it with pnpm_config_node_linker=hoisted set. Links between folders do not survive an installer.");
  await cp(built, into, { recursive: true, verbatimSymlinks: true });
  // Next calls some packages by a name of its own, which is a link to the real one.
  const named = path.join(into, ".next/node_modules");
  for (const name of await readdir(named)) {
    const link = path.join(named, name), real = JSON.stringify(path.basename(await readlink(link)));
    await rm(link);
    await mkdir(link);
    await writeFile(path.join(link, "package.json"), JSON.stringify({ name, exports: { import: "./index.mjs", default: "./index.cjs" } }));
    await writeFile(path.join(link, "index.mjs"), `export * from ${real};\nexport { default } from ${real};\n`);
    await writeFile(path.join(link, "index.cjs"), `module.exports = require(${real});\n`);
  }
  // Resizes pictures for a part of Next that Zuke does not use, and is the only thing here made for one kind of computer.
  for (const name of ["sharp", "@img"]) await rm(path.join(into, "node_modules", name), { recursive: true, force: true });
  await cp(path.join(root, ".next/static"), path.join(into, ".next/static"), { recursive: true });
  for (const name of ["db", "extension", "dist"]) await cp(path.join(root, name), path.join(into, name), { recursive: true });
  // Next copies the settings of whoever builds along.
  for (const name of await readdir(into)) if (name.startsWith(".env")) await rm(path.join(into, name));
}

// The server is the same everywhere, so on GitHub one computer builds it for all the others.
const wanted = process.argv[2] ?? "all";
if (wanted !== "programs") {
  await rm(path.join(bundle, "server"), { recursive: true, force: true });
  await server();
}
if (wanted !== "server") {
  for (const name of ["postgres", "tools", "licenses"]) await rm(path.join(bundle, name), { recursive: true, force: true });
  await mkdir(path.join(bundle, "licenses"), { recursive: true });
  await mkdir(downloads, { recursive: true });
  await Promise.all([postgres(), tools(), licenses()]);
  await rm(path.join(downloads, "unpacked"), { recursive: true, force: true });
}
