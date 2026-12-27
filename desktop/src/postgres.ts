import { execFile, spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { appendFile, mkdir, mkdtemp, readFile, rename, rm, rmdir, stat, symlink, truncate, unlink, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import path from "node:path";
import { promisify } from "node:util";

/**
 * The database. A PostgreSQL of Zuke's own, which keeps its files in the data
 * folder, listens on this computer only, and takes a free port at every start,
 * so that another PostgreSQL never gets in the way.
 */

const windows = process.platform === "win32";
const USER = "zuke";

const SETTINGS = `
# Set by Zuke.
listen_addresses = '127.0.0.1'
unix_socket_directories = ''
timezone = 'UTC'
jit = off
`;

/** What somebody has set for a PostgreSQL of their own, such as PGDATA, would mislead this one. */
const environment = () => ({ ...Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^PG/i.test(name))), LC_ALL: "C" });

/** Ends with the program itself, not with its output, which the database it started may hold on to. */
function run(program: string, args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(program, args, { env: environment(), stdio: ["ignore", "ignore", "pipe"], windowsHide: true });
    let said = "";
    child.stderr.setEncoding("utf8").on("data", (text: string) => { said += text; });
    child.on("error", reject);
    child.on("exit", (code) => {
      child.stderr.destroy();
      if (code === 0) resolve();
      else reject(new Error(said.trim().split("\n").at(-1) || `${path.basename(program)} ended with ${code}`));
    });
  });
}

export function freePort(wanted = 0, host = "127.0.0.1"): Promise<number | null> {
  return new Promise((resolve) => {
    const server = createServer().once("error", () => resolve(null));
    server.listen(wanted, host, () => {
      const { port } = server.address() as { port: number };
      server.close(() => resolve(port));
    });
  });
}

/**
 * PostgreSQL cannot open a path with letters that the language of Windows does
 * not have, such as a user name in Japanese on an English one. It gets there
 * through links without any.
 *
 * They are in a folder that every user of the computer can write to. Whoever
 * makes a folder in there is the only one who can change what it leads to, so
 * each start makes a new one, under a name that nobody else can have taken.
 */
async function readable(programs: string, home: string): Promise<{ programs: string; home: string; forgetOld?: () => Promise<void> }> {
  if (!windows || /^[\x20-\x7e]*$/.test(programs + home)) return { programs, home };
  const note = path.join(home, "postgres.links"), before = await readFile(note, "utf8").catch(() => "");
  const links = await mkdtemp(path.join(process.env.ProgramData ?? "C:\\ProgramData", "Zuke-"));
  await writeFile(note, links);
  const made = { programs: path.join(links, "programs"), home: path.join(links, "home") };
  await symlink(programs, made.programs, "junction");
  await symlink(home, made.home, "junction");
  return {
    ...made,
    async forgetOld() {
      if (!before) return;
      // Each link by itself. Deleting a folder with all that is in it could go through them.
      for (const name of ["programs", "home"]) await unlink(path.join(before, name)).catch(() => {});
      await rmdir(before).catch(() => {});
    },
  };
}

/** A virus scanner can hold on to files for a moment after they were written. */
async function renamePatiently(from: string, to: string) {
  for (let left = 20; ; left--) {
    try {
      return await rename(from, to);
    } catch (err) {
      if (!windows || left === 0) throw err;
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
  }
}

export type Database = { url: string; stop: () => Promise<void> };

/** `programs` is the folder PostgreSQL is in, `home` the one where Zuke keeps everything. */
export async function startPostgres(programs: string, home: string, password: string): Promise<Database> {
  const { programs: installed, home: from, forgetOld } = await readable(programs, home);
  const at = (name: string) => path.join(installed, "bin", windows ? `${name}.exe` : name);
  const name = "postgres", folder = path.join(home, name), log = path.join(home, "postgres.log");
  const control = (...args: string[]) => run(at("pg_ctl"), [args[0]!, "-D", path.join(from, name), "-w", ...args.slice(1)]);

  if (!existsSync(folder)) {
    // Made under another name first, so that one cut short is never taken for a database.
    const fresh = `${name}.new`, secret = "postgres.password";
    await rm(path.join(home, fresh), { recursive: true, force: true });
    await mkdir(path.join(home, fresh), { mode: 0o700 });
    await writeFile(path.join(home, secret), password, { mode: 0o600 });
    try {
      await run(at("initdb"), ["-D", path.join(from, fresh), "-U", USER, `--pwfile=${path.join(from, secret)}`, "-A", "scram-sha-256", "-E", "UTF8", "--locale=C", "--locale-provider=builtin", "--builtin-locale=C.UTF-8"]);
    } finally {
      await rm(path.join(home, secret), { force: true });
    }
    await appendFile(path.join(home, fresh, "postgresql.conf"), SETTINGS);
    await renamePatiently(path.join(home, fresh), folder);
  }

  // Left over when Zuke or the computer was cut off. The database may still run, or another program may have its number by now, which must not be told to stop.
  const note = path.join(folder, "postmaster.pid");
  const pid = Number((await readFile(note, "utf8").catch(() => "")).split("\n")[0]);
  if (pid) {
    // On Windows only a PostgreSQL can be told to stop this way.
    const command = windows ? folder : (await promisify(execFile)("ps", ["-ww", "-o", "command=", "-p", String(pid)]).catch(() => ({ stdout: "" }))).stdout;
    if (command.includes(folder)) await control("stop", "-m", "fast", "-t", "60").catch(() => {});
    else await rm(note, { force: true });
  }
  await forgetOld?.();

  if (((await stat(log).catch(() => null))?.size ?? 0) > 5_000_000) await truncate(log);
  for (let left = 2; ; left--) {
    const port = await freePort();
    try {
      // The longest it takes is after the power went out, when it goes through what it had not finished.
      await control("start", "-l", path.join(from, "postgres.log"), "-t", "300", "-o", `-p ${port}`);
      return { url: `postgres://${USER}:${password}@127.0.0.1:${port}/postgres`, stop: () => control("stop", "-m", "fast", "-t", "60") };
    } catch (err) {
      // Somebody else may have taken the port in between.
      if (left > 0) continue;
      const last = (await readFile(log, "utf8").catch(() => "")).trim().split("\n").at(-1);
      throw new Error(`The database did not start. ${last || (err as Error).message}`);
    }
  }
}
