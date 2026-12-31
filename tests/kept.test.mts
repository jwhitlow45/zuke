import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { keepText, readKept, textOf } from "../components/kept";
import { keepPlace, markOpen, opensAt, openVideo, pickedQuality, placeIn, placesOf, putAway } from "../components/places";
import { keepTab, leftAt } from "../components/tabs";
import { startSeconds } from "../lib/youtubeIds";

const as = (storage: object) => Object.assign(globalThis, { localStorage: storage });
afterEach(() => { Reflect.deleteProperty(globalThis, "localStorage"); });

test("a page opens and is left in a browser that may not keep anything", () => {
  const no = () => { throw new DOMException("denied", "SecurityError"); };
  as({ getItem: no, setItem: no, removeItem: no });
  placesOf("ada");
  assert.doesNotThrow(() => { keepTab("ada", "/log", "/log", 0); markOpen("v"); putAway(); keepText("a", "b"); });
  assert.deepEqual([leftAt("ada", "/log"), openVideo(true), textOf("a"), readKept("a")], [null, null, null, null]);
});

test("what is kept is there again until it is forgotten", () => {
  const kept = new Map<string, string>();
  as({ getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, to: string) => kept.set(key, to), removeItem: (key: string) => kept.delete(key) });
  keepText("a", '{"b":1}');
  assert.deepEqual(readKept("a"), { b: 1 });
  keepText("a", null);
  assert.deepEqual([textOf("a"), kept.size], [null, 0]);
});

test("a video opens at the second of its link, the first one too, and otherwise where it was left", () => {
  const kept = new Map<string, string>(), at = Date.now();
  as({ getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, to: string) => kept.set(key, to) });
  placesOf("ada");
  keepPlace("v", { href: "/watch?v=v", position: 300, at, session: "s", started: at, played: 40 });
  const opened = (t: string | undefined, more: { fromStart?: boolean; elsewhere?: { position: number; at: number } } = {}) => opensAt({ id: "v", startAt: startSeconds(t), ...more });
  assert.deepEqual([opened("90"), opened("0"), opened("0", { elsewhere: { position: 500, at: at + 120_000 } })], [90, 0, 0]);
  assert.deepEqual([opened(undefined), opened(undefined, { elsewhere: { position: 500, at: at + 120_000 } }), opened(undefined, { fromStart: true })], [300, 500, 0]);
});

test("a quality picked for one video is forgotten an hour after that or after it last moved, and its place is not", () => {
  const kept = new Map<string, string>(), at = Date.now(), minutes = (n: number) => at + n * 60_000;
  as({ getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, to: string) => kept.set(key, to) });
  placesOf("ada");
  assert.equal(pickedQuality("plex:1"), undefined);
  keepPlace("plex:1", { href: "/watch", position: 90, at, quality: "480", session: "s", started: at, played: 90 });
  assert.deepEqual([pickedQuality("plex:1", minutes(1)), pickedQuality("plex:1", minutes(59)), pickedQuality("plex:1", minutes(61))], ["480", "480", undefined]);
  assert.equal(placeIn("plex:1")?.position, 90);
  // Picked on a video that has been paused for a while.
  keepPlace("plex:1", { href: "/watch", position: 90, at, quality: "480", pickedAt: minutes(50), session: "s", started: at, played: 90 });
  assert.deepEqual([pickedQuality("plex:1", minutes(109)), pickedQuality("plex:1", minutes(111))], ["480", undefined]);
});
