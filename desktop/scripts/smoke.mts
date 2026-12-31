/**
 * Uses a packed app the way somebody would: starts it for the first time, makes
 * an account, quits, starts it again, cuts it off, keeps it from starting, and
 * signs in after all that.
 * Everything it keeps goes to a folder with Japanese in its name, since user
 * names can have that. Called with the path of the program to start.
 *
 * With a folder of installers of a higher version as well, it tries an update
 * instead. That one uses the folder Zuke usually keeps everything in, because
 * Windows starts the new version as if somebody had clicked it.
 */
import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync, type ChildProcess } from "node:child_process";
import { createReadStream, existsSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { homedir, tmpdir } from "node:os";
import path from "node:path";

const program = path.resolve(process.argv[2]!), newer = process.argv[3];
const windows = process.platform === "win32", mac = process.platform === "darwin";
const usual = windows ? path.join(process.env.LOCALAPPDATA!, "Zuke") : path.join(homedir(), ".local/share/zuke");
const home = newer ? usual : path.join(mkdtempSync(path.join(tmpdir(), "zuke-")), "漬け物 のフォルダ");
const env = { ...process.env, ...(!newer && { ZUKE_DATA: home }) };
const resources = path.join(path.dirname(program), mac ? "../Resources" : "resources");
const DEBUG = 9339;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const log = () => (existsSync(path.join(home, "zuke.log")) ? readFileSync(path.join(home, "zuke.log"), "utf8") : "");

/** An error counts as "not yet", since a window that is still opening answers nothing or half. */
async function until<T>(what: string, look: () => T | Promise<T>, seconds = 60): Promise<NonNullable<T>> {
  for (const end = Date.now() + seconds * 1000; ; await sleep(200)) {
    let cause: unknown;
    try {
      const found = await look();
      if (found) return found;
    } catch (err) {
      cause = err;
    }
    if (Date.now() > end) throw new Error(`${what} did not happen within ${seconds} seconds`, { cause });
  }
}

const start = (...args: string[]) => spawn(program, [`--remote-debugging-port=${DEBUG}`, ...args], { env, stdio: "ignore" });
const over = (child: ChildProcess) => until("the end of the app", () => child.exitCode !== null || child.signalCode !== null);

/** The address that the newest start says it is at. */
async function ready(starts: number): Promise<string> {
  const lines = await until("the start", () => { const at = [...log().matchAll(/ is at (http:\S+)/g)]; return at.length >= starts ? at : null; }, 180);
  return lines.at(-1)![1]!;
}

async function ask(address: string, body?: object, cookie?: string) {
  const headers = { ...(cookie && { cookie }), ...(body && { "content-type": "application/json", origin: new URL(address).origin }) };
  const reply = await fetch(address, { headers, ...(body && { method: "POST", body: JSON.stringify(body) }), redirect: "manual" });
  return { status: reply.status, text: await reply.text(), cookie: reply.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ") };
}

const pages = async () => ((await (await fetch(`http://127.0.0.1:${DEBUG}/json/list`)).json()) as { type: string; url: string; webSocketDebuggerUrl: string }[]).filter((p) => p.type === "page");

/** Runs something in the page that the window shows. */
async function inWindow(code: string): Promise<unknown> {
  const socket = new WebSocket((await pages())[0]!.webSocketDebuggerUrl);
  await new Promise((resolve) => socket.addEventListener("open", resolve, { once: true }));
  const answer = new Promise<string>((resolve) => socket.addEventListener("message", (event) => resolve(String(event.data)), { once: true }));
  socket.send(JSON.stringify({ id: 1, method: "Runtime.evaluate", params: { expression: code, awaitPromise: true, returnByValue: true } }));
  const { result } = JSON.parse(await answer) as { result: { result: { value: unknown }; exceptionDetails?: { exception?: { description?: string } } } };
  socket.close();
  if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description);
  return result.result.value;
}

const account = { username: "smoke", password: "a long password" };
const signIn = async (origin: string) => assert.equal((await ask(`${origin}/api/login`, account)).status, 200, "the account is gone");
let app: ChildProcess | null = null;
let since = Date.now();
const passed = (what: string) => { console.log(`${what} (${((Date.now() - since) / 1000).toFixed(1)} s)`); since = Date.now(); };

async function signUp(origin: string): Promise<string> {
  const { status, text, cookie } = await ask(`${origin}/api/signup`, { ...account, timezone: "Asia/Tokyo" });
  assert.equal(status, 200, text);
  return cookie;
}

async function tryEverything() {
  // An AppImage has them inside.
  if (existsSync(resources)) for (const [name, flag] of [["ffmpeg", "-version"], ["yt-dlp", "--version"]] as const) execFileSync(path.join(resources, "tools", name), [flag], { stdio: "ignore", timeout: 120_000 });
  passed("the programs that come along run");

  app = start();
  let origin = await ready(1);
  await until("the page for a new account", async () => (await pages())[0]?.url === `${origin}/setup`);
  passed("the first start shows how to make an account");

  const cookie = await signUp(origin);
  for (const page of ["/welcome", "/icons/jar/192.png", "/app.webmanifest"]) assert.equal((await ask(origin + page, undefined, cookie)).status, 200, page);
  passed("an account was made");

  const picture = readFileSync(path.join(import.meta.dirname, "../../tests/fixtures/row.jpg"));
  assert.match(await (await fetch(`${origin}/api/picture`, { method: "POST", headers: { cookie, origin }, body: picture })).text(), /駅前の喫茶店で待っています/);
  passed("it reads the text in a picture");

  assert.deepEqual(await inWindow("typeof require + ' ' + typeof window.zukeDesktop.state"), "undefined function");
  assert.equal(((await inWindow("window.zukeDesktop.state()")) as { folder: string }).folder, home);
  // Asks the person at the computer on a Mac, so only where nobody sits.
  if (process.env.CI) for (const on of [true, false]) assert.equal(((await inWindow(`window.zukeDesktop.openAtLogin(${on})`)) as { openAtLogin: boolean }).openAtLogin, on, "opening at login");
  passed("the window can reach the app, and nothing else");

  await over(start());
  passed("a second one leaves it to the first");

  await over(start("--quit"));
  await over(app);
  assert.ok(!existsSync(path.join(home, "postgres/postmaster.pid")), "the database still runs");
  passed("it quits when told to");

  app = start("--hidden");
  assert.equal(await ready(2), origin, "the address changed");
  await signIn(origin);
  assert.deepEqual(await pages(), []);
  passed("it starts again without its window");

  // Not `execFileSync`: it fails when one of the app's processes ends by itself before its turn. The next line waits for the app.
  if (windows) spawnSync("taskkill", ["/F", "/T", "/PID", String(app.pid)], { stdio: "ignore" });
  else app.kill("SIGKILL");
  await over(app);
  app = start();
  origin = await ready(3);
  await signIn(origin);
  passed("it recovers from being cut off");

  await over(start("--quit"));
  await over(app);
  assert.ok(!/ went wrong|could not start/.test(log()), "the log has trouble in it");
  const keys = path.join(home, "keys.json");
  renameSync(keys, `${keys}.away`);
  app = start();
  await until("the page that says so", async () => /Zuke could not start\.\s+\S.*keys\.json is missing/.test(String(await inWindow("document.body.innerText"))));
  renameSync(`${keys}.away`, keys);
  await inWindow("document.querySelector('[href=\"zuke:retry\"]').click()");
  await signIn(await ready(4));
  await until("the site", async () => (await pages())[0]?.url.startsWith(origin));
  passed("it says when it cannot start, and tries again");

  // On Linux it can only be found by a name that servers of other projects have too, so not on somebody's own computer.
  if (mac || (!windows && process.env.CI)) {
    const { port } = new URL(origin), told: string[] = [];
    const [find, ...how] = mac ? ["lsof", "-t", `-iTCP:${port}`, "-sTCP:LISTEN"] : ["pgrep", "-f", "^next-server"];
    process.kill(Number(execFileSync(find!, how, { encoding: "utf8" })), "SIGKILL");
    const stranger = await until("the free port", () => new Promise<Server | null>((resolve) => {
      const server = createServer((req, res) => { if (req.headers.cookie) told.push(req.url!); res.setHeader("content-type", "application/json").end('{"ok":true}'); });
      server.once("error", () => resolve(null)).listen(Number(port), "127.0.0.1", () => resolve(server));
    }), 2);
    try {
      await until("its answer", async () => (await ask(`${origin}/api/health`)).text === '{"ok":true}', 2);
      for (let i = 0; i < 12; i++, await sleep(250)) assert.equal(await inWindow('fetch("/api/health").then(() => "sent", () => "held back")'), "held back");
      assert.deepEqual(told, [], "the window sent its cookies to another program");
    } finally {
      stranger.closeAllConnections();
      await new Promise((resolve) => stranger.close(resolve));
    }
    await until("the server again", async () => (await inWindow('fetch("/api/health").then((r) => r.status)')) === 200);
    await signIn(origin);
    passed("another program on its port gets nothing");
  }

  await over(start("--quit"));
  await over(app);
  passed("all done");
}

async function tryUpdate(installers: string) {
  const server = createServer((req, res) => {
    const file = path.join(installers, path.basename(new URL(req.url!, "http://x").pathname));
    if (!existsSync(file)) return void res.writeHead(404).end();
    createReadStream(file).pipe(res);
  }).listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  writeFileSync(path.join(resources, "app-update.yml"), `provider: generic\nurl: http://127.0.0.1:${(server.address() as AddressInfo).port}/\nupdaterCacheDirName: zuke-updater\n`);

  app = start();
  await signUp(await ready(1));
  passed("the old version has an account");
  const { version } = await until("the download", async () => ((await inWindow("window.zukeDesktop.state()")) as { update: { version: string } | null }).update, 180);
  assert.equal(version, "99.0.0");
  passed("the new version was found and downloaded");
  await inWindow("void window.zukeDesktop.update()");
  await until("the new version", () => / Zuke 99\.0\.0 is at /.test(log()), 180);
  await signIn(await ready(2));
  passed("it runs, and the account is still there");
  await over(spawn(process.env.APPIMAGE ?? program, ["--quit"], { env, stdio: "ignore" }));
  assert.ok(!existsSync(path.join(home, "postgres/postmaster.pid")), "the database still runs");
  server.close();
  passed("all done");
}

try {
  await (newer ? tryUpdate(path.resolve(newer)) : tryEverything());
  rmSync(newer ? home : path.dirname(home), { recursive: true, force: true, maxRetries: 10, retryDelay: 500 });
} catch (err) {
  console.error(err);
  for (const name of ["zuke.log", "postgres.log"]) if (existsSync(path.join(home, name))) console.error(`--- ${name}\n${readFileSync(path.join(home, name), "utf8").split("\n").slice(-60).join("\n")}`);
  if ((app as ChildProcess | null)?.exitCode === null) spawn(program, ["--quit"], { env, stdio: "ignore" });
  process.exitCode = 1;
}
