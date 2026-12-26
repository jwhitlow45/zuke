import { requestJson } from "../net";
import type { Connection } from "./types";

export const WANIKANI = "https://api.wanikani.com/v2";

export type Pages<T> = { pages: { next_url: string | null }; data: { id: number; data_updated_at?: string; data: T }[] };

/** Followed only within WaniKani, since the token goes along with it. */
export const nextPage = (page: { pages: { next_url: string | null } }) => (page.pages.next_url?.startsWith(`${WANIKANI}/`) ? page.pages.next_url : null);

export const headersFor = (c: Connection) => ({ Authorization: `Bearer ${c.secret}`, "Wanikani-Revision": "20170710" });

export const get = <T>(c: Connection, url: string) => requestJson<T>(url, { allowPrivate: false, headers: headersFor(c) });
