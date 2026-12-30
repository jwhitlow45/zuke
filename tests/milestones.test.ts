import assert from "node:assert/strict";
import { test } from "node:test";
import { leftOf, levelOf, milestoneName, milestones, newsOf, pilesOf, type Milestone } from "../lib/milestones.ts";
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
  assert.deepEqual([recapHref("2026-11", null, true), recapHref("2026-11", "ja", true)], ["/recap/2026-11?play", "/recap/2026-11?language=ja&play"]);
});

test("hours are reached on the day that completes them, in each language on its own", () => {
  const { reached, ahead } = milestones([day("2026-11-29", 9), day("2026-11-30", 1), day("2026-11-30", 9.5, "ko"), day("2026-12-01", 13, "ko"), day("2026-12-02", 15)], [], 0);
  assert.deepEqual(said(reached), ["2026-11-30 10 hours of Japanese", "2026-12-01 10 hours of Korean", "2026-12-02 25 hours of Japanese"]);
  // Korean has 22.5 of 25 hours and is closer to its next badge, but Japanese has 25 and the badge on top.
  assert.deepEqual(ahead.filter((a) => a.kind === "hours"), [{ kind: "hours", count: 50, language: "ja", left: 25, share: 0.5 }]);
});

test("hours agree with what the pages show, which is whole minutes", () => {
  // 9 hours, 59 minutes, and 40 seconds is shown as 10 hours.
  assert.deepEqual(said(milestones([{ day: "2026-11-30", language: "ja", seconds: 10 * HOUR - 20 }], [], 0).reached), ["2026-11-30 10 hours of Japanese"]);
  assert.deepEqual(said(milestones([{ day: "2026-11-30", language: "ja", seconds: 10 * HOUR - 40 }], [], 0).reached), []);
});

test("every number passed on one day is reached, only the highest is news, and there is always a next one", () => {
  const { reached, ahead } = milestones([day("2026-11-01", 60), day("2026-11-02", 3000)], [{ day: "2026-11-01", count: 49 }, { day: "2026-11-02", count: 1 }, { day: "2026-11-03", count: 2000 }], 1);
  assert.deepEqual(said(reached), ["2026-11-01 10 hours of Japanese", "2026-11-01 25 hours of Japanese", "2026-11-01 50 hours of Japanese",
    ...["100", "250", "500", "1,000", "1,500", "2,000", "3,000"].map((n) => `2026-11-02 ${n} hours of Japanese`), "2026-11-02 50 words saved",
    ...["100", "250", "500", "1,000", "2,000"].map((n) => `2026-11-03 ${n} words saved`)]);
  assert.deepEqual(newsOf(reached, ["2026-11-01", "2026-11-02"], "2026-11-02"), { milestone: { kind: "hours", count: 3000, language: "ja", day: "2026-11-02" } });
  assert.deepEqual(ahead.map((a) => [a.kind, a.count, a.left]), [["hours", 4000, 940], ["days", 7, 6], ["words", 3000, 950]]);
});

test("days in a row are reached once each, by the longest run so far, and the next is counted from now", () => {
  const run = (from: string, days: number) => Array.from({ length: days }, (_, i) => day(addDays(from, i), 0.1));
  // Two languages on one day are one day, and a day without any time ends the run.
  const time = [...run("2026-10-27", 8), day("2026-11-03", 0.1, "ko"), day("2026-11-04", 0), ...run("2026-11-05", 31)];
  const { reached, ahead } = milestones(time, [], 31);
  assert.deepEqual(said(reached.filter((m) => m.kind === "days")), ["2026-11-02 7 days in a row", "2026-12-04 30 days in a row"]);
  assert.deepEqual(ahead.find((a) => a.kind === "days"), { kind: "days", count: 100, language: undefined, left: 69, share: 0.31 });
  // With the run broken it starts over.
  assert.deepEqual(milestones(time, [], 0).ahead.find((a) => a.kind === "days"), { kind: "days", count: 100, language: undefined, left: 100, share: 0 });
});

test("nothing logged and no words reach nothing", () => {
  const { reached, ahead } = milestones([], [], 0);
  assert.deepEqual([reached, ahead.map((a) => [a.kind, a.count, a.share])], [[], [["days", 7, 0], ["words", 50, 0]]]);
});

test("badges lie in a pile for each kind, the highest on top, and get more elaborate", () => {
  const reached: Milestone[] = [{ kind: "hours", count: 10, language: "ja", day: "2026-11-01" }, { kind: "days", count: 7, day: "2026-11-07" }, { kind: "hours", count: 25, language: "ja", day: "2026-11-08" }, { kind: "hours", count: 10, language: "ko", day: "2026-11-20" }];
  const [days, hours, words] = pilesOf(reached, [{ kind: "hours", count: 50, language: "ja", left: 5, share: 0.9 }]);
  assert.deepEqual([days!.kind, days!.badges.length, days!.next], ["days", 1, null]);
  assert.deepEqual([hours!.badges.map((b) => [b.count, b.language]), hours!.next!.count], [[[10, "ja"], [10, "ko"], [25, "ja"]], 50]);
  assert.deepEqual(words, { kind: "words", badges: [], next: null });
  assert.deepEqual([10, 25, 2000, 3000, 9000].map((n) => levelOf("hours", n)), [1, 2, 9, 9, 9]);
  assert.deepEqual([[7, 30, 100, 365, 3650].map((n) => levelOf("days", n)), [50, 100, 250, 500, 1000, 8000].map((n) => levelOf("words", n))], [[1, 3, 5, 7, 9], [1, 2, 3, 5, 6, 9]]);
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

test("what is left and the time so far make the number on the badge", () => {
  const left = (hours: number) => leftOf(milestones([day("2026-12-01", hours)], [], 1).ahead[0]!).replace(/\u00a0/g, " ");
  // Shown as "53h", without its minutes.
  assert.equal(left(53.4), "47h to go");
  assert.equal(left(4.75), "5h 15m to go");
});
