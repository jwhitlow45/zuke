import { isIP } from "node:net";

/** Names that only a home or company network gives out, and those of Tailscale. */
const HOME = /\.(local|localdomain|localhost|lan|home|home\.arpa|internal|intranet|private|fritz\.box|ts\.net)$/;

/**
 * Whether a page at this address can only be Zuke's own.
 *
 * Somebody who owns a name can have it lead to Zuke from one moment to the
 * next, and what the browser has open from their website then counts as a page
 * of Zuke. Without a session that is of no use, except while there is no
 * account yet: the first one becomes the admin. Nobody on the internet can own
 * a number, a name without a dot, or one of these.
 */
export function isOwnAddress(address: string, appUrl = process.env.APP_URL): boolean {
  if (!URL.canParse(address)) return false;
  const { hostname } = new URL(address), name = hostname.replace(/^\[|\]$|\.$/g, "");
  return isIP(name) !== 0 || !name.includes(".") || HOME.test(name) || (appUrl !== undefined && URL.canParse(appUrl) && new URL(appUrl).hostname === hostname);
}
