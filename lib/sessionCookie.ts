/** The session's cookie, on its own so that proxy.ts can renew it without bringing in the database. */

export const SESSION_COOKIE = "zuke_session";

// Browsers drop Secure cookies on plain http, which is how this runs on a home
// network or a tailnet. So the flag follows the address the app is served from.
export const secure = () => process.env.APP_URL?.startsWith("https://") ?? false;

/** As long as lib/auth.ts keeps a session that nobody uses. */
export const sessionCookieOptions = () => ({ httpOnly: true, sameSite: "lax", secure: secure(), path: "/", maxAge: 30 * 86400 }) as const;
