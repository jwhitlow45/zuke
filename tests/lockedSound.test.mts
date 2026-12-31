import assert from "node:assert/strict";
import { setMaxListeners } from "node:events";
import { afterEach, beforeEach, mock, test } from "node:test";
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import type { NextSound, Screen } from "../components/useLockedSound";

/** As much of a player as the sound needs. One that `starts` is heard as soon as it is asked to play. */
class Player extends EventTarget {
  static all: Player[] = [];
  static starts = true;
  src = ""; muted = false; paused = true; ended = false; currentTime = 0; duration = 600; readyState = 4; playbackRate = 1; defaultPlaybackRate = 1;
  played: string[] = [];
  constructor() { super(); setMaxListeners(0, this); Player.all.push(this); }
  async play() {
    this.played.push(this.src);
    this.paused = false;
    if (Player.starts) this.dispatchEvent(new Event("playing"));
  }
  pause() { if (this.paused) return; this.paused = true; this.dispatchEvent(new Event("pause")); }
  load() {}
  removeAttribute() { this.src = ""; }
}

const phone = (vendor: string, userAgent = "") => Object.defineProperty(globalThis, "navigator", { configurable: true, value: { vendor, userAgent, maxTouchPoints: 5 } });
URL.createObjectURL = () => "blob:silence";
Object.assign(globalThis, { Audio: Player, document: Object.assign(new EventTarget(), { visibilityState: "hidden" }) });
const { useLockedSound } = await import("../components/useLockedSound");

const screen: Screen = { leaves: () => true, heard: () => true, time: () => 300, rate: () => 1, over: () => false, stopped: () => true, stop() {}, front() {}, go() {}, onStop: () => () => {} };
type Page = { video: string; ready: boolean; states: boolean[]; find?: () => void };
/** What a component gets from the hook. `video` is the one on the page, and `find` has the server find its sound. */
function soundOf(page: Page) {
  let sound!: ReturnType<typeof useLockedSound>;
  const Player = () => {
    sound = useLockedSound(screen, {
      source: (from) => (page.ready ? `${page.video}@${from}` : null),
      coming: () => new Promise((r) => { page.find = () => { page.ready = true; r(true); }; }),
      setPlaying: (playing) => { page.states.push(playing); }, resume() {},
    });
    return null;
  };
  renderToString(createElement(Player));
  return (last = sound);
}
/** Locks the phone 300 seconds into video A. */
function locked(ready = true) {
  const page: Page = { video: "A", ready, states: [] }, sound = soundOf(page);
  sound.begin();
  // Both are made for the first one and stay for the others.
  const isSilence = (p: Player) => p.src === "blob:silence" || p.played.includes("blob:silence");
  return { page, sound, silence: Player.all.find(isSilence)!, speaker: Player.all.find((p) => !isSilence(p))! };
}
const soon = async () => { for (let i = 0; i < 10; i++) await Promise.resolve(); };
/** What `Playing` answers once it knows whether the video has a sound. */
const goes = (page: Page, to: string, source: string | null): NextSound => { page.video = to; page.ready = source !== null; return { source, leaves: false }; };

let last: ReturnType<typeof useLockedSound> | undefined;
beforeEach(() => { phone("Apple Computer, Inc."); Player.starts = true; for (const p of Player.all) p.played.length = 0; mock.timers.enable({ apis: ["setTimeout"] }); });
afterEach(() => { last?.end(); mock.timers.reset(); });

test("the next video is heard from its start, also when it was asked for twice", async () => {
  const { page, sound, speaker } = locked();
  assert.equal(speaker.src, "A@300");
  let arrive!: (next: NextSound) => void;
  const next = new Promise<NextSound>((r) => { arrive = r; });
  sound.skip(() => next);
  sound.skip(() => next);
  assert.ok(speaker.paused);
  arrive(goes(page, "B", "B@0"));
  await soon();
  assert.deepEqual(speaker.played, ["A@300", "B@0"]);
  assert.equal(sound.time(), 0);
});

test("a next video without a sound does not play the one before it, and is asked for again by a press on play", async () => {
  const { page, sound, speaker, silence } = locked();
  sound.skip(async () => goes(page, "B", null));
  await soon();
  assert.equal(sound.time(), 0, "not where the one before it was");
  assert.ok(speaker.paused);
  assert.ok(!silence.paused, "or iOS would put the page to sleep before somebody can press play");
  assert.equal(page.states.at(-1), false);
  speaker.currentTime = 300;
  speaker.dispatchEvent(new Event("timeupdate"));
  assert.equal(sound.time(), 0, "what the player still says is about the one before");
  sound.play();
  assert.deepEqual(speaker.played, ["A@300"]);
  page.find!();
  await soon();
  assert.deepEqual(speaker.played, ["A@300", "B@0"]);
});

test("a next video without a sound that has a player of its own waits there for a press on play", async () => {
  const { sound, speaker, silence } = locked();
  sound.skip(async () => ({ source: null, leaves: true }));
  await soon();
  assert.equal(sound.time(), 300, "the one before it is left where it was");
  const other: Page = { video: "B", ready: true, states: [] }, next = soundOf(other);
  next.adopt();
  assert.equal(next.time(), 0);
  assert.ok(!silence.paused);
  assert.equal(other.states.at(-1), false);
  next.play();
  other.find!();
  await soon();
  assert.deepEqual(speaker.played, ["A@300", "B@0"]);
});

test("a pause while the sound is on its way holds, and play starts it once it is there", async () => {
  const { page, sound, speaker, silence } = locked(false);
  sound.pause();
  assert.ok(!silence.paused);
  assert.equal(page.states.at(-1), false);
  page.find!();
  await soon();
  assert.deepEqual([speaker.src, speaker.played], ["A@300", []]);
  sound.play();
  assert.deepEqual(speaker.played, ["A@300"]);
});

test("a pause on an iphone ends after ten minutes, and on android nothing plays at all", () => {
  const { sound, silence } = locked();
  sound.pause();
  mock.timers.tick(9 * 60_000);
  assert.ok(!silence.paused);
  mock.timers.tick(60_000);
  assert.ok(silence.paused);
  phone("Google Inc.", "Android");
  sound.pause();
  assert.ok(silence.paused);
});

test("a sound that has not started is not asked for again once another video is", async () => {
  Player.starts = false;
  const { page, sound, speaker } = locked();
  mock.timers.tick(1_500);
  assert.deepEqual(speaker.played, ["A@300", "A@300"]);
  let arrive!: (next: NextSound) => void;
  sound.skip(() => new Promise<NextSound>((r) => { arrive = r; }));
  mock.timers.tick(10_000);
  assert.equal(speaker.played.length, 2);
  arrive(goes(page, "B", "B@0"));
  await soon();
  assert.equal(speaker.played.at(-1), "B@0");
});

test("a pause on the way to a video with a player of its own goes on there, for ten minutes of its own", async () => {
  const { sound, speaker, silence } = locked();
  let arrive!: (next: NextSound) => void;
  sound.skip(() => new Promise<NextSound>((r) => { arrive = r; }));
  sound.pause();
  mock.timers.tick(60_000);
  arrive({ source: "B@0", leaves: true });
  await soon();
  const next = soundOf({ video: "B", ready: true, states: [] });
  next.adopt();
  assert.deepEqual([speaker.src, speaker.played], ["B@0", ["A@300"]]);
  mock.timers.tick(9.5 * 60_000);
  assert.ok(!silence.paused, "ten minutes after the pause, but not after the next one");
  next.play();
  assert.deepEqual(speaker.played, ["A@300", "B@0"]);
  next.pause();
  mock.timers.tick(10 * 60_000);
  assert.ok(silence.paused);
});

test("the page is told of a pause while the next sound is on its way, for somebody who is back before it", () => {
  const { sound } = locked();
  let paused = () => false;
  sound.skip((so) => { paused = so; return new Promise(() => {}); });
  assert.equal(paused(), false);
  sound.pause();
  assert.equal(paused(), true);
  sound.play();
  assert.equal(paused(), false);
});
