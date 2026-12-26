import { contextBridge, ipcRenderer } from "electron";
import type { Desktop } from "../../lib/desktopBridge.ts";

const ask = (what: string) => (...args: unknown[]) => ipcRenderer.invoke(what, ...args);

// What each of these does is up to main.ts, which only answers Zuke's own pages.
contextBridge.exposeInMainWorld("zukeDesktop", { state: ask("state"), openAtLogin: ask("open-at-login"), showFolder: ask("show-folder"), update: ask("update"), resetPassword: ask("reset-password") } satisfies Desktop);
