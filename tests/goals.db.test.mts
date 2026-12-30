import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it, mock } from "node:test";
import { available, finish } from "./helpers.mts";

const { one, pool, query, transaction } = await import("../lib/db");
const auth = await import("../lib/auth");
const { InvalidInput, insertEntry } = await import("../lib/entries");
const { deleteGoal, goalsFor, goalsOf, saveGoal, todayShare } = await import("../lib/goals");
const { recap } = await import("../lib/recap");
const { dashboard } = await import("../lib/today");
const { setLayout } = await import("../lib/layouts");
type User = import("../lib/auth").User;

const HOUR = 3600, MINUTE = 60;

describe("goals", { skip: !available && "no Postgres on localhost:5433" }, () => {
  let id = "", other = "";
  const nowIs = (day: string, time = "12:00") => mock.timers.setTime(Date.parse(`${day}T${time}:00Z`));
  const me = async () => (await auth.userForApiToken(token))!;
  let token = "";
  const did = (day: string, hours: number, language = "ja", more: object = {}) => transaction((db) => insertEntry(db, id, { category: "watching", title: "Film", source: "plex", language, subtitle_language: null, occurred_at: new Date(`${day}T10:00:00Z`), seconds: hours * HOUR, ...more } as never));
  const minutesOn = async (...days: string[]) => { const { on } = await goalsFor(await me(), null); return days.map((d) => on(d) / MINUTE); };
  const changes = (all: { language: string; goal_minutes: number | null }[]) => auth.changeLanguages(id, all);

  before(async () => {
    const languages = [{ language: "ja", goal_minutes: 60 }, { language: "ko", goal_minutes: 0 }];
    id = await auth.createAccount({ username: "Goals", password: "a long password", languages, timezone: "UTC" });
    [{ id: other }] = (await query<{ id: string }>("INSERT INTO users (username) VALUES ('Other') RETURNING id")) as [{ id: string }];
    await query("UPDATE users SET day_start_hour = 0 WHERE id = $1", [id]);
    token = await auth.createApiToken(id, "Test");
    mock.timers.enable({ apis: ["Date"] });
  });
  beforeEach(async () => {
    nowIs("2027-03-10");
    for (const table of ["entries", "goals", "daily_goals", "user_languages"]) await query(`DELETE FROM ${table} WHERE user_id = $1`, [id]);
    await query("INSERT INTO user_languages (user_id, language, goal_minutes, position) VALUES ($1, 'ja', 60, 0), ($1, 'ko', 0, 1)", [id]);
    await query("UPDATE users SET today_sections = NULL WHERE id = $1", [id]);
  });
  after(() => { mock.timers.reset(); return finish(() => pool().end()); });

  it("leaves the days before a new daily goal as they were", async () => {
    await did("2027-03-01", 1);
    assert.deepEqual(await minutesOn("2027-03-01", "2027-03-10"), [60, 60]);
    await changes([{ language: "ja", goal_minutes: 180 }]);
    assert.deepEqual(await minutesOn("2027-03-01", "2027-03-09", "2027-03-10", "2027-04-01"), [60, 60, 180, 180]);
    // Changed again on the same day, only the last one counts.
    await changes([{ language: "ja", goal_minutes: 120 }]);
    nowIs("2027-03-20");
    await changes([{ language: "ja", goal_minutes: 30 }]);
    assert.deepEqual(await minutesOn("2027-03-09", "2027-03-10", "2027-03-19", "2027-03-20"), [60, 120, 120, 30]);
    const data = await dashboard(await me(), null, 30);
    assert.deepEqual([data.goalSeconds, data.goals.at(-1), data.goals.at(-2), data.goals.at(0)], [30 * MINUTE, 30 * MINUTE, 120 * MINUTE, 60 * MINUTE]);
  });

  it("does not raise the goal of the days before a language was added", async () => {
    await did("2027-03-01", 1);
    await changes([{ language: "es", goal_minutes: 30 }]);
    assert.deepEqual(await minutesOn("2027-03-09", "2027-03-10"), [60, 90]);
  });

  it("counts a full day in the month by the goal it had", async () => {
    await did("2027-03-02", 1);
    await did("2027-03-10", 1);
    await changes([{ language: "ja", goal_minutes: 120 }]);
    const march = (await recap(await me(), null, "2027-03"))!;
    assert.deepEqual([march.full, march.filled.map((f) => f.goalSeconds / MINUTE).slice(-2)], [1, [60, 120]]);
  });

  it("sets each day from a total by a date, and notes what it was", async () => {
    await did("2027-03-01", 10);
    const goal = await saveGoal(await me(), null, { language: "ja", day: "2027-03-19", hours: 30, sets_daily: true });
    // 20 hours in 10 days.
    assert.deepEqual(await minutesOn("2027-03-09", "2027-03-10"), [60, 120]);
    // Hours of the day itself leave its goal alone, and less is left for the next one.
    await did("2027-03-10", 11);
    assert.deepEqual(await minutesOn("2027-03-10"), [120]);
    nowIs("2027-03-11");
    assert.deepEqual(await minutesOn("2027-03-09", "2027-03-10", "2027-03-11"), [60, 120, 60]);
    // Nobody looked for three days, in which nothing happened.
    nowIs("2027-03-14");
    assert.deepEqual(await minutesOn("2027-03-11", "2027-03-12", "2027-03-13", "2027-03-14"), [60, 68, 78, 90]);
    // Something logged later for a day that is over does not change what that day had.
    await did("2027-03-11", 3);
    assert.deepEqual(await minutesOn("2027-03-12", "2027-03-14"), [68, 60]);
    // After its date the chosen one is back.
    nowIs("2027-03-25");
    assert.deepEqual(await minutesOn("2027-03-14", "2027-03-20", "2027-03-25"), [60, 60, 60]);
    assert.equal((await goalsOf(await me()))[0]!.id, goal);
  });

  it("goes back to the chosen goal when the total no longer sets it", async () => {
    await did("2027-03-01", 10);
    const goal = (await saveGoal(await me(), null, { language: "ja", day: "2027-03-19", hours: 30, sets_daily: true }))!;
    assert.deepEqual(await minutesOn("2027-03-10"), [120]);
    await saveGoal(await me(), goal, { sets_daily: false });
    assert.deepEqual(await minutesOn("2027-03-09", "2027-03-10"), [60, 60]);
    await saveGoal(await me(), goal, { sets_daily: true });
    assert.deepEqual(await minutesOn("2027-03-10"), [120]);
    nowIs("2027-03-12");
    await minutesOn("2027-03-12");
    assert.equal(await deleteGoal(await me(), goal), true);
    // The days it had set keep that.
    assert.deepEqual(await minutesOn("2027-03-10", "2027-03-12"), [120, 60]);
  });

  it("lets one total at a time set the days of a language", async () => {
    const first = (await saveGoal(await me(), null, { language: "ja", day: "2027-04-01", hours: 30, sets_daily: true }))!;
    const korean = (await saveGoal(await me(), null, { language: "ko", day: "2027-04-01", hours: 30, sets_daily: true }))!;
    const second = (await saveGoal(await me(), null, { language: "ja", day: "2027-05-01", hours: 90, sets_daily: true }))!;
    const sets = async () => (await goalsOf(await me())).filter((g) => g.sets_daily).map((g) => g.id).sort();
    assert.deepEqual(await sets(), [korean, second].sort());
    await saveGoal(await me(), first, { sets_daily: true });
    assert.deepEqual(await sets(), [first, korean].sort());
    // Without a total there is nothing to work out.
    await saveGoal(await me(), first, { hours: null });
    assert.deepEqual(await sets(), [korean]);
  });

  it("fills the bar by the goal of today", async () => {
    await did("2027-03-01", 10);
    await did("2027-03-10", 1);
    assert.equal(await todayShare(await me()), 1);
    await saveGoal(await me(), null, { language: "ja", day: "2027-03-19", hours: 30, sets_daily: true });
    assert.equal(await todayShare(await me()), 0.5);
  });

  it("keeps out what makes no sense", async () => {
    const user = await me(), fine = { language: "ja", day: "2027-07-04" };
    for (const wrong of [{ language: "fr" }, { day: "2027-02-30" }, { day: "2027-03-09" }, { day: "9999-01-01" }, { hours: 0 }, { hours: 1.5 }, { hours: "600" }, { hours_before: -1 }, { since: "2027-08-01" }, { since: "soon" }]) {
      await assert.rejects(saveGoal(user, null, { ...fine, ...wrong }), InvalidInput, JSON.stringify(wrong));
    }
    assert.equal(await saveGoal(user, "517385e9-f48e-4546-924c-57c99a5c0c3e", fine), null);
    const [{ id: theirs }] = (await query<{ id: string }>("INSERT INTO goals (user_id, language, day) VALUES ($1, 'ja', '2027-07-04') RETURNING id", [other])) as [{ id: string }];
    assert.equal(await saveGoal(user, theirs, { name: "Mine now" }), null);
    assert.equal(await deleteGoal(user, theirs), false);
    assert.equal((await one<{ name: string }>("SELECT name FROM goals WHERE id = $1", [theirs]))!.name, "");
    // One that is over can still get another name.
    const old = (await saveGoal(user, null, { ...fine, day: "2027-03-11" }))!;
    nowIs("2027-03-20");
    assert.equal(await saveGoal(await me(), old, { name: "Over" }), old);
  });

  it("puts a new one under what fills up, and takes a deleted one off", async () => {
    const goal = (await saveGoal(await me(), null, { language: "ja", day: "2027-07-04", name: "JLPT" }))!;
    const order = async () => (await dashboard(await me(), null, 7)).order;
    assert.deepEqual(await order(), ["today", `goal:${goal}`, "time", "subtitles", "titles", "places", "year"]);
    await setLayout(id, "today", ["year", `goal:${goal}`, "nonsense"]);
    assert.deepEqual(await order(), ["year", `goal:${goal}`]);
    await deleteGoal(await me(), goal);
    assert.deepEqual(await order(), ["year"]);
    await setLayout(id, "today", null);
    assert.deepEqual(await order(), ["today", "time", "subtitles", "titles", "places", "year"]);
    await assert.rejects(setLayout(id, "today", "year"), /not how/);
  });

  it("has the goals of the languages it shows, and names them all", async () => {
    await did("2027-03-01", 3);
    await saveGoal(await me(), null, { language: "ja", day: "2027-07-04", hours: 600 });
    await saveGoal(await me(), null, { language: "ko", day: "2027-08-04", name: "Seoul" });
    const all = await dashboard(await me(), null, 7), korean = await dashboard(await me(), "ko", 7);
    assert.deepEqual([all.byDate.length, korean.byDate.map((g) => g.name)], [2, ["Seoul"]]);
    assert.deepEqual(korean.sections.filter((s) => s.id.startsWith("goal:")).map((s) => s.name.replace("\u00a0", " ")), ["600 hours", "Seoul"]);
    // Looking at one language leaves the goals of the other alone.
    assert.deepEqual(await query("SELECT 1 FROM daily_goals WHERE user_id = $1 AND language = 'ja' AND minutes <> 60", [id]), []);
  });

  it("looks up only what is on the page", async () => {
    await did("2027-03-09", 2, "ja", { title: "A film" });
    await setLayout(id, "today", ["today", "milestones"]);
    const data = await dashboard(await me(), null, 7);
    assert.deepEqual([data.titles, data.places, data.subtitles, data.hours], [[], [], [], null]);
    // 2 hours in one day so far, so the 8 that are left take 4 more, and a week in a row 6, today not among them yet.
    const [hours, days] = ["hours", "days"].map((kind) => data.coming.find((c) => c.kind === kind)!);
    assert.deepEqual([hours!.on, days!.on], ["2027-03-14", "2027-03-15"]);
    await setLayout(id, "today", ["titles"]);
    assert.deepEqual((await dashboard(await me(), null, 7)).titles.map((t) => t.name), ["A film"]);
  });

  it("tells when in the day it was, from the hour a day starts", async () => {
    await setLayout(id, "today", ["hours"]);
    for (let day = 1; day <= 9; day++) await did(`2027-03-0${day}`, 1.5);
    assert.equal((await dashboard(await me(), null, 7)).hours, null);
    await did("2027-03-10", 1.5);
    // By hand nobody says when it was.
    await did("2027-03-10", 5, "ja", { source: "manual", occurred_at: new Date("2027-03-10T02:00:00Z") });
    const { from, seconds } = (await dashboard(await me(), null, 7)).hours!;
    assert.deepEqual([from, seconds[10], seconds[11], seconds[2]], [0, 10 * HOUR, 5 * HOUR, 0]);
    await query("UPDATE users SET day_start_hour = 4 WHERE id = $1", [id]);
    const later = (await dashboard(await me(), null, 7)).hours!;
    assert.deepEqual([later.from, later.seconds[6], later.seconds[7]], [4, 10 * HOUR, 5 * HOUR]);
    await query("UPDATE users SET day_start_hour = 0 WHERE id = $1", [id]);
  });
});
