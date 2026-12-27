import { version } from "../package.json";
import type { User } from "./auth";
import { one, query } from "./db";
import { requestJson } from "./net";

/**
 * Whether a newer Zuke is out, for whoever can update it. The desktop app looks
 * for itself, and puts a new version in place where it can.
 */

const LATEST = "https://api.github.com/repos/jwhitlow45/zuke/releases/latest";
/** As in lib/desktop.ts, which brings along parts of Next that the worker has no use for. */
const isDesktop = () => process.env.ZUKE_DESKTOP === "1";

const VERSION = /^\d+\.\d+\.\d+$/;

export const isNewer = (a: string, b: string) => a.localeCompare(b, "en", { numeric: true }) > 0;

/** For the worker, which asks every hour whether a day has passed. */
export async function lookForRelease(): Promise<void> {
  if (isDesktop()) return;
  if (process.env.UPDATE_CHECK === "off") return void (await query("DELETE FROM newest_release"));
  // Noted before trying, or a server without internet would try again every hour.
  const due = await one(
    `INSERT INTO newest_release (checked_at) VALUES (now())
     ON CONFLICT (id) DO UPDATE SET checked_at = now() WHERE newest_release.checked_at < now() - interval '23 hours' RETURNING 1`,
  );
  if (!due) return;
  const { tag_name } = await requestJson<{ tag_name?: unknown }>(LATEST, { allowPrivate: false });
  const found = String(tag_name).replace(/^v/, "");
  if (VERSION.test(found)) await query("UPDATE newest_release SET version = $1", [found]);
}

/** The newest version, when it is newer than this one and this admin has not put the notice away. */
export async function newerRelease(user: Pick<User, "id" | "is_admin">): Promise<string | null> {
  if (!user.is_admin || isDesktop()) return null;
  const known = await one<{ newest: string | null; dismissed: string | null }>("SELECT (SELECT version FROM newest_release) AS newest, release_dismissed AS dismissed FROM users WHERE id = $1", [user.id]);
  return known?.newest && isNewer(known.newest, version) && (!known.dismissed || isNewer(known.newest, known.dismissed)) ? known.newest : null;
}

/** Until the version after it. */
export async function dismissRelease(user: Pick<User, "id" | "is_admin">, release: unknown): Promise<void> {
  if (user.is_admin && typeof release === "string" && VERSION.test(release)) await query("UPDATE users SET release_dismissed = $2 WHERE id = $1", [user.id, release]);
}
