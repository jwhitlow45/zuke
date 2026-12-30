import assert from "node:assert/strict";
import { it } from "node:test";
import { NextRequest } from "next/server.js";
import { unstable_doesMiddlewareMatch } from "next/experimental/testing/server.js";
import { config, proxy } from "../proxy";

const runsFor = (url: string, headers: Record<string, string> = {}, cookies: Record<string, string> = { zuke_session: "token" }) => unstable_doesMiddlewareMatch({ config, nextConfig: {}, url, headers, cookies });

it("renews the session's cookie with every page, so using Zuke daily never signs anyone out", () => {
  for (const [address, secure] of [["https://zuke.example", true], [undefined, false]] as const) {
    if (address) process.env.APP_URL = address;
    else delete process.env.APP_URL;
    const cookie = proxy(new NextRequest("http://zuke/history", { headers: { cookie: "zuke_session=token" } })).cookies.get("zuke_session");
    assert.deepEqual([cookie?.value, cookie?.maxAge, cookie?.httpOnly, cookie?.sameSite, cookie?.path, cookie?.secure ?? false], ["token", 30 * 86400, true, "lax", "/", secure]);
  }
  assert.equal(proxy(new NextRequest("http://zuke/login")).cookies.get("zuke_session"), undefined, "and gives none to somebody without one");
});

it("renews it on pages only, and leaves uploads, videos, and icons alone", () => {
  assert.deepEqual(["/", "/history?page=2", "/settings/security", "/login"].map((url) => runsFor(url)), [true, true, true, true]);
  assert.deepEqual(["/api/import/spotify", "/api/media/1/hls/0.ts", "/_next/static/a.js", "/icons/jar/180.png", "/app.webmanifest", "/sw.js", "/offline"].map((url) => runsFor(url)), [false, false, false, false, false, false, false]);
  assert.equal(runsFor("/", {}, {}), false, "nobody signed in");
  assert.equal(runsFor("/history", { "next-router-prefetch": "1" }), false, "a page only fetched in advance");
});
