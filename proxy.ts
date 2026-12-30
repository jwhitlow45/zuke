import { NextResponse, type NextRequest } from "next/server";
import { SESSION_COOKIE, sessionCookieOptions } from "./lib/sessionCookie";

/**
 * Renews the session's cookie with every page. The database pushes back the end
 * of a session whenever it is used, but the browser would still forget the cookie
 * 30 days after signing in, and a page has no way to set one while it is drawn.
 *
 * Whether the session is still good is not decided here. An ended one stays ended
 * however long its cookie lives.
 */
export function proxy(req: NextRequest) {
  const res = NextResponse.next();
  const token = req.cookies.get(SESSION_COOKIE)?.value;
  if (token) res.cookies.set(SESSION_COOKIE, token, sessionCookieOptions());
  return res;
}

export const config = {
  matcher: [
    {
      // Pages only. The API sets the cookie itself when it changes, and Next would copy the body of every upload that passes through here.
      source: "/((?!api/|_next/|icons/|app\\.webmanifest|sw\\.js|offline).*)",
      has: [{ type: "cookie", key: "zuke_session" }],
      missing: [{ type: "header", key: "next-router-prefetch" }],
    },
  ],
};
