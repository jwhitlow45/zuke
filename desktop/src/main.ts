import { app, BrowserWindow, dialog, ipcMain, Menu, Notification, powerMonitor, session, shell, Tray, nativeImage, type IpcMainInvokeEvent } from "electron";
import { randomBytes } from "node:crypto";
import { appendFileSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { parseEnv } from "node:util";
import { proofOf } from "../../lib/crypto.ts";
import { WINDOW_COOKIE, type DesktopState } from "../../lib/desktopBridge.ts";
import { HIDDEN, openAtLogin, openedAtLogin, opensAtLogin } from "./login.ts";
import { freePort, startPostgres, type Database } from "./postgres.ts";
import { ask, Program } from "./program.ts";
import { putInPlace, updatePage, watchForUpdates, type Update } from "./updates.ts";
import { guard, openWindow, setMenu } from "./window.ts";
import { renewYtDlp } from "./ytDlp.ts";

/**
 * Zuke on one computer, without Docker. It runs what the containers do: the
 * server, the worker, and a database, and shows the server's pages in a window.
 * With the window closed all of it goes on, since the worker does the tracking.
 */

const mac = process.platform === "darwin", windows = process.platform === "win32";
const QUIT = "--quit";

/** Everything Zuke keeps. Not in the folder Windows copies from computer to computer, which is no place for a database. */
const home = process.env.ZUKE_DATA || (windows ? path.join(process.env.LOCALAPPDATA!, "Zuke") : mac ? path.join(app.getPath("appData"), "Zuke") : path.join(process.env.XDG_DATA_HOME || path.join(app.getPath("home"), ".local", "share"), "zuke"));
mkdirSync(home, { recursive: true, mode: 0o700 });
app.setPath("userData", path.join(home, "browser"));
const inHome = (...names: string[]) => path.join(home, ...names);
/** The programs and the server, which bundle.mts put together. */
const parts = app.isPackaged ? process.resourcesPath : path.join(app.getAppPath(), "bundle");
const picture = (name: string) => path.join(app.getAppPath(), "icons", name);

// --------------------------------------------------------------- small files

const LOG = inHome("zuke.log");
const trimLog = () => { if ((statSync(LOG, { throwIfNoEntry: false })?.size ?? 0) > 5_000_000) renameSync(LOG, `${LOG}.old`); };
trimLog();
const log = (message: string) => appendFileSync(LOG, `${new Date().toISOString()} ${message}\n`);

const read = <T extends object>(name: string): Partial<T> => {
  try {
    return JSON.parse(readFileSync(inHome(name), "utf8")) as T;
  } catch {
    return {};
  }
};
const write = (name: string, what: object) => writeFileSync(inHome(name), JSON.stringify(what, null, 2), { mode: 0o600 });

type Remembered = { port: number; bounds: Electron.Rectangle; toldAboutClosing: boolean };
const remembered = read<Remembered>("app.json");
const remember = (what: Partial<Remembered>) => write("app.json", Object.assign(remembered, what));

/** Made at the first start. Without them nobody can read what is stored here, so they are never made anew while a database is there. */
function keys(): { appSecret: string; password: string } {
  const known = read<{ appSecret: string; password: string }>("keys.json");
  if (known.appSecret && known.password) return known as Required<typeof known>;
  if (statSync(inHome("postgres"), { throwIfNoEntry: false })) throw new Error(`${inHome("keys.json")} is missing or damaged. It holds the keys to the database beside it.`);
  const made = { appSecret: randomBytes(32).toString("hex"), password: randomBytes(24).toString("hex") };
  write("keys.json", made);
  return made;
}

/** The settings from .env.example that somebody has put in a file of the same kind here, such as a TMDB_API_KEY. */
function chosen(): Record<string, string> {
  try {
    return parseEnv(readFileSync(inHome(".env"), "utf8")) as Record<string, string>;
  } catch {
    return {};
  }
}

// -------------------------------------------------------------- what it runs

const USUAL_PORT = 3939;
const START_WITHIN = 3 * 60_000;

let origin = "";
let environment: Record<string, string> = {};
let database: Database | null = null;
let programs: Program[] = [];

/**
 * Whether Zuke's own server answers there. Every user of the computer can take
 * a port that is free, also in the moment before the server has it, and would
 * get the cookie of whoever is signed in. So it has to know what only this
 * user can read.
 */
async function isZuke(address: string): Promise<boolean> {
  const question = randomBytes(16).toString("hex");
  const reply = await fetch(`${address}/api/health?prove=${question}`, { signal: AbortSignal.timeout(10_000) }).catch(() => null);
  if (!reply?.ok) return false;
  const { proof } = (await reply.json().catch(() => ({}))) as { proof?: unknown };
  return proof === proofOf(question, environment.APP_SECRET);
}

/** The window sends nothing to the port of a server that ended, until that one has it again. */
async function holdBack(): Promise<void> {
  if (!origin) return;
  const { webRequest } = session.defaultSession;
  webRequest.onBeforeRequest({ urls: [`${origin}/*`] }, (_request, answer) => answer({ cancel: true }));
  while (origin && !(await isZuke(origin))) await new Promise((resolve) => setTimeout(resolve, 250));
  webRequest.onBeforeRequest(null);
}

async function start(): Promise<void> {
  const { appSecret, password } = keys();
  database = await startPostgres(path.join(parts, "postgres"), home, password);
  const settings = chosen(), host = settings.APP_BIND || "127.0.0.1";
  // Kept, because the sign-in, the browser extension, and bookmarks all belong to one address.
  const wanted = Number(settings.APP_PORT) || remembered.port || USUAL_PORT;
  let port: number | null = null;
  for (let next = wanted; !port && next < wanted + 20; next++) port = await freePort(next, host);
  port ??= (await freePort())!;
  if (!remembered.port) remember({ port });

  // Windows writes it as Path, and would take a second PATH beside it for another variable.
  const PATH = Object.keys(process.env).find((name) => name.toUpperCase() === "PATH") ?? "PATH";
  environment = {
    ...(process.env as Record<string, string>), ...settings,
    [PATH]: [inHome("tools", "current"), path.join(parts, "tools"), process.env[PATH]].filter(Boolean).join(path.delimiter),
    NODE_ENV: "production", NEXT_TELEMETRY_DISABLED: "1", ZUKE_DESKTOP: "1", DATABASE_URL: database.url, APP_SECRET: appSecret,
    PORT: String(port), HOSTNAME: host, BACKUP_DIR: inHome("backups"), BOOK_DIR: inHome("books"),
  };
  const server = path.join(parts, "server");
  programs = [["server", "server.js"], ["worker", path.join("dist", "index.cjs")]].map(([name, file]) => new Program(name!, path.join(server, file!), server, environment, log, name === "server" ? () => void holdBack() : undefined).start());
  const address = `http://127.0.0.1:${port}`;
  for (const until = Date.now() + START_WITHIN; ; ) {
    if (await isZuke(address)) break;
    if (Date.now() > until) throw new Error("The server did not answer.");
    await new Promise((resolve) => setTimeout(resolve, 150));
  }
  await session.defaultSession.cookies.set({ url: address, name: WINDOW_COOKIE, value: "1", sameSite: "lax" });
  origin = address;
  log(`Zuke ${app.getVersion()} is at ${origin}`);
}

async function stop(): Promise<void> {
  await Promise.all(programs.map((program) => program.stop()));
  programs = [];
  await database?.stop().catch((err: Error) => log(`the database did not stop: ${err.message}`));
  database = null;
  origin = "";
}

let starting: Promise<void> | null = null;
let trouble: string | null = null;

/** Again after a failure too, from the button for it. */
function run(): Promise<void> {
  return (starting ??= start().then(
    () => { trouble = null; },
    async (err: Error) => {
      trouble = err.message;
      log(`could not start: ${err.stack ?? err.message}`);
      await stop();
      starting = null;
    },
  ).finally(() => { if (window) void show(window); }));
}

const LOOK_EVERY = 15_000;
const GIVE_UP_AFTER = 4;

/** The server and the worker start again by themselves. This is for when they cannot, such as without their database. */
async function lookAfter(): Promise<void> {
  for (let silent = 0; ; ) {
    await new Promise((resolve) => setTimeout(resolve, LOOK_EVERY));
    if (!origin || leaving) { silent = 0; continue; }
    const up = await isZuke(origin);
    silent = up ? 0 : silent + 1;
    if (silent < GIVE_UP_AFTER || leaving) continue;
    silent = 0;
    log("Zuke does not answer, so all of it starts again");
    await stop();
    starting = null;
    if (window) void show(window);
    await run();
  }
}

// ----------------------------------------------------------------- the window

let window: BrowserWindow | null = null;
let tray: Tray | null = null;

/** Handed over whole, because a packed app opens no page by its path (GrantFileProtocolExtraPrivileges in afterPack.mjs). */
const startPage = `data:text/html;base64,${readFileSync(path.join(app.getAppPath(), "src", "start.html"), "base64")}`;
const show = (into: BrowserWindow) => into.loadURL(origin && !trouble ? origin : `${startPage}#${encodeURIComponent(trouble ?? "")}`).catch(() => {});

function open(): void {
  if (window) {
    if (window.isMinimized()) window.restore();
    return void window.focus();
  }
  window = openWindow({ zuke: () => origin, bounds: remembered.bounds ?? {}, icon: process.platform === "linux" ? picture("icon.png") : undefined, order });
  window.on("close", () => { if (window && !window.isFullScreen()) remember({ bounds: window.getNormalBounds() }); });
  window.on("closed", () => {
    window = null;
    if (leaving) return;
    if (mac) app.dock?.hide();
    if (remembered.toldAboutClosing) return;
    remember({ toldAboutClosing: true });
    new Notification({ title: "Zuke is still running", body: `It keeps tracking. Open or quit it from the ${mac ? "menu bar" : windows ? "taskbar" : "panel"}.` }).show();
  });
  if (mac) void app.dock?.show();
  void show(window);
}

function order(what: string): void {
  if (what === "retry") {
    trouble = null;
    void run();
    if (window) void show(window);
  }
  if (what === "log") shell.showItemInFolder(LOG);
}

function drawTray(): void {
  if (!tray) {
    const icon = nativeImage.createFromPath(picture(mac ? "trayTemplate.png" : "tray.png"));
    tray = new Tray(icon);
    tray.setToolTip("Zuke");
    // macOS opens the menu with a click, and Linux says nothing about one.
    if (windows) tray.on("click", open);
  }
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: "Open Zuke", click: open },
    { label: "Open in browser", click: () => { if (origin) void shell.openExternal(origin); } },
    { type: "separator" },
    ...(update ? [{ label: update.how === "restart" ? `Restart to update to ${update.version}` : `Download Zuke ${update.version}`, click: () => void takeUpdate() }] : []),
    { label: "Quit Zuke", click: () => app.quit() },
  ]));
}

// ------------------------------------------------------------------- updates

let update: Update | null = null;

async function takeUpdate(): Promise<void> {
  if (update?.how === "page") return void shell.openExternal(updatePage);
  if (update?.how !== "restart") return;
  leaving = true;
  await stop();
  stopped = true;
  putInPlace();
  // Still here because the new one could not be put in place, so the old one goes on.
  setTimeout(() => { app.relaunch(); app.exit(); }, 60_000);
}

function foundUpdate(found: Update): void {
  if (found.version === update?.version) return;
  update = found;
  drawTray();
  const note = new Notification({ title: `Zuke ${found.version} is out`, body: found.how === "restart" ? "Click to restart Zuke and update." : "Click to download it." });
  note.on("click", () => void takeUpdate());
  note.show();
}

// ------------------------------------------------------------ what pages ask

/** Only Zuke's own pages get an answer, and nothing that is shown inside one. */
const answer = <A extends unknown[], R>(what: string, work: (...args: A) => R) =>
  ipcMain.handle(what, (event: IpcMainInvokeEvent, ...args: unknown[]) => {
    if (!event.senderFrame || event.senderFrame.parent || event.senderFrame.origin !== origin) throw new Error("Only Zuke can ask for that.");
    return work(...(args as A));
  });

const state = (): DesktopState => ({ openAtLogin: opensAtLogin(), folder: home, update });
answer("state", state);
answer("open-at-login", (on: unknown) => { openAtLogin(on === true); return state(); });
answer("show-folder", () => { void shell.openPath(home); });
answer("update", takeUpdate);
// Whoever sits at this computer can read the database, so a lost password only keeps out its owner.
answer("reset-password", async (username: unknown) => {
  const page = await ask(path.join(parts, "server"), ["reset-link", String(username).slice(0, 100)], environment);
  if (!page) return false;
  await window?.loadURL(origin + page);
  return true;
});

// ------------------------------------------------------------------ the start

let leaving = false;
let stopped = false;

if (!app.requestSingleInstanceLock()) {
  // The one that runs already hears of it, below. An installer that asks it to quit waits until it has.
  if (process.argv.includes(QUIT)) setInterval(() => { if (app.requestSingleInstanceLock()) app.exit(); }, 500);
  else app.exit();
} else if (process.argv.includes(QUIT)) {
  app.exit();
} else {
  app.on("second-instance", (_event, argv) => (argv.includes(QUIT) ? app.quit() : open()));
  app.on("activate", open);
  // Zuke goes on without a window.
  app.on("window-all-closed", () => {});
  app.on("before-quit", (event) => {
    if (stopped) return;
    event.preventDefault();
    if (leaving) return;
    leaving = true;
    window?.destroy();
    void (starting ?? Promise.resolve()).then(stop).finally(() => { stopped = true; app.quit(); });
  });
  process.on("uncaughtException", (err) => log(`went wrong: ${err.stack}`));
  process.on("unhandledRejection", (err) => log(`went wrong: ${(err as Error)?.stack ?? String(err)}`));
  void app.whenReady().then(async () => {
    app.userAgentFallback = app.userAgentFallback.replace(/ (Electron|Zuke|zuke-desktop)\/\S+/g, "");
    if (windows) app.setAppUserModelId("io.github.jwhitlow45.zuke");
    // Waits with the shutdown of the computer until the database has stopped.
    powerMonitor.on("shutdown", (event?: Electron.Event) => { event?.preventDefault(); app.quit(); });
    guard(() => origin);
    setMenu(() => app.quit());
    drawTray();
    if (openedAtLogin()) app.dock?.hide();
    else open();
    await run();
    if (trouble && !window) open();
    watchForUpdates(foundUpdate, log);
    const renew = () => renewYtDlp(path.join(parts, "tools"), inHome("tools"), log).catch((err: Error) => log(`could not renew yt-dlp: ${err.message}`));
    void renew();
    setInterval(() => { trimLog(); void renew(); }, 24 * 3600_000);
    void lookAfter();
  });
}
