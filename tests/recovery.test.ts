import assert from "node:assert/strict";
import { test } from "node:test";
import { recovery } from "../components/recovery";

/** A player whose streams break until `back`, and which asks again as LibraryWatch does. `breaks` is how many more break after that. */
function outage(back: number, breaks = 0, answer: number | undefined = 502) {
  let time = 0, asked = 0;
  const recover = recovery(() => time);
  for (let left = breaks; ; asked++) {
    if (time >= back && left-- <= 0) return { asked, time, converts: recover.converts(), blamed: null };
    // Safari takes an answer without a stream for one that it cannot play.
    if (recover.failed(time > 0)) { time += 50; continue; }
    const { again, blamed } = recover.heard(time >= back ? 200 : answer);
    if (!again) return { asked, time, converts: recover.converts(), blamed };
    time += 4000;
  }
}

test("a video goes on whenever its server is back, and the browser is not blamed for the time without it", () => {
  for (const answer of [502, 503, 504, undefined]) for (let back = 1000; back < 130_000; back += 500) for (const breaks of [0, 1]) {
    const { asked, time, blamed } = outage(back, breaks, answer);
    assert.equal(blamed, null, `back after ${back}, ${breaks} more broke`);
    assert.ok(time <= back + 4000 * (breaks + 1), `on again at ${time} after ${back}`);
    assert.ok(asked <= back / 4000 + 4 + breaks, `${asked} asked for in ${back}`);
  }
});

test("a server that was gone does not have to convert the video from then on", () => {
  for (let back = 1000; back < 130_000; back += 500) assert.equal(outage(back).converts, false);
});

test("a browser that cannot play what is there gets it converted, and is blamed when that does not help", () => {
  let time = 0;
  const recover = recovery(() => time), answers: unknown[] = [];
  assert.equal(recover.converts(), false);
  for (let i = 0; i < 5; i++, time += 4000) {
    if (recover.failed(true)) { answers.push("at once"); continue; }
    const { again, blamed } = recover.heard(200);
    answers.push([again, blamed]);
    assert.equal(recover.converts(), true);
  }
  assert.deepEqual(answers, ["at once", "at once", [true, null], [true, null], [false, "browser"]]);
});

test("a stream that the server dropped is only asked for anew", () => {
  let time = 0;
  const recover = recovery(() => time);
  for (let i = 0; i < 5; i++, time += 3600_000) assert.deepEqual([recover.failed(false), recover.converts()], [true, false]);
});

test("a server that refuses is not asked again", () => {
  const recover = recovery();
  for (let i = 0; i < 3; i++) recover.failed(false);
  assert.deepEqual(recover.heard(404), { again: false, blamed: "server", long: false });
});

test("after a long time without the server, somebody has to start the video", () => {
  let time = 0;
  const recover = recovery(() => time), lost = () => recover.heard(502).long;
  assert.equal(lost(), false);
  time += 9 * 60_000;
  assert.equal(lost(), false);
  time += 2 * 60_000;
  assert.equal(lost(), true);
  recover.works();
  assert.equal(lost(), false);
});
