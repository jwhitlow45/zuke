import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { apart, dailyOf, daysBetween, goalDay, goalName, goalOn, neededOn, NO_PAST, outlook, paceOf, secondsFrom, type Goal, type Past } from "../lib/goalMath";
import { blocksOf, readToday, USUAL_TODAY, TODAY_SECTIONS } from "../lib/sections";
import { addDays } from "../lib/time";
import { hourName, hoursName, mostlyIn } from "../lib/timeOfDay";

const HOUR = 3600, plain = (text: string) => text.replaceAll("\u00a0", " ");
const goal = (more: Partial<Goal> = {}): Goal => ({ id: "g", language: "ja", name: "", day: "2027-01-10", hours: 100, since: null, hours_before: 0, sets_daily: false, shows_daily: true, shows_graph: false, ...more });
/** From January 1 on, so many hours each day. */
const past = (hours: number[], minutes = 60): Past => ({ first: "2027-01-01", seconds: hours.map((h) => h * HOUR), goals: [{ day: "2027-01-01", minutes }] });

describe("where the hours are heading", () => {
  it("goes on at the pace of the last full days", () => {
    // Two full days with 3 hours each, and one hour so far on the third, which ends like the others.
    const view = outlook(goal(), past([2, 4, 1]), "2027-01-03");
    assert.deepEqual([view.start, view.days, view.begun, view.left], ["2027-01-01", 10, 3, 8]);
    assert.deepEqual([view.now / HOUR, view.pace / HOUR, view.by / HOUR], [7, 3, 6 + 8 * 3]);
    // 94 hours in 8 days.
    assert.equal(view.needed, Math.ceil((94 * 60) / 8));
    assert.equal(view.daily / HOUR, 10);
  });

  it("does not take away from a day that is already past its usual amount", () => {
    assert.equal(outlook(goal(), past([1, 1, 5]), "2027-01-03").by / HOUR, 7 + 7);
  });

  it("looks at 30 days, and at fewer in the first month", () => {
    const long: Past = { first: "2026-11-01", seconds: Array.from({ length: 61 }, (_, i) => (i < 30 ? 9 : 1) * HOUR), goals: [] };
    assert.equal(paceOf(long, addDays("2026-11-01", 60)) / HOUR, 1);
    assert.equal(paceOf(past([4, 2, 0]), "2027-01-03") / HOUR, 3);
    // On the first day there is only what it has so far.
    assert.equal(paceOf(past([2]), "2027-01-01") / HOUR, 2);
    assert.equal(paceOf(NO_PAST("2027-01-01"), "2027-01-01"), 0);
  });

  it("counts from another day, and adds what was before", () => {
    const view = outlook(goal({ since: "2027-01-03", hours_before: 50 }), past([9, 9, 2, 1]), "2027-01-04");
    assert.deepEqual([view.days, view.begun, view.now / HOUR], [8, 2, 53]);
    // One that has not begun yet has nothing but that, and waits for its first day.
    const later = outlook(goal({ since: "2027-01-06", hours_before: 50 }), past([2, 2, 2]), "2027-01-03");
    assert.deepEqual([later.begun, later.left, later.now / HOUR, later.by / HOUR, later.needed], [0, 5, 50, 60, 600]);
  });

  it("stands still once the date has passed", () => {
    const view = outlook(goal({ day: "2027-01-02" }), past([1, 2, 9]), "2027-01-03");
    assert.deepEqual([view.left, view.now / HOUR, view.by / HOUR, view.needed], [0, 3, 3, null]);
  });

  it("asks for nothing more once the total is reached, or without one", () => {
    assert.equal(outlook(goal({ hours: 5 }), past([3, 3, 0]), "2027-01-03").needed, 0);
    assert.equal(outlook(goal({ hours: null }), past([3]), "2027-01-01").needed, null);
  });

  it("says a distance that adds up with the time beside it", () => {
    // 502 hours and 40 minutes show as 502h, and 98 more make 600.
    assert.equal(apart(502 * HOUR + 2400, 600) / HOUR, 98);
    assert.equal(apart(9 * HOUR + 1800, 10), 1800);
    assert.equal(apart(612 * HOUR, 600) / HOUR, 12);
  });

  it("names one that has no name", () => {
    assert.deepEqual([goalName(goal({ name: "JLPT" }), "2027-01-01"), plain(goalName(goal(), "2027-01-01")), plain(goalName(goal({ hours: null }), "2027-01-01"))], ["JLPT", "100 hours", "By Jan 10"]);
    // A date about a year away would read like one of these days.
    assert.deepEqual([goalDay("2027-12-29", "2026-12-29"), goalDay("2027-07-04", "2026-12-29")].map(plain), ["Dec 29, 2027", "Jul 4"]);
  });
});

describe("the goal of each day", () => {
  it("holds until the next change, and the first one for everything before", () => {
    const changes = [{ day: "2027-01-03", minutes: 60 }, { day: "2027-01-05", minutes: 180 }];
    assert.deepEqual(["2027-01-01", "2027-01-04", "2027-01-05", "2027-02-01"].map((d) => goalOn(changes, d)), [60, 60, 180, 180]);
    assert.equal(goalOn([], "2027-01-01"), 0);
  });

  it("is what is left divided by the days left, worked out anew each morning", () => {
    const sets = goal({ hours: 20, sets_daily: true }), did = past([0, 5, 9]);
    assert.deepEqual(["2027-01-01", "2027-01-02", "2027-01-03"].map((d) => dailyOf(sets, did, 45, d)), [120, Math.ceil(1200 / 9), Math.ceil(900 / 8)]);
    // What is done during a day does not lower its own goal.
    assert.equal(neededOn(sets, past([0, 5, 0]), "2027-01-03"), neededOn(sets, did, "2027-01-03"));
  });

  it("is the chosen one before the total begins, after its date, and once it is reached", () => {
    const sets = goal({ hours: 20, since: "2027-01-02", sets_daily: true });
    assert.equal(dailyOf(sets, past([0, 0]), 45, "2027-01-01"), 45);
    assert.equal(dailyOf(sets, past([0, 21, 0]), 45, "2027-01-03"), 45);
    assert.equal(dailyOf(sets, past([0]), 45, "2027-01-11"), 45);
    assert.equal(dailyOf(goal(), past([0]), 45, "2027-01-01"), 45);
    assert.equal(dailyOf(undefined, past([0]), 45, "2027-01-01"), 45);
    // A day has no more than 24 hours.
    assert.equal(dailyOf(goal({ hours: 5000, sets_daily: true }), past([0]), 45, "2027-01-01"), 1440);
  });

  it("adds up any days, also some from outside", () => {
    assert.equal(secondsFrom(past([1, 2, 3]), "2026-12-01", "2027-01-02") / HOUR, 3);
    assert.equal(secondsFrom(past([1, 2, 3]), "2027-01-03", "2027-03-01") / HOUR, 3);
    assert.equal(daysBetween("2026-12-29", "2027-07-04"), 187);
  });
});

describe("the hours of a day", () => {
  const only = (hours: Record<number, number>) => Array.from({ length: 24 }, (_, i) => hours[i] ?? 0);
  it("finds the shortest part of the day with half of the time", () => {
    assert.deepEqual(mostlyIn(only({ 3: 10, 16: 30, 17: 40, 18: 35 })), { from: 17, hours: 2 });
    assert.deepEqual(mostlyIn(only({ 8: 100 })), { from: 8, hours: 1 });
    // The day goes on where it began.
    assert.deepEqual(mostlyIn(only({ 23: 30, 0: 30, 9: 20 })), { from: 23, hours: 2 });
    assert.equal(mostlyIn(only({})), null);
    assert.equal(mostlyIn(Array(24).fill(5)), null);
  });
  it("says it in few words", () => {
    assert.deepEqual([hourName(0), hourName(12), hourName(21), hoursName(20, 23), hoursName(23, 1), hoursName(11, 12)].map(plain), ["12 am", "12 pm", "9 pm", "8 to 11 pm", "11 pm to 1 am", "11 am to 12 pm"]);
  });
});

describe("the sections of Today", () => {
  const G = "goal:517385e9-f48e-4546-924c-57c99a5c0c3e";
  it("keeps what is one, and goals by their id", () => {
    assert.deepEqual(readToday(["year", G, "books", "year", "goal:'; --", 3]), ["year", G]);
    assert.ok(USUAL_TODAY.every((id) => (TODAY_SECTIONS as readonly string[]).includes(id)));
  });

  const tall = (id: string) => ({ today: 190, titles: 300, places: 230, subtitles: 140 })[id] ?? 150;
  const drawn = (order: string[]) => blocksOf(order, tall).map((b) => ("wide" in b ? b.wide : "row" in b ? b.row : { beside: b.beside }));
  it("looks on a wide screen as it always has, as long as nobody changes it", () => {
    assert.deepEqual(drawn([...USUAL_TODAY]), [{ beside: ["today", "time", "subtitles"] }, ["titles", "places"], "year"]);
  });
  it("puts what fits beside the graph, and never leaves one behind", () => {
    assert.deepEqual(drawn(["today", G, "time", "week", "milestones", "hours", "titles", "places"]), [{ beside: ["today", G, "time", "week"] }, ["milestones", "hours"], ["titles", "places"]]);
    assert.deepEqual(drawn(["today", "week", "hours", "milestones", "subtitles"]), [["today", "week", "hours"], ["milestones", "subtitles"]]);
    assert.deepEqual(drawn(["year", "today", "year"]), ["year", ["today"], "year"]);
    assert.deepEqual([drawn(["time"]), drawn([])], [["time"], []]);
  });
  it("never changes the order, which is the one a phone shows", () => {
    for (let i = 0; i < 40; i++) {
      const order = [...TODAY_SECTIONS, G].map((id, n) => ({ id, at: Math.sin((n + 1) * (i + 3.7)) })).sort((a, b) => a.at - b.at).map((s) => s.id).slice(0, 3 + (i % 9));
      assert.deepEqual(blocksOf(order, tall).flatMap((b) => ("wide" in b ? [b.wide] : "row" in b ? b.row : b.beside)), order);
    }
  });
});
