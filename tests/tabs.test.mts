import assert from "node:assert/strict";
import { test } from "node:test";
import { isFresh } from "../components/kept.ts";
import { addressOf, landBack, leaveAt, tabOf, tabOfAddress } from "../components/tabs.ts";

const at = (address: string) => { const u = new URL(address, "http://zuke"); return [u.pathname, u.searchParams] as const; };

test("every page belongs to its tab", () => {
  const tabs = { "/today": "/today", "/today?range=30": "/today", "/watch?v=a": "/watch", "/watch?s=a&now=1": "/watch", "/words": "/watch", "/words?from=decks": "/settings", "/words?from=cards": "/watch", "/words?from=elsewhere": "/watch", "/read?b=a": "/watch", "/cards": "/watch", "/cards?c=a&deck=1": "/watch", "/cards/all?c=a&deck=1": "/watch", "/cards/all?c=a&deck=1&from=decks": "/settings", "/log": "/log", "/history?q=a": "/history", "/review?show=skipped": "/history", "/recap": "/today", "/recap/2026-11?language=ja": "/today", "/settings/theme": "/settings", "/sources": "/settings", "/import": "/settings" };
  for (const [address, tab] of Object.entries(tabs)) assert.equal(tabOf(...at(address)), tab, address);
  assert.equal(tabOf(...at("/invite")), undefined);
  // The days in History are in its address as "from" too.
  assert.equal(tabOf(...at("/history?from=decks")), "/history");
});

test("a page with a tab of its own leaves the one it was part of, and one that lost its tab is under settings", () => {
  const more = ["/today", "/watch", "/cards", "/words", "/recap", "/settings"] as const;
  const tabs = { "/cards?c=a&deck=1": "/cards", "/cards/all?c=a&deck=1": "/cards", "/cards/all?c=a&deck=1&from=decks": "/settings", "/words": "/words", "/words?from=decks": "/settings", "/words?from=cards": "/cards", "/words?from=toString": "/words", "/recap/2026-11": "/recap", "/read?b=a": "/watch", "/log": "/settings", "/history": "/settings", "/review": "/settings", "/sources": "/settings" };
  for (const [address, tab] of Object.entries(tabs)) assert.equal(tabOfAddress(address, more), tab, address);
  assert.equal(tabOfAddress("/recap", ["/log", "/watch", "/settings"]), "/settings", "what it was part of is gone too");
  assert.equal(tabOfAddress("/invite", more), undefined);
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

test("going back over a page that is shorter ends up where the longer one was left", () => {
  let scrollY = 0, room = Infinity, grown = () => {};
  const window = Object.assign(new EventTarget(), { scrollTo: ({ top }: { top: number }) => { scrollY = Math.min(top, room); } });
  Object.defineProperty(window, "scrollY", { get: () => scrollY });
  class ResizeObserver { observe() {} disconnect() { grown = () => {}; } constructor(then: () => void) { grown = then; } }
  Object.assign(globalThis, { window, document: {}, ResizeObserver });
  const back = (to: string, end: number, scrolled: number) => { scrollY = scrolled; landBack(to, end); return scrollY; };
  leaveAt("/history", 900);
  assert.deepEqual([back("/history", 0, 0), back("/history", 211, 211)], [900, 900]);
  // As far as the browser meant to go, from a place in it that was open more than once.
  assert.equal(back("/history", 1000, 300), 300);
  assert.equal(back("/settings", 0, 0), 0);
  const grow = (to: number) => { room = to; grown(); return scrollY; };
  room = 0;
  assert.deepEqual([back("/history", 0, 0), grow(400), grow(2000)], [0, 400, 900], "drawn a moment after its address");
  room = 0;
  back("/history", 0, 0);
  window.dispatchEvent(new Event("pointerdown"));
  assert.equal(grow(2000), 0, "somebody moved it before it was drawn");
  for (const name of ["window", "document", "ResizeObserver"]) Reflect.deleteProperty(globalThis, name);
});
