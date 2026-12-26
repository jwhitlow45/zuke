import { cookies } from "next/headers";
import { WINDOW_COOKIE } from "./desktopBridge";

/** Whether the desktop app runs this Zuke. */
export const isDesktop = () => process.env.ZUKE_DESKTOP === "1";

/** Whether the page is for the app's own window, where there is more to set than in a browser. */
export const inDesktopWindow = async () => isDesktop() && (await cookies()).has(WINDOW_COOKIE);
