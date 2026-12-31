import assert from "node:assert/strict";
import { test } from "node:test";
import { endAtLastPiece } from "../components/streamEnd";

const Events = { FRAG_LOADED: "loaded", BUFFER_EOS: "over", DESTROYING: "gone" } as unknown as Parameters<typeof endAtLastPiece>[0]["Events"];

/** A player that has the seconds from `start` to `end`, and writes down what is asked of hls.js. */
function player(start: number, end: number, at: number) {
  const asked: string[] = [], on: Record<string, (name: string, data: { payload: ArrayBuffer }) => void> = {}, el = new EventTarget() as EventTarget & { currentTime: number; buffered: TimeRanges };
  el.currentTime = at;
  el.buffered = { length: 1, start: () => start, end: () => end };
  const hls = { on: (name: string, hear: (typeof on)[string]) => { on[name] = hear; }, trigger: (name: string) => asked.push(name), startLoad: (from: number) => asked.push(`from ${from}`), stopLoad: () => asked.push("stop") };
  el.addEventListener("error", () => asked.push("broken"));
  const over = endAtLastPiece({ Events }, hls as unknown as Parameters<typeof endAtLastPiece>[1], el as unknown as Parameters<typeof endAtLastPiece>[2]);
  return { asked, over, el, loads: (bytes: number) => on.loaded!("loaded", { payload: new ArrayBuffer(bytes) }), leaves: () => (on.gone as () => void)() };
}

test("a video is over at the first empty piece, however long the server said it is", () => {
  for (const bytes of [0, 188]) {
    const { asked, over, loads } = player(1220, 1262, 1222);
    loads(755_572);
    assert.equal(over(), false);
    loads(bytes);
    assert.deepEqual([over(), asked], [true, ["stop", "over"]]);
  }
});

test("going back from the end loads again", () => {
  const { asked, over, el, loads } = player(60, 90, 80);
  loads(188);
  el.currentTime = 5;
  el.dispatchEvent(new Event("seeking"));
  assert.deepEqual([over(), asked], [false, ["stop", "over", "from 5"]]);
});

test("the next stream on the same player is not touched", () => {
  const { asked, el, loads, leaves } = player(60, 90, 80);
  loads(188);
  leaves();
  el.dispatchEvent(new Event("seeking"));
  assert.deepEqual(asked, ["stop", "over"]);
});

test("a jump past the end goes back until there is something, and starts small again the next time", () => {
  const { asked, over, el, loads } = player(0, 3, 130);
  for (let i = 0; i < 3; i++) loads(0);
  assert.deepEqual([over(), el.currentTime, asked], [false, 116, ["stop", "from 128", "stop", "from 124", "stop", "from 116"]]);
  loads(900_000);
  el.currentTime = 120;
  loads(0);
  assert.equal(el.currentTime, 118);
});

test("a stream counts as broken once not even its start has anything", () => {
  const { asked, over, el, loads } = player(400, 500, 3);
  for (let i = 0; i < 3; i++) loads(0);
  assert.deepEqual([over(), el.currentTime, asked], [false, 0, ["stop", "from 1", "stop", "from 0", "stop", "broken"]]);
});
