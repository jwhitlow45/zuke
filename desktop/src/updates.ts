import { app, net } from "electron";
import { autoUpdater } from "electron-updater";

/**
 * Looks for a newer Zuke once a day. Windows and the AppImage take it from
 * GitHub and put it in place by themselves. macOS allows that only for apps
 * signed with a paid certificate, and a package belongs to the system, so there
 * Zuke says that it is out and opens the page it is on.
 */

const PAGE = "https://github.com/jwhitlow45/zuke/releases/latest";
const DAY = 24 * 3600_000;

export type Update = { version: string; how: "restart" | "page" };

const newer = (a: string, b: string) => a.localeCompare(b, "en", { numeric: true }) > 0;

export function watchForUpdates(found: (update: Update) => void, log: (message: string) => void): void {
  if (!app.isPackaged) return;
  const itself = process.platform === "win32" || Boolean(process.env.APPIMAGE);
  autoUpdater.logger = null;
  // It arrives in the background, and is put in place when Zuke is quit or told to start again.
  autoUpdater.on("update-downloaded", ({ version }) => found({ version, how: "restart" }));
  autoUpdater.on("error", () => {});
  const look = async () => {
    if (itself) return void (await autoUpdater.checkForUpdates());
    const reply = await net.fetch(PAGE, { method: "HEAD" });
    const version = reply.url.split("/v").at(-1) ?? "";
    if (/^\d+\.\d+\.\d+$/.test(version) && newer(version, app.getVersion())) found({ version, how: "page" });
  };
  const tell = () => look().catch((err: Error) => log(`could not look for a newer Zuke: ${err.message.split("\n")[0]}`));
  void tell();
  setInterval(tell, DAY);
}

export const updatePage = PAGE;
/** Zuke has to be stopped by now. The new version opens by itself. */
export const putInPlace = () => autoUpdater.quitAndInstall(true, true);
