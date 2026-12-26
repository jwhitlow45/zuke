import { app } from "electron";
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";

/** Opening Zuke with the computer, without its window. */

export const HIDDEN = "--hidden";

/** Linux has a folder for this instead of a list. */
const entry = () => path.join(process.env.XDG_CONFIG_HOME || path.join(app.getPath("home"), ".config"), "autostart", "zuke.desktop");
// An AppImage is unpacked at a new place every time, and says where it really is.
const start = () => process.env.APPIMAGE ?? process.execPath;

export function opensAtLogin(): boolean | null {
  if (!app.isPackaged) return null;
  if (process.platform === "linux") return existsSync(entry());
  return app.getLoginItemSettings({ args: [HIDDEN] }).openAtLogin;
}

export function openAtLogin(on: boolean): void {
  if (process.platform !== "linux") return app.setLoginItemSettings({ openAtLogin: on, args: [HIDDEN] });
  if (!on) return rmSync(entry(), { force: true });
  mkdirSync(path.dirname(entry()), { recursive: true });
  writeFileSync(entry(), `[Desktop Entry]\nType=Application\nName=Zuke\nIcon=zuke\nExec="${start()}" ${HIDDEN}\n`);
}

/** macOS says it itself. The others start Zuke with the word for it. */
export const openedAtLogin = () => process.argv.includes(HIDDEN) || (process.platform === "darwin" && app.getLoginItemSettings().wasOpenedAtLogin);
