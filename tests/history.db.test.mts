import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";

import { available, finish } from "./helpers.mts";

const { pool, transaction } = await import("../lib/db");
const auth = await import("../lib/auth");
const { insertEntry } = await import("../lib/entries");
const { logAgain, readHistory } = await import("../lib/history");
const { partOf } = await import("../lib/places");
const { seriesUsed, setCounting } = await import("../lib/stats");
type Filter = import("../lib/historyFilter").HistoryFilter;
type NewEntry = import("../lib/entries").NewEntry;

describe("history with a database", { skip: !available && "no Postgres on localhost:5433" }, () => {
  // Tokyo, with days that start at 4 in the morning, so a late night belongs to the day before.
  let user = { id: "", username: "History", is_admin: true, timezone: "Asia/Tokyo", day_start_hour: 4, today_range: 7 as const, recaps: true, mfa: false, password: true, vessel: "jar", bar: null, same_theme: true, theme: "eggplant" as const, appearance: "auto" as const, graph_colors: "pickles" as const, onboarded: true, languages: [{ language: "ja", goal_minutes: 60 }, { language: "ko", goal_minutes: 30 }] };
  const entries: NewEntry[] = [
    { category: "watching", title: "S01E01", series: "Polar Bear Cafe", source: "plex", library: "Anime", language: "ja", subtitle_language: "en", occurred_at: new Date("2026-12-14T03:00:00Z"), seconds: 1200 },
    { category: "watching", title: "Kitchen", source: "youtube-tv", language: "ja", subtitle_language: null, occurred_at: new Date("2026-12-14T14:00:00Z"), seconds: 600 },
    // 3:30 in the morning of the 15th in Tokyo, which is still the 14th.
    { category: "watching", title: "Late", source: "youtube-tv", language: "ja", subtitle_language: "none", occurred_at: new Date("2026-12-14T18:30:00Z"), seconds: 300 },
    { category: "listening", title: "Songs", series: "Songs on Spotify", source: "spotify", library: "Spotify (Music)", language: "ja", occurred_at: new Date("2026-12-15T10:00:00Z"), seconds: 900 },
    { category: "study", title: "Core 2k", series: "Core 2k", source: "anki", language: "ja", occurred_at: new Date("2026-12-16T00:00:00Z"), seconds: 400 },
    { category: "watching", title: "Reply 1988", source: "manual", language: "ko", subtitle_language: "ko", occurred_at: new Date("2026-12-16T01:00:00Z"), seconds: 1800 },
    { status: "skipped", category: "watching", title: "Dub", source: "plex", language: "en", occurred_at: new Date("2026-12-14T05:00:00Z"), seconds: 999 },
  ];

  before(async () => {
    user = { ...user, id: await auth.createAccount({ username: "History", password: "a long password", languages: user.languages, timezone: user.timezone }) };
    await transaction(async (db) => { for (const e of entries) await insertEntry(db, user.id, e); });
    await setCounting(user.id, [{ place: "Spotify", way: "music", counts: false }]);
  });
  after(() => finish(() => pool().end()));

  const titles = async (filter: Filter) => (await readHistory(user, filter, 1)).rows.map((r) => r.title);

  it("adds up everything the filter lets through, and keeps what is not counted apart", async () => {
    const all = await readHistory(user, {}, 1);
    assert.deepEqual(all.rows.map((r) => r.title), ["Reply 1988", "Core 2k", "Songs", "Late", "Kitchen", "S01E01"]);
    assert.deepEqual(all.totals, { count: 6, seconds: 1200 + 600 + 300 + 400 + 1800, uncounted: 900 });
    assert.equal(all.hasMore, false);
  });

  it("narrows to days by the clock of the person", async () => {
    const day = await readHistory(user, { from: "2026-12-14", to: "2026-12-14" }, 1);
    assert.deepEqual(day.rows.map((r) => [r.title, r.day, r.day_seconds]), [["Late", "2026-12-14", 2100], ["Kitchen", "2026-12-14", 2100], ["S01E01", "2026-12-14", 2100]]);
    // Times of day in Tokyo. The late one is after midnight, though it belongs to the 14th.
    assert.deepEqual(day.rows.map((r) => r.at.replace(/\s/g, " ")), ["3:30 AM", "11:00 PM", "12:00 PM"]);
    assert.deepEqual((await readHistory(user, { from: "2026-12-15", to: "2026-12-15" }, 1)).totals, { count: 1, seconds: 0, uncounted: 900 });
    assert.deepEqual(await titles({ from: "2026-12-15" }), ["Reply 1988", "Core 2k", "Songs"]);
    assert.deepEqual(await titles({ to: "2026-12-14" }), ["Late", "Kitchen", "S01E01"]);
  });

  it("narrows by subtitles, where unknown is only what was watched without saying", async () => {
    assert.deepEqual(await titles({ subs: "unknown" }), ["Kitchen"]);
    assert.deepEqual(await titles({ subs: "none" }), ["Late"]);
    assert.deepEqual(await titles({ subs: "en" }), ["S01E01"]);
    assert.deepEqual(await titles({ subs: "ko", kind: "watching" }), ["Reply 1988"]);
  });

  it("narrows by place and the way it was used, kind, language, title, and search", async () => {
    assert.deepEqual(await titles({ place: "YouTube" }), ["Late", "Kitchen"]);
    assert.deepEqual(await titles({ place: "YouTube", way: "tv" }), ["Late", "Kitchen"]);
    assert.deepEqual(await titles({ place: "YouTube", way: "browser" }), []);
    assert.deepEqual(await titles({ place: "Spotify" }), ["Songs"]);
    assert.deepEqual(await titles({ place: "Nowhere" }), []);
    assert.deepEqual(await titles({ kind: "study" }), ["Core 2k"]);
    assert.deepEqual(await titles({ language: "ko" }), ["Reply 1988"]);
    assert.deepEqual(await titles({ title: "Polar Bear Cafe" }), ["S01E01"]);
    assert.deepEqual(await titles({ title: "Reply 1988" }), ["Reply 1988"]);
    assert.deepEqual(await titles({ title: "Polar Bear" }), []);
    assert.deepEqual(await titles({ q: "BEAR" }), ["S01E01"]);
    assert.deepEqual(await titles({ q: "bear", kind: "study" }), []);
  });

  it("narrows to what counts or what does not", async () => {
    assert.deepEqual(await titles({ counted: "no" }), ["Songs"]);
    assert.deepEqual(await titles({ counted: "yes" }), ["Reply 1988", "Core 2k", "Late", "Kitchen", "S01E01"]);
  });

  it("counts nothing in a language that is no longer learned, as the dashboard does", async () => {
    const japanese = { ...user, languages: user.languages.filter((l) => l.language === "ja") };
    const { rows, totals, options } = await readHistory(japanese, {}, 1);
    assert.deepEqual(rows.filter((r) => !r.counts).map((r) => r.title), ["Reply 1988", "Songs"]);
    assert.deepEqual([totals.seconds, totals.uncounted, options.leavesOut], [1200 + 600 + 300 + 400, 900 + 1800, true]);
    assert.deepEqual((await readHistory(japanese, { counted: "no" }, 1)).rows.map((r) => r.title), ["Reply 1988", "Songs"]);
  });

  it("offers only what there is to narrow by", async () => {
    const { options } = await readHistory(user, { kind: "study" }, 1);
    assert.deepEqual(options.subtitles.toSorted(), ["en", "ko", "none", "unknown"]);
    assert.deepEqual(options.languages, ["ja", "ko"]);
    assert.equal(options.leavesOut, true);
    assert.deepEqual(options.places.find((p) => p.name === "YouTube"), { name: "YouTube", ways: ["tv"] });
    assert.ok(options.places.some((p) => p.name === "Plex"));
  });

  it("rounds each entry so a day's entries add up to the day, and the days to the total", async () => {
    // 0.6, 1.6, 1.6, and 1.2 minutes, which round one by one to 6 minutes for a day of 5.
    // Songs on Spotify are left out of the time here, and add up on their own.
    const day = (minute: number, seconds: number, title: string, counted = true): NewEntry =>
      ({ category: "watching", title, source: counted ? "manual" : "spotify", library: counted ? null : "Spotify (Music)", language: "ja", occurred_at: new Date(Date.parse("2026-11-02T01:00:00Z") + minute * 60_000), seconds });
    await transaction(async (db) => {
      for (const e of [day(0, 36, "a"), day(10, 96, "b"), day(20, 96, "c"), day(30, 72, "d"), day(40, 50, "e", false), day(50, 50, "f", false)]) await insertEntry(db, user.id, e);
      await insertEntry(db, user.id, { ...day(0, 90, "next"), occurred_at: new Date("2026-11-03T01:00:00Z") });
    });
    const { rows, totals } = await readHistory(user, { from: "2026-11-02", to: "2026-11-03" }, 1);
    const counted = rows.filter((r) => r.counts);
    const days = Map.groupBy(counted, (r) => r.day);
    for (const [, list] of days) assert.equal(list.reduce((sum, r) => sum + r.minutes, 0), list[0]!.day_minutes);
    assert.deepEqual([...days.values()].map((list) => list[0]!.day_minutes), [2, 5]);
    assert.equal(counted.reduce((sum, r) => sum + r.minutes, 0), Math.round(totals.seconds / 60));
    assert.equal(rows.filter((r) => !r.counts).reduce((sum, r) => sum + r.minutes, 0), Math.round(totals.uncounted / 60));
    for (const r of rows) assert.ok(Math.abs(r.minutes - r.seconds / 60) < 1, r.title);
  });

  it("goes on adding up over the pages, with a day split between two of them", async () => {
    // One and a half minutes each: 40 on the later day, and 50 on the one before, so its first 20 are on the first page.
    const at = (day: number, i: number) => new Date(Date.parse(`2026-10-0${day}T01:00:00Z`) + i * 120_000);
    await transaction(async (db) => {
      for (const [day, count] of [[5, 40], [4, 50]] as const) for (let i = 0; i < count; i++) await insertEntry(db, user.id, { category: "reading", title: `${day}.${i}`, source: "manual", language: "ja", occurred_at: at(day, i), seconds: 90 });
    });
    const [first, second, third] = await Promise.all([1, 2, 3].map((page) => readHistory(user, { kind: "reading" }, page)));
    assert.deepEqual([first!, second!, third!].map((p) => [p.rows.length, p.hasMore]), [[60, true], [30, false], [0, false]]);
    assert.deepEqual([first!.totals, second!.totals], [{ count: 90, seconds: 8100, uncounted: 0 }, { count: 90, seconds: 8100, uncounted: 0 }]);
    const rows = [...first!.rows, ...second!.rows];
    assert.deepEqual([first!.rows[0], first!.rows.at(-1), second!.rows[0], second!.rows.at(-1)].map((r) => r!.title), ["5.39", "4.30", "4.29", "4.0"]);
    for (const [, list] of Map.groupBy(rows, (r) => r.day)) {
      assert.equal(new Set(list.map((r) => `${r.day_minutes} ${r.day_seconds}`)).size, 1, "both pages say the same about the day");
      assert.equal(list.reduce((sum, r) => sum + r.minutes, 0), list[0]!.day_minutes);
    }
    assert.equal(rows.reduce((sum, r) => sum + r.minutes, 0), 135);
  });

  it("offers each series once, newest first, with where it was watched last", async () => {
    await transaction(async (db) => {
      // The same show typed by hand later, in other letters and somewhere else.
      await insertEntry(db, user.id, { category: "watching", title: "S01E02", series: " polar bear cafe ", source: "manual", site: "Netflix", language: "ja", occurred_at: new Date("2026-12-17T00:00:00Z"), seconds: 600 });
      await insertEntry(db, user.id, { status: "skipped", category: "watching", title: "Dubbed", series: "Skipped show", source: "plex", language: "en", occurred_at: new Date("2026-12-18T00:00:00Z"), seconds: 600 });
    });
    const offered = await seriesUsed(user.id);
    assert.deepEqual(offered.slice(0, 3), [
      { name: "polar bear cafe", kind: "watching", place: "Netflix" },
      { name: "Core 2k", kind: "study", place: "Anki" },
      { name: "Songs on Spotify", kind: "listening", place: "Spotify" },
    ]);
    assert.ok(!offered.some((s) => /bear cafe/i.test(s.name) && s.name !== "polar bear cafe"));
    assert.ok(!offered.some((s) => s.name === "Skipped show"));
  });

  it("logs something from the past again, by hand at the same place, and only for whoever it belongs to", async () => {
    const one = (await readHistory(user, { q: "Kitchen" }, 1)).rows[0]!;
    assert.equal(await logAgain(user.id, one.id), true);
    const [again, before] = (await readHistory(user, { q: "Kitchen" }, 1)).rows;
    assert.deepEqual([again!.seconds, again!.language, partOf(again!), again!.estimated], [600, "ja", { place: "YouTube", way: "hand" }, true]);
    assert.ok(Date.now() - again!.occurred_at.getTime() < 60_000);
    assert.equal(before!.id, one.id);
    const other = (await pool().query<{ id: string }>("INSERT INTO users (username) VALUES ('Other') RETURNING id")).rows[0]!.id;
    assert.deepEqual([await logAgain(other, one.id), await logAgain(user.id, "nothing")], [false, false]);
    await pool().query("DELETE FROM entries WHERE id = $1", [again!.id]);
  });
});
