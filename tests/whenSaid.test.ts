import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { whenSaid } from "../lib/whenSaid";

describe("when a line is said", () => {
  const near = (span: { start: number; end: number }) => [span.start, span.end].map((n) => Number(n.toFixed(2)));
  const line = (start: number, end: number, text: string) => ({ start, end, text });

  it("leaves a little air, but not into the lines around it", () => {
    const lines = [line(0, 2, "はい"), line(2.1, 4, "そうです"), line(4, 6, "ね"), line(9, 10, "うん")];
    assert.deepEqual(near(whenSaid(lines, 1, 1, "ja")), [2, 4]);
    assert.deepEqual(near(whenSaid(lines, 1, 2, "ja")), [2, 6.3]);
    assert.deepEqual(near(whenSaid(lines, 0, 0, "ja")), [0, 2.1]);
  });

  it("runs on when the line has more in it than its time allows", () => {
    // 35 letters in 3 seconds, then nothing for 10.
    const long = "最近青い海見た?日本の海はね、あんまり青くない。汚い。宇宙から見た地球を見ると";
    assert.deepEqual(near(whenSaid([line(260, 263, long), line(273, 275, "うん")], 0, 0, "ja")), [259.8, 269.05]);
    assert.deepEqual(near(whenSaid([line(260, 263, long), line(264, 275, "うん")], 0, 0, "ja")), [259.8, 264]);
    // Fast, and still possible.
    assert.deepEqual(near(whenSaid([line(10, 12, "I would have told you about that")], 0, 0, "en")), [9.8, 12.3]);
  });
});
