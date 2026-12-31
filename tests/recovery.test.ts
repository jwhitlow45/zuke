import assert from "node:assert/strict";
import { test } from "node:test";
import { recovery } from "../components/recovery";

type Outage = { back: number; breaks?: number; answer?: number | "none"; takes?: number; reason?: number };
/**
 * A player that asks for streams as LibraryWatch does. They break until `back`,
 * each after it `takes` that long, and so do some more after that. `reason` is
 * how long it takes to hear why.
 */
function outage({ back, breaks = 0, answer = 502, takes = 50, reason = 50 }: Outage) {
  let time = 0, streams = 0, reasons = 0;
  const recover = recovery(() => time);
  // The one that was playing.
  recover.loads();
  time = 1;
  for (let by: "server" | "unclear" = "server"; ; streams++, by = "unclear") {
    const at = time > back;
    if (streams && at && breaks-- <= 0) return { streams, reasons, time, long: recover.loads(), converts: recover.converts(), blamed: null };
    if (streams) time += takes;
    if (recover.failed(by)) continue;
    time += reason;
    reasons++;
    const { again, blamed } = recover.heard(time > back ? 200 : answer === "none" ? undefined : answer);
    if (!again) return { streams, reasons, time, long: false, converts: recover.converts(), blamed };
    time += 4000;
  }
}

test("a video goes on whenever its server is back, and the browser is not blamed for the time without it", () => {
  for (const answer of [502, 503, 504, "none"] as const) for (const [takes, reason] of [[50, 50], [7000, 3000], [31_000, 15_000], [60_000, 20_000]] as const) for (let back = 1000; back < 400_000; back += 1500) for (const breaks of [0, 1]) {
    const got = outage({ back, breaks, answer, takes, reason }), round = takes + reason + 4000;
    assert.equal(got.blamed, null, `back after ${back}, ${breaks} more broke, ${takes}`);
    assert.ok(got.time <= back + round * (breaks + 1), `on again at ${got.time} after ${back}`);
    assert.ok(got.streams <= back / round + 4 + breaks, `${got.streams} asked for in ${back}`);
    // However slowly each one breaks, somebody hears why after the third.
    assert.ok(back < 3 * takes || got.reasons > 0, `no reason in ${back} at ${takes}`);
  }
});

test("after ten minutes without its server a video waits to be started", () => {
  for (const [takes, reason] of [[50, 50], [31_000, 15_000], [60_000, 20_000]] as const) for (const minutes of [1, 5, 8, 11, 60]) assert.equal(outage({ back: minutes * 60_000, takes, reason }).long, minutes > 10, `${minutes} minutes, ${takes}`);
});

test("a computer that slept meanwhile does not start it either, unless somebody pressed play", () => {
  for (const pressed of [false, true]) {
    let time = 0;
    const recover = recovery(() => time);
    for (let i = 0; i < 3; i++) recover.failed("server");
    recover.heard(502);
    time += 11 * 60_000;
    recover.forget();
    if (pressed) recover.here();
    assert.equal(recover.loads(), !pressed);
    assert.equal(recover.loads(), false);
  }
});

test("a server that was gone does not have to convert the video from then on", () => {
  for (let back = 0; back < 130_000; back += back < 1000 ? 25 : 500) assert.equal(outage({ back }).converts, false, `back after ${back}`);
});

test("a browser that cannot play what is there gets it converted, and is blamed when that does not help", () => {
  for (const by of ["browser", "unclear"] as const) {
    let time = 0;
    const recover = recovery(() => time), answers: unknown[] = [];
    for (let i = 0; i < 5; i++, time += 4000) {
      if (recover.failed(by)) { answers.push(["at once", recover.converts()]); continue; }
      const { again, blamed } = recover.heard(200);
      answers.push([again, blamed, recover.converts()]);
    }
    assert.deepEqual(answers, [["at once", by === "browser"], ["at once", by === "browser"], [true, null, by === "browser"], [true, null, true], [false, "browser", true]]);
  }
});

test("a stream that the server dropped is only asked for anew", () => {
  let time = 0;
  const recover = recovery(() => time);
  for (let i = 0; i < 5; i++, time += 3600_000) {
    recover.loads();
    time += 1000;
    assert.deepEqual([recover.failed("server"), recover.converts()], [true, false]);
  }
});

test("a server that refuses is not asked again", () => {
  const recover = recovery();
  for (let i = 0; i < 3; i++) recover.failed("server");
  assert.deepEqual(recover.heard(404), { again: false, blamed: "server" });
});
