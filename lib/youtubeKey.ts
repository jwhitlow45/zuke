import { isDesktop } from "./desktop";
import { youtubeApi } from "./youtube";

/** A key for Google's API. `possible` for whoever could add one, null for everybody else. */
export type YoutubeKey = "used" | "possible" | null;

/** The desktop app has no settings file to add one to. */
export const youtubeKeyFor = (user: { is_admin: boolean }): YoutubeKey => (youtubeApi() ? "used" : user.is_admin && !isDesktop() ? "possible" : null);
