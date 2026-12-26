import { app, BrowserWindow, Menu, session, shell, type MenuItemConstructorOptions, type Rectangle } from "electron";
import path from "node:path";

/** The window and what the pages in it may do: Zuke itself, and Spotify's page to sign in at. Everything else opens in the browser. */

const SPOTIFY = "https://accounts.spotify.com";
const originOf = (address: string) => (URL.canParse(address) ? new URL(address).origin : "");
const outside = (address: string) => { if (/^https?:/.test(address)) void shell.openExternal(address); };

export function guard(zuke: () => string): void {
  const may = (permission: string, origin: string) => permission === "fullscreen" || (["clipboard-read", "clipboard-sanitized-write"].includes(permission) && origin === zuke());
  session.defaultSession.setPermissionRequestHandler((_contents, permission, answer, { requestingUrl }) => answer(may(permission, originOf(requestingUrl))));
  session.defaultSession.setPermissionCheckHandler((_contents, permission, origin) => may(permission, originOf(origin)));
}

export function openWindow({ zuke, bounds, icon, order }: { zuke: () => string; bounds: Partial<Rectangle>; icon: string | undefined; order: (what: string) => void }): BrowserWindow {
  const window = new BrowserWindow({
    width: 1180, height: 820, ...bounds, minWidth: 340, minHeight: 480, title: "Zuke", ...(icon && { icon }), autoHideMenuBar: true,
    webPreferences: { preload: path.join(__dirname, "preload.cjs"), sandbox: true, contextIsolation: true, nodeIntegration: false, spellcheck: false },
  });
  const { webContents: page } = window;
  page.setWindowOpenHandler(({ url }) => {
    outside(url);
    return { action: "deny" };
  });
  page.on("will-navigate", (event, address) => {
    // A button of the page that shows while Zuke starts.
    if (address.startsWith("zuke:")) order(address.slice("zuke:".length));
    // Signing in to Spotify can lead through other sites, and ends at Zuke again.
    else if (originOf(address) === zuke() || originOf(address) === SPOTIFY || ![zuke(), "null"].includes(originOf(page.getURL()))) return;
    else outside(address);
    event.preventDefault();
  });
  page.on("context-menu", (_event, { editFlags: can, selectionText, linkURL }) => {
    const items: MenuItemConstructorOptions[] = [];
    if (can.canCut) items.push({ role: "cut" });
    if (selectionText.trim()) items.push({ role: "copy" });
    if (can.canPaste) items.push({ role: "paste" });
    if (/^https?:/.test(linkURL)) items.push({ label: "Open in browser", click: () => outside(linkURL) });
    if (items.length > 0) Menu.buildFromTemplate(items).popup({ window });
  });
  // Buttons on the side of a mouse.
  window.on("app-command", (_event, command) => {
    if (command === "browser-backward") page.navigationHistory.goBack();
    if (command === "browser-forward") page.navigationHistory.goForward();
  });
  return window;
}

/** On Windows and Linux it stays hidden until Alt is pressed, and its shortcuts work all the same. */
export function setMenu(quit: () => void): void {
  const mac = process.platform === "darwin";
  const go = (label: string, accelerator: string, to: (history: Electron.NavigationHistory) => void): MenuItemConstructorOptions => ({ label, accelerator, click: (_item, window) => { if (window instanceof BrowserWindow) to(window.webContents.navigationHistory); } });
  const leave: MenuItemConstructorOptions = { label: "Quit Zuke", accelerator: "CmdOrCtrl+Q", click: quit };
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    mac ? { label: "Zuke", submenu: [{ role: "about" }, { type: "separator" }, { role: "hide" }, { role: "hideOthers" }, { role: "unhide" }, { type: "separator" }, leave] } : { label: "Zuke", submenu: [leave] },
    { role: "editMenu" },
    { label: "View", submenu: [go("Back", mac ? "Cmd+[" : "Alt+Left", (h) => h.goBack()), go("Forward", mac ? "Cmd+]" : "Alt+Right", (h) => h.goForward()), { role: "reload" }, { type: "separator" }, { role: "resetZoom" }, { role: "zoomIn" }, { role: "zoomOut" }, { type: "separator" }, { role: "togglefullscreen" }] },
    { role: "windowMenu" },
  ]));
  app.setAboutPanelOptions({ applicationName: "Zuke", applicationVersion: app.getVersion(), copyright: "Free software under the AGPL-3.0", credits: "https://github.com/jwhitlow45/zuke" });
}
