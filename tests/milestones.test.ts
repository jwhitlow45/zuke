import assert from "node:assert/strict";
import { test } from "node:test";
import { milestoneName, milestones, newsOf, type Milestone } from "../lib/milestones.ts";
import { daysOf, periodBefore, periodName, periodsOf, recapHref, shortName } from "../lib/periods.ts";
import { addDays } from "../lib/time.ts";

const HOUR = 3600;
const day = (d: string, hours: number, language = "ja") => ({ day: d, language, seconds: hours * HOUR });
const said = (reached: Milestone[]) => reached.map((m) => `${m.day} ${milestoneName(m).replace(/\u00a0/g, " ")}`);

test("a month knows its days, its name, and the one before", () => {
  assert.deepEqual(daysOf("2026-11"), ["2026-11-01", "2026-11-30"]);
  assert.deepEqual(daysOf("2026-12"), ["2026-12-01", "2026-12-31"]);
  assert.deepEqual([daysOf("2026-02")[1], daysOf("2028-02")[1]], ["2026-02-28", "2028-02-29"]);
  assert.deepEqual(daysOf("2026"), ["2026-01-01", "2026-12-31"]);
  assert.deepEqual(["2026-01", "2026-12", "2026"].map(periodBefore), ["2025-12", "2026-11", "2025"]);
  assert.deepEqual([periodName("2026-11"), shortName("2026-11"), periodName("2026"), shortName("2026")].map((n) => n.replace(/\u00a0/g, " ")), ["November 2026", "November", "2026", "2026"]);
  assert.deepEqual(periodsOf(["2025-12-31", "2026-01-01", "2026-01-02", "2026-03-01"]), ["2025", "2025-12", "2026", "2026-01", "2026-03"]);
  assert.deepEqual([recapHref(null, null), recapHref("2026-11", null), recapHref("2026", "ja")], ["/recap", "/recap/2026-11", "/recap/2026?language=ja"]);
});

test("hours are reached on the day that completes them, in each language on its own", () => {
  const { reached, ahead } = milestones([day("2026-11-29", 9), day("2026-11-30", 1), day("2026-11-30", 9.5, "ko"), day("2026-12-01", 1, "ko"), day("2026-12-02", 5)], [], 0);
  assert.deepEqual(said(reached), ["2026-11-30 10 hours of Japanese", "2026-12-01 10 hours of Korean"]);
  // Japanese has 15 of 25 hours, and Korean 10.5, so Japanese is the closer one.
  assert.deepEqual(ahead, [{ kind: "hours", count: 25, language: "ja", left: 10, share: 0.6 }]);
});

test("hours agree with what the pages show, which is whole minutes", () => {
  // 9 hours, 59 minutes, and 40 seconds is shown as 10 hours.
  assert.deepEqual(said(milestones([{ day: "2026-11-30", language: "ja", seconds: 10 * HOUR - 20 }], [], 0).reached), ["2026-11-30 10 hours of Japanese"]);
  assert.deepEqual(said(milestones([{ day: "2026-11-30", language: "ja", seconds: 10 * HOUR - 40 }], [], 0).reached), []);
});

test("of several numbers passed on one day only the highest is told, and there is always a next one", () => {
  const { reached, ahead } = milestones([day("2026-11-01", 60), day("2026-11-02", 3000)], [{ day: "2026-11-01", count: 49 }, { day: "2026-11-02", count: 1 }, { day: "2026-11-03", count: 2000 }], 1);
  assert.deepEqual(said(reached), ["2026-11-01 50 hours of Japanese", "2026-11-02 3,000 hours of Japanese", "2026-11-02 50 words saved", "2026-11-03 2,000 words saved"]);
  assert.deepEqual(ahead.map((a) => [a.kind, a.count, a.left]), [["hours", 4000, 940], ["days", 7, 6], ["words", 3000, 950]]);
});

test("days in a row are reached once each, by the longest run so far, and the next is counted from now", () => {
  const run = (from: string, days: number) => Array.from({ length: days }, (_, i) => day(addDays(from, i), 0.1));
  // Two languages on one day are one day, and a day without any time ends the run.
  const time = [...run("2026-10-27", 8), day("2026-11-03", 0.1, "ko"), day("2026-11-04", 0), ...run("2026-11-05", 31)];
  const { reached, ahead } = milestones(time, [], 31);
  assert.deepEqual(said(reached.filter((m) => m.kind === "days")), ["2026-11-02 7 days in a row", "2026-12-04 30 days in a row"]);
  assert.deepEqual(ahead.find((a) => a.kind === "days"), { kind: "days", count: 100, language: undefined, left: 69, share: 0.31 });
  // With the run broken there is nothing to say about the next one.
  assert.equal(milestones(time, [], 0).ahead.some((a) => a.kind === "days"), false);
});

test("nothing logged and no words reach nothing", () => {
  assert.deepEqual(milestones([], [], 0), { reached: [], ahead: [] });
});

test("Today tells a milestone on its day only, and otherwise a month that has just ended", () => {
  const reached: Milestone[] = [{ kind: "words", count: 500, day: "2026-12-02" }, { kind: "hours", count: 100, language: "ja", day: "2026-12-02" }];
  const days = ["2026-10-30", "2026-11-15", "2026-12-02"];
  assert.deepEqual(newsOf(reached, days, "2026-12-02"), { milestone: reached[1] });
  assert.deepEqual(newsOf(reached, days, "2026-12-01"), { ended: "2026-11" });
  assert.deepEqual(newsOf(reached, days, "2026-12-03"), { ended: "2026-11" });
  assert.equal(newsOf(reached, days, "2026-12-04"), null);
  // Nothing in November, so there is nothing to look back on.
  assert.equal(newsOf([], ["2026-10-30"], "2026-12-01"), null);
  assert.equal(newsOf([], [], "2026-12-01"), null);
});

test("in January it is the year, unless December was all of it", () => {
  assert.deepEqual(newsOf([], ["2026-11-15", "2026-12-20"], "2027-01-01"), { ended: "2026" });
  assert.deepEqual(newsOf([], ["2026-12-20"], "2027-01-01"), { ended: "2026-12" });
  assert.equal(newsOf([], ["2026-11-15"], "2027-01-01"), null);
});
