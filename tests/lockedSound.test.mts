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

const screen: Screen = { leaves: () => true, heard: () => true, time: () => 300, rate: () => 1, speed() {}, over: () => false, stopped: () => true, stop() {}, front() {}, go() {}, onStop: () => () => {} };
type Page = { video: string; ready: boolean; states: boolean[]; find?: (there?: boolean) => void; listens?: boolean; place?: number; muted?: boolean; did?: string[]; alone?: boolean; last?: boolean };
/** What a component gets from the hook. `video` is the one on the page, `find` has the server answer whether there is a sound, and `did` hears what the page was asked to do. One that is `alone` has nothing to do about a sound that breaks off, and nothing comes after the `last` one. */
function soundOf(page: Page) {
  let sound!: ReturnType<typeof useLockedSound>;
  const Player = () => {
    const did = (what: string) => { page.did?.push(what); };
    sound = useLockedSound({ ...screen, heard: () => !page.muted, go: (to) => did(`go to ${to}`) }, {
      get of() { return page.video; }, listens: page.listens ?? false, place: () => page.place ?? 0,
      source: (from) => (page.ready ? `${page.video}@${from}` : null),
      coming: () => new Promise((r) => { page.find = (there = true) => { page.ready = there; r(there); }; }),
      setPlaying: (playing) => { page.states.push(playing); }, resume: () => did("resume"), none: () => did("none"), ended: () => { did("ended"); return !page.last; },
      ...(page.did && !page.alone && { lost: () => did("lost") }),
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
/** Video A on an open page, for somebody who chose to only listen 300 seconds into it. */
function chosen(more: Partial<Page> = {}) {
  see("visible");
  const page: Page = { video: "A", ready: true, states: [], listens: true, place: 300, did: [], ...more }, sound = soundOf(page);
  sound.play();
  const [speaker, silence] = [Player.all.find((p) => p.src.startsWith("A@")), Player.all.find((p) => p.played.includes("blob:silence"))];
  return { page, sound, speaker: speaker!, silence: silence! };
}
const see = (state: "visible" | "hidden") => Object.assign(document, { visibilityState: state });
const soon = async () => { for (let i = 0; i < 10; i++) await Promise.resolve(); };
/** What `Playing` answers once it knows whether the video has a sound. */
const goes = (page: Page, to: string, source: string | null): NextSound => { page.video = to; page.ready = source !== null; return { of: to, source, leaves: false }; };

let last: ReturnType<typeof useLockedSound> | undefined;
beforeEach(() => { phone("Apple Computer, Inc."); see("hidden"); Player.starts = true; for (const p of Player.all) p.played.length = 0; mock.timers.enable({ apis: ["setTimeout"] }); });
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
  sound.skip(async () => ({ of: "B", source: null, leaves: true }));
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
  arrive({ of: "B", source: "B@0", leaves: true });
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

test("only listening, the sound plays on the open page from where the page is, also when the video was muted", () => {
  const { sound, speaker, silence, page } = chosen({ muted: true });
  assert.deepEqual(speaker.played, ["A@300"]);
  assert.ok(silence.paused, "nothing has to keep an open page awake");
  assert.equal(sound.wanted(), true);
  assert.ok(sound.takes());
  assert.equal(page.states.at(-1), true);
});

test("only listening, a pause on the open page holds no silence, which would stop other apps, and one on the lock screen does", () => {
  const { sound, speaker, silence } = chosen();
  sound.pause();
  assert.deepEqual([speaker.paused, silence.paused, sound.wanted()], [true, true, false]);
  sound.play();
  assert.equal(speaker.played.length, 2);
  see("hidden");
  sound.pause();
  assert.ok(!silence.paused);
});

test("with the picture back, the video goes on from the second the sound was at, and stands still if that did", () => {
  const { page, sound, speaker } = chosen();
  speaker.currentTime = 320;
  speaker.dispatchEvent(new Event("timeupdate"));
  sound.listen(false);
  assert.deepEqual([page.did, speaker.src, sound.wanted()], [["go to 320", "resume"], "", null]);
  const paused = chosen();
  paused.sound.pause();
  paused.sound.listen(false);
  assert.deepEqual(paused.page.did, ["go to 300"]);
  assert.equal(paused.page.states.at(-1), false);
});

test("only listening, the picture is asked back when there is nothing to hear, but not while nobody is there to see it", async () => {
  const seen = chosen({ ready: false });
  assert.equal(seen.sound.wanted(), true, "it is on its way");
  seen.page.find!(false);
  await soon();
  assert.deepEqual(seen.page.did, ["none"]);
  seen.sound.end();
  const unseen = chosen({ ready: false });
  see("hidden");
  unseen.page.find!(false);
  await soon();
  assert.deepEqual([unseen.page.did, unseen.sound.wanted()], [[], false]);
});

test("only listening, somebody who is back to a video without a sound gets its picture, and one paused by hand stays as it is", async () => {
  const none = chosen(), { page } = none;
  const leave = none.sound.attend();
  see("hidden");
  none.sound.skip(async () => goes(page, "B", null));
  await soon();
  assert.deepEqual(page.did, []);
  see("visible");
  document.dispatchEvent(new Event("visibilitychange"));
  assert.deepEqual(page.did, ["none"], "and is not told that the one before it has ended");
  leave();
  // Back before it turned out that there is none.
  const other: Page = { video: "B", ready: false, states: [], listens: true, did: [] }, early = chosen();
  see("hidden");
  early.sound.skip(async () => ({ of: "B", source: null, leaves: true }));
  see("visible");
  await soon();
  soundOf(other).adopt();
  assert.deepEqual([early.page.did, other.did], [[], ["none"]]);
  last!.end();
  // The same in the player that has the one before it until the page is there.
  const same = chosen();
  see("hidden");
  same.sound.skip(async () => ({ of: "B", source: null, leaves: false }));
  see("visible");
  await soon();
  assert.deepEqual(same.page.did, [], "the one before it is not moved to where this one starts");
  same.page.video = "B";
  same.sound.adopt();
  assert.deepEqual(same.page.did, ["none"]);
  same.sound.end();
  const paused = chosen(), gone = paused.sound.attend();
  see("hidden");
  paused.sound.pause();
  see("visible");
  document.dispatchEvent(new Event("visibilitychange"));
  assert.deepEqual(paused.page.did, []);
  gone();
});

test("only listening, the end of a sound that somebody has gone on from is not told once they are back", async () => {
  const { page, sound, speaker } = chosen(), leave = sound.attend();
  see("hidden");
  speaker.ended = true;
  sound.skip(() => new Promise(() => {}));
  see("visible");
  document.dispatchEvent(new Event("visibilitychange"));
  assert.deepEqual(page.did, []);
  leave();
  speaker.ended = false;
});

test("only listening, a sound that breaks off is left to the page, and without one to ask it is asked for again a few times", async () => {
  const plex = chosen();
  plex.speaker.dispatchEvent(new Event("error"));
  assert.deepEqual(plex.page.did, ["lost"]);
  plex.sound.end();
  const youtube = chosen({ alone: true }), { page, sound, speaker } = youtube, breaks = () => speaker.dispatchEvent(new Event("error"));
  speaker.currentTime = 320;
  speaker.dispatchEvent(new Event("timeupdate"));
  for (const seconds of [1.5, 4.5, 13.5, 40.5]) {
    breaks();
    assert.deepEqual([speaker.paused, sound.wanted()], [true, true], "it is on its way");
    mock.timers.tick(seconds * 1000 - 1);
    await soon();
    assert.equal(page.find, undefined);
    mock.timers.tick(1);
    await soon();
    page.find!();
    page.find = undefined;
    await soon();
    assert.deepEqual([speaker.src, speaker.paused], ["A@320", false]);
  }
  breaks();
  await soon();
  assert.deepEqual(page.did, ["none"], "there is nothing to be had, and the picture is asked back");
});

test("only listening, a sound that breaks off after a pause is asked for by a press on play", async () => {
  const { page, sound, speaker } = chosen({ alone: true });
  sound.pause();
  speaker.dispatchEvent(new Event("error"));
  mock.timers.tick(60_000);
  await soon();
  assert.deepEqual([sound.wanted(), page.find], [false, undefined]);
  sound.play();
  await soon();
  assert.ok(page.find, "the page was asked for a new address");
});

test("a sound let go of before its stream ends goes on from the same second", () => {
  const { page, sound, speaker } = chosen();
  speaker.currentTime = 340;
  speaker.dispatchEvent(new Event("timeupdate"));
  assert.equal(sound.wanted(), true);
  sound.leave();
  assert.deepEqual([page.did, speaker.src, sound.wanted()], [["go to 340"], "", null]);
  sound.leave();
  assert.deepEqual(page.did, ["go to 340"], "the video itself is what plays now");
  page.place = 340;
  sound.play();
  assert.equal(speaker.src, "A@340");
});

test("another video on the page ends a sound that is not of it, and leaves its own alone", () => {
  const { page, sound, speaker } = chosen();
  sound.adopt();
  assert.equal(speaker.src, "A@300");
  page.video = "B";
  sound.adopt();
  assert.deepEqual([speaker.src, sound.time(), page.did], ["", null, []]);
});

test("only listening on the open page, next is left to the page itself, and on the lock screen it is not", () => {
  const { sound } = chosen();
  assert.equal(sound.skip(() => new Promise(() => {})), false);
  see("hidden");
  assert.equal(sound.skip(() => new Promise(() => {})), true);
});

test("only listening, a video that is over by the time somebody hears its end tells the page at once", () => {
  const { page, speaker } = chosen();
  speaker.ended = true;
  speaker.dispatchEvent(new Event("ended"));
  assert.deepEqual([page.did, page.states.at(-1)], [["ended"], false]);
  speaker.ended = false;
});

test("only listening, the picture of a video that was heard to its end stands there, unless another one follows", () => {
  const over = (more: Partial<Page>) => {
    const { page, sound, speaker } = chosen(more);
    speaker.ended = true;
    sound.listen(false);
    speaker.ended = false;
    return page.did;
  };
  assert.deepEqual([over({}), over({ last: true })], [["ended"], ["ended", "go to 300"]]);
});

test("only listening, a player that was paused when its turn was over asks again for a sound that breaks off in its next one", async () => {
  const other: Page = { video: "B", ready: true, states: [], listens: true, did: [], alone: true }, waits = soundOf(other);
  waits.pause();
  const { sound, speaker } = chosen();
  see("hidden");
  sound.skip(async () => ({ of: "B", source: "B@0", leaves: true }));
  await soon();
  waits.adopt();
  see("visible");
  speaker.dispatchEvent(new Event("error"));
  assert.equal(waits.wanted(), true, "it is on its way");
  waits.end();
});

test("only listening, a sound that broke off is not asked for again during a pause, or once another video is", async () => {
  const { page, sound, speaker } = chosen({ alone: true });
  speaker.dispatchEvent(new Event("error"));
  sound.pause();
  mock.timers.tick(60_000);
  await soon();
  assert.deepEqual([sound.wanted(), page.find, page.did], [false, undefined, []]);
  sound.play();
  await soon();
  page.find!();
  page.find = undefined;
  await soon();
  assert.deepEqual([speaker.src, speaker.paused], ["A@300", false]);
  speaker.dispatchEvent(new Event("error"));
  see("hidden");
  sound.skip(() => new Promise(() => {}));
  mock.timers.tick(60_000);
  await soon();
  assert.equal(page.find, undefined);
});

test("only listening, the tries for a sound that breaks off are counted for that sound, however long they take, until it has been heard for a minute", async () => {
  mock.timers.reset();
  mock.timers.enable({ apis: ["setTimeout", "Date"] });
  const { page, sound, speaker } = chosen({ alone: true });
  /** Breaks off, and is there again after the wait. */
  const breaks = async () => {
    speaker.dispatchEvent(new Event("error"));
    mock.timers.tick(41_000);
    await soon();
    page.find?.();
    page.find = undefined;
    await soon();
  };
  for (let i = 0; i < 6; i++) { await breaks(); mock.timers.tick(61_000); }
  assert.deepEqual(page.did, [], "it was heard for a minute each time");
  Player.starts = false;
  for (let i = 0; i < 4; i++) { await breaks(); mock.timers.tick(61_000); }
  assert.deepEqual(page.did, []);
  see("hidden");
  sound.skip(async () => goes(page, "B", "B@0"));
  await soon();
  see("visible");
  for (let i = 0; i < 4; i++) { await breaks(); mock.timers.tick(61_000); }
  assert.deepEqual(page.did, [], "the next one has as many");
  await breaks();
  assert.deepEqual(page.did, ["none"]);
});
