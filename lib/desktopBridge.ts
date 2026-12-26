/** What Zuke's pages and the window of the desktop app know of each other. The app's side is desktop/src/main.ts. */

/** The app gives this cookie to its own window. A browser on the same computer does not have it. */
export const WINDOW_COOKIE = "zuke_desktop";

export type DesktopState = {
  /** Null where the computer has no way to do it. */
  openAtLogin: boolean | null;
  /** Where everything is kept. */
  folder: string;
  /** A newer version. `restart` puts it in place, `page` opens where to download it. */
  update: { version: string; how: "restart" | "page" } | null;
};

export type Desktop = {
  state: () => Promise<DesktopState>;
  openAtLogin: (on: boolean) => Promise<DesktopState>;
  showFolder: () => Promise<void>;
  update: () => Promise<void>;
  /** Leads to a page to choose a new password. False when nobody here has that name. */
  resetPassword: (username: string) => Promise<boolean>;
};
