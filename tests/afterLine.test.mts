import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { endOfLine, listen, type Listening } from "../lib/afterLine";

const line = (start: number, end: number) => ({ start, end, text: "" });

describe("what happens after a line", () => {
  const lines = [line(1, 3), line(3, 5), line(8, 10)];
  /** Plays from one time to another and says where lines ended. */
  const play = (from: number, to: number, before: Listening | null = null, step = 0.02) => {
    let now = before;
    const ends: [line: number, at: number][] = [];
    for (let t = from; t <= to; t += step) {
      const heard = listen(lines, now, t);
      now = heard.now;
      if (heard.ended) ends.push([now!.line, Math.round(t * 10) / 10]);
    }
    return { ends, now };
  };

  it("ends each line once, before the next one begins, or a moment after its words", () => {
    assert.deepEqual(play(0, 12).ends, [[0, 3], [1, 5.2], [2, 10.2]]);
    assert.deepEqual(play(0, 12, null, 0.25).ends.map(([n]) => n), [0, 1, 2]);
  });
  it("goes on to the next line when the video goes on from where it stopped", () => {
    const { now } = play(0, 2.98);
    assert.deepEqual([now!.line, now!.done], [0, true]);
    assert.deepEqual(play(2.98, 5.3, now).ends, [[1, 5.2]]);
  });
  it("starts over after a jump, and does not end a line nobody heard", () => {
    const { now } = play(1, 2);
    assert.deepEqual(play(6, 7.9, now).ends, []);
    assert.deepEqual(play(8.5, 11, now).ends, [[2, 10.2]]);
  });
  it("hears a line again after going back to its start", () => {
    const { now } = play(8, 10.3);
    assert.deepEqual(play(8, 10.3, { ...now!, done: false, seen: 8 }).ends, [[2, 10.2]]);
  });
  it("ends two people talking at once together", () => {
    const both = [line(1, 2), line(1, 4), line(3.5, 6)];
    assert.equal(endOfLine(both, 0), 3.45);
    assert.equal(endOfLine(both, 2), 6.2);
  });
});
