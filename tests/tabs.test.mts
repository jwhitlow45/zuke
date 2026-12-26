import assert from "node:assert/strict";
import { test } from "node:test";
import { aboveOf } from "../components/above.ts";
import { addressOf, isFresh, tabOf } from "../components/tabs.ts";

const at = (address: string) => { const u = new URL(address, "http://zuke"); return [u.pathname, u.searchParams] as const; };

test("every page belongs to its tab", () => {
  const tabs = { "/": "/", "/watch?v=a": "/watch", "/watch?s=a&now=1": "/watch", "/words": "/watch", "/words?from=decks": "/settings", "/read?b=a": "/watch", "/cards": "/watch", "/cards?c=a&deck=1": "/watch", "/log": "/log", "/history?q=a": "/history", "/review?show=skipped": "/history", "/recap": "/history", "/recap/2026-11?language=ja": "/history", "/settings/theme": "/settings", "/sources": "/settings", "/import": "/settings" };
  for (const [address, tab] of Object.entries(tabs)) assert.equal(tabOf(...at(address)), tab, address);
  assert.equal(tabOf(...at("/invite")), undefined);
  // The days in History are in its address as "from" too.
  assert.equal(tabOf(...at("/history?from=decks")), "/history");
});

test("a tab comes back with its filters, but not with old news", () => {
  assert.equal(addressOf(...at("/history?kind=watching&page=2")), "/history?kind=watching&page=2");
  assert.equal(addressOf(...at("/review?show=skipped")), "/review?show=skipped");
  assert.equal(addressOf(...at("/recap/2026-11?language=ja")), "/recap/2026-11?language=ja");
  assert.equal(addressOf(...at("/words?from=decks&deck=Core")), "/words?from=decks&deck=Core");
  assert.equal(addressOf(...at("/sources?problem=denied")), "/sources");
  assert.equal(addressOf(...at("/log?url=https%3A%2F%2Fyoutu.be%2Fa")), "/log");
});

test("what was left long ago is a fresh start", () => {
  const now = Date.now(), left = { href: "/history", y: 0, at: now - 5 * 3600_000 };
  assert.ok(isFresh(left, now));
  assert.ok(!isFresh({ ...left, at: now - 7 * 3600_000 }, now));
  assert.ok(!isFresh(null, now));
});

test("going back leads one level up, and from a tab to Today", () => {
  const above = {
    "/settings/theme": "/settings", "/sources": "/settings", "/import": "/settings", "/settings": "/",
    "/history?subs=en&page=3": "/history?subs=en", "/history?page=2": "/history", "/history?day=2026-12-20": "/history", "/history": "/",
    "/review": "/history", "/review?show=skipped": "/history", "/recap": "/history", "/recap/2026-11?language=ja": "/history", "/log": "/", "/log?url=https%3A%2F%2Fyoutu.be%2Fa": "/",
    "/watch?v=a": "/watch", "/watch?s=a&now=1": "/watch", "/watch": "/", "/words": "/watch", "/words?from=decks": "/settings", "/read?b=a": "/watch", "/cards": "/watch",
  };
  for (const [address, up] of Object.entries(above)) assert.equal(aboveOf(...at(address)), up, address);
  assert.equal(aboveOf(...at("/")), null);
  assert.equal(aboveOf(...at("/?range=30")), null);
});
