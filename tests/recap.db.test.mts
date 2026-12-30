import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, beforeEach, describe, it, mock } from "node:test";

import { available, finish } from "./helpers.mts";

const { pool, query, transaction } = await import("../lib/db");
const auth = await import("../lib/auth");
const { CATEGORIES } = await import("../lib/categories");
const { deleteEntry, insertEntry } = await import("../lib/entries");
const { readHistory } = await import("../lib/history");
const { milestoneName } = await import("../lib/milestones");
const { recap } = await import("../lib/recap");
const { dayTotal, setCounting } = await import("../lib/stats");
const { dashboard } = await import("../lib/today");
type NewEntry = import("../lib/entries").NewEntry;
type Milestone = import("../lib/milestones").Milestone;

const HOUR = 3600;
const said = (reached: Milestone[]) => reached.map((m) => `${m.day} ${milestoneName(m).replace(/\u00a0/g, " ")}`);

describe("months in review with a database", { skip: !available && "no Postgres on localhost:5433" }, () => {
  // Tokyo, with days that start at 4 in the morning.
  let user = { id: "", username: "Recap", is_admin: true, timezone: "Asia/Tokyo", day_start_hour: 4, today_range: 7 as const, recaps: true, mfa: false, password: true, vessel: "jar", bar: null, same_theme: true, theme: "eggplant" as const, appearance: "auto" as const, graph_colors: "pickles" as const, onboarded: true, languages: [{ language: "ja", goal_minutes: 60 }, { language: "ko", goal_minutes: 30 }] };
  const at = (local: string) => new Date(`${local}:00+09:00`);
  const entry = (local: string, hours: number, more: Partial<NewEntry> = {}): NewEntry => ({ category: "watching", title: "Film", source: "plex", language: "ja", subtitle_language: null, occurred_at: at(local), seconds: hours * HOUR, ...more });
  const add = (...entries: NewEntry[]) => transaction(async (db) => { const ids = []; for (const e of entries) ids.push((await insertEntry(db, user.id, e))!); return ids; });
  const word = (local: string, language = "ja") => query<{ id: string }>("INSERT INTO saved_words (user_id, language, word, sentence, created_at) VALUES ($1, $2, $3, '', $4) RETURNING id", [user.id, language, `w${Math.random()}`, at(local)]);
  const nowIs = (local: string) => mock.timers.setTime(at(local).getTime());

  before(async () => {
    user = { ...user, id: await auth.createAccount({ username: "Recap", password: "a long password", languages: user.languages, timezone: user.timezone }) };
    await setCounting(user.id, [{ place: "Spotify", way: "music", counts: false }]);
    mock.timers.enable({ apis: ["Date"] });
  });
  beforeEach(async () => {
    nowIs("2026-12-10T12:00");
    for (const table of ["entries", "saved_words", "connections"]) await query(`DELETE FROM ${table} WHERE user_id = $1`, [user.id]);
  });
  after(() => { mock.timers.reset(); return finish(() => pool().end()); });

  it("has no page for anything before the first entry, or for a month with nothing in it", async () => {
    assert.equal(await recap(user, null), null);
    await add(entry("2026-09-20T12:00", 1), entry("2026-11-20T12:00", 1));
    const newest = (await recap(user, null))!;
    assert.deepEqual([newest.period, newest.periods], ["2026-11", ["2026", "2026-09", "2026-11"]]);
    for (const none of ["2026-08", "2026-10", "2025", "2026-13", "nonsense"]) assert.equal((await recap(user, null, none))!.period, "2026-11", none);
    const first = (await recap(user, null, "2026-09"))!;
    // It begins with the first entry, and there is nothing to compare it with or to call new.
    assert.deepEqual([first.from, first.to, first.filled.length, first.before, first.fresh], ["2026-09-20", "2026-09-30", 11, null, []]);
  });

  it("puts a late night into the month and the milestone of the day before", async () => {
    // 3:30 on December 1 is still November 30, and 4:00 is not.
    await add(entry("2026-11-10T12:00", 9), entry("2026-12-01T03:30", 1), entry("2026-12-01T04:00", 2));
    const [november, december] = [(await recap(user, null, "2026-11"))!, (await recap(user, null, "2026-12"))!];
    assert.deepEqual([november.seconds, december.seconds], [10 * HOUR, 2 * HOUR]);
    assert.deepEqual([said(november.reached), said(december.reached)], [["2026-11-30 10 hours of Japanese"], ["2026-11-30 10 hours of Japanese"]]);
    // The same log by the clock of somebody whose days start at midnight.
    const early = { ...user, day_start_hour: 0 };
    assert.deepEqual([(await recap(early, null, "2026-11"))!.seconds, said((await recap(early, null, "2026-12"))!.reached)], [9 * HOUR, ["2026-12-01 10 hours of Japanese"]]);
    // And in Berlin, where 4:00 in Tokyo is the evening before.
    assert.equal((await recap({ ...user, timezone: "Europe/Berlin" }, null, "2026-11"))!.seconds, 12 * HOUR);
  });

  it("moves a milestone when an entry is edited, and takes it back when one is deleted", async () => {
    const [first] = await add(entry("2026-10-30T12:00", 6), entry("2026-11-02T12:00", 5), entry("2026-11-20T12:00", 2));
    const november = async () => said((await recap(user, null, "2026-11"))!.reached);
    assert.deepEqual(await november(), ["2026-11-02 10 hours of Japanese"]);
    await query("UPDATE entries SET seconds = $2 WHERE id = $1", [first, 4 * HOUR]);
    assert.deepEqual(await november(), ["2026-11-20 10 hours of Japanese"]);
    // Moved to the other language, it no longer counts towards this one.
    await query("UPDATE entries SET language = 'ko' WHERE id = $1", [first]);
    assert.deepEqual(await november(), []);
    await query("UPDATE entries SET language = 'ja', seconds = $2 WHERE id = $1", [first, 12 * HOUR]);
    assert.deepEqual([await november(), said((await recap(user, null, "2026-10"))!.reached)], [["2026-10-30 10 hours of Japanese"], ["2026-10-30 10 hours of Japanese"]]);
    await deleteEntry(user.id, first!);
    assert.deepEqual([await november(), (await recap(user, null))!.periods], [[], ["2026", "2026-11"]]);
  });

  it("keeps two languages apart, and together when none is chosen", async () => {
    await add(entry("2026-11-05T12:00", 10), entry("2026-11-06T12:00", 11, { language: "ko" }), entry("2026-11-07T12:00", 3, { language: "ko" }));
    await word("2026-11-05T12:00");
    await word("2026-11-06T12:00", "ko");
    const [both, japanese, korean] = await Promise.all([null, "ja", "ko"].map(async (l) => (await recap(user, l, "2026-11"))!));
    assert.deepEqual([both!.seconds, japanese!.seconds, korean!.seconds], [24 * HOUR, 10 * HOUR, 14 * HOUR]);
    assert.deepEqual(said(both!.reached), ["2026-11-05 10 hours of Japanese", "2026-11-06 10 hours of Korean"]);
    assert.deepEqual([said(japanese!.reached), said(korean!.reached)], [["2026-11-05 10 hours of Japanese"], ["2026-11-06 10 hours of Korean"]]);
    assert.deepEqual([both!.words, japanese!.words, korean!.words], [2, 1, 1]);
    assert.deepEqual([both!.streak, japanese!.streak, korean!.streak], [3, 1, 2]);
    // Against the goal of each: 60 minutes, 30, and both.
    assert.deepEqual([both!, japanese!, korean!].map((r) => r.filled[0]!.goalSeconds), [5400, 3600, 1800]);
  });

  it("leaves out what does not count, waits for review, or was skipped", async () => {
    await add(
      entry("2026-11-05T12:00", 1),
      entry("2026-11-05T14:00", 9, { category: "listening", source: "spotify", library: "Spotify (Music)", series: "Songs on Spotify" }),
      entry("2026-11-05T15:00", 9, { status: "review" }), entry("2026-11-05T16:00", 9, { status: "skipped" }), entry("2026-11-06T16:00", 9, { language: "fr" }),
    );
    const { seconds, active, reached, titles, places } = (await recap(user, null, "2026-11"))!;
    assert.deepEqual([seconds, active, reached, titles.map((t) => t.name), places.map((p) => p.name)], [HOUR, 1, [], ["Film"], ["Plex"]]);
  });

  it("says the same as Today and History for the same days", async () => {
    // Half a year of odd lengths at every hour, from sources that count and one that does not.
    const sources = [["plex", "Anime"], ["jellyfin", null], ["browser", "Netflix"], ["spotify", "Spotify (Music)"], ["spotify", "Spotify (Podcasts)"], ["manual", null]] as const;
    const start = at("2026-06-20T00:00").getTime();
    await add(...Array.from({ length: 700 }, (_, i): NewEntry => {
      const [source, library] = sources[(i * 7) % 6]!;
      return { category: CATEGORIES[(i * 3) % 5]!, title: `T${i}`, series: i % 4 ? `S${(i * 11) % 23}` : null, source, library, language: i % 5 ? "ja" : "ko", subtitle_language: null, occurred_at: new Date(start + i * 5.93 * HOUR * 1000), seconds: 61 + ((i * 7919) % 4000) };
    }));
    const months = ["2026-06", "2026-07", "2026-08", "2026-09", "2026-10", "2026-11", "2026-12"];
    for (const language of [null, "ja", "ko"]) {
      const today = await dashboard(user, language, 365);
      const pages = await Promise.all([...months, "2026"].map(async (m) => (await recap(user, language, m))!));
      for (const page of pages) {
        const days = today.days.filter((d) => d.day >= page.from && d.day <= page.to);
        for (const kind of CATEGORIES) assert.equal(page.kinds[kind], days.reduce((sum, d) => sum + d[kind], 0), `${page.period} ${kind}`);
        const history = await readHistory(user, { ...(language && { language }), from: page.from, to: page.to }, 1);
        assert.equal(page.seconds, history.totals.seconds, page.period);
        assert.equal(page.active, days.filter((d) => dayTotal(d) > 0).length);
        assert.equal(page.full, days.filter((d) => dayTotal(d) >= today.goalSeconds).length);
        assert.equal(page.filled.reduce((sum, d) => sum + dayTotal(d), 0), page.seconds);
        assert.equal(page.places.reduce((sum, p) => sum + p.seconds, 0), page.seconds);
        const [top] = page.titles;
        assert.equal(top!.seconds, (await readHistory(user, { ...(language && { language }), from: page.from, to: page.to, title: top!.name }, 1)).totals.seconds);
      }
      const year = pages.pop()!;
      assert.equal(pages.reduce((sum, p) => sum + p.seconds, 0), year.seconds);
      assert.equal(year.seconds, today.allTimeSeconds);
      assert.deepEqual(year.filled.map((m) => [m.key, dayTotal(m)]), pages.map((p) => [p.period, p.seconds]));
      // Badges stay: a month has its own and all of those before it.
      for (const page of pages) assert.deepEqual(said(page.reached), said(year.reached.filter((m) => m.day <= page.to)), page.period);
      assert.equal(year.streak, today.longestStreak);
    }
  });

  it("compares a month that is still running with the same days of the one before", async () => {
    await add(entry("2026-10-31T12:00", 1), entry("2026-11-05T12:00", 2), entry("2026-11-10T12:00", 1), entry("2026-11-11T12:00", 5), entry("2026-12-03T12:00", 4));
    const december = (await recap(user, null))!;
    assert.deepEqual([december.to, december.before], ["2026-12-10", { period: "2026-11", seconds: 3 * HOUR, until: "2026-11-10" }]);
    assert.equal(december.filled.length, 10);
    // November is whole, and October was not tracked from its start.
    assert.equal((await recap(user, null, "2026-11"))!.before, null);
    nowIs("2027-01-05T12:00");
    assert.deepEqual((await recap(user, null, "2026-12"))!.before, { period: "2026-11", seconds: 8 * HOUR, until: null });
  });

  it("is about now only for the month that is running and the one before it", async () => {
    await add(entry("2026-10-05T12:00", 2), entry("2026-11-05T12:00", 2), entry("2026-12-10T10:00", 2));
    const ahead = async (period: string) => (await recap(user, null, period))!.ahead.map((a) => [a.kind, a.count, a.left]);
    assert.deepEqual([await ahead("2026-12"), await ahead("2026-11"), await ahead("2026-10")], [[["hours", 10, 4], ["days", 7, 6], ["words", 50, 50]], [["hours", 10, 4], ["days", 7, 6], ["words", 50, 50]], []]);
  });

  it("finds the best day, the longest run, a binge, the favorite hour, and what was new", async () => {
    const show = (local: string, series: string, hours = 0.5, more: Partial<NewEntry> = {}) => entry(local, hours, { series, title: local, ...more });
    await add(
      show("2026-10-01T20:00", "Terrace House"), show("2026-11-01T20:00", "TERRACE HOUSE"),
      show("2026-11-02T20:00", "Mushi-Shi"), show("2026-11-02T20:30", "Mushi-Shi"), show("2026-11-02T21:00", "Mushi-Shi"),
      show("2026-11-03T08:00", "Yuru Camp"), show("2026-11-05T20:00", "Yuru Camp", 0.75), ...[6, 7, 8, 9].map((d) => show(`2026-11-0${d}T20:10`, "Terrace House", 0.2)),
      // A long film is not a binge, and what was written down later says nothing about the hour.
      entry("2026-11-20T10:00", 1.4, { source: "manual" }), show("2026-11-21T10:00", "Core 2k", 0.1, { category: "study", source: "anki" }),
    );
    const november = (await recap(user, null, "2026-11"))!;
    assert.deepEqual(november.best, { day: "2026-11-02", seconds: 1.5 * HOUR });
    assert.deepEqual([november.binge!.name, november.binge!.day, november.binge!.seconds], ["Mushi-Shi", "2026-11-02", 1.5 * HOUR]);
    assert.deepEqual([november.streak, november.hour, november.fresh], [5, 20, ["Mushi-Shi", "Yuru Camp"]]);
    // One evening says nothing about somebody's habits, nor half an hour about a binge.
    const october = (await recap(user, null, "2026-10"))!;
    assert.deepEqual([october.hour, october.binge], [null, null]);
  });

  it("counts words by the day they were saved, and cards by the day they arrived", async () => {
    await add(entry("2026-11-05T12:00", 1), entry("2026-12-05T12:00", 1));
    const [connection] = await query<{ id: string }>("INSERT INTO connections (user_id, type, name) VALUES ($1, 'anki', 'Anki') RETURNING id", [user.id]);
    const send = (id: string, local: string, error: string | null = null) => query("INSERT INTO word_deliveries (word_id, connection_id, sent_at, error) VALUES ($1, $2, $3, $4)", [id, connection!.id, at(local), error]);
    const words = [];
    for (let i = 0; i < 49; i++) words.push((await word("2026-11-20T12:00"))[0]!.id);
    words.push((await word("2026-12-01T03:59"))[0]!.id, (await word("2026-12-01T04:00"))[0]!.id);
    await send(words[0]!, "2026-11-21T12:00");
    await send(words[1]!, "2026-12-01T12:00");
    await send(words[2]!, "2026-11-21T12:00", "The deck is gone");
    const [november, december] = [(await recap(user, null, "2026-11"))!, (await recap(user, null, "2026-12"))!];
    assert.deepEqual([[november.words, november.cards], [december.words, december.cards]], [[50, 1], [1, 1]]);
    assert.deepEqual(said(november.reached), ["2026-11-30 50 words saved"]);
    await query("DELETE FROM saved_words WHERE id = $1", [words[0]]);
    assert.deepEqual([said((await recap(user, null, "2026-11"))!.reached), said((await recap(user, null, "2026-12"))!.reached)], [[], ["2026-12-01 50 words saved"]]);
  });

  it("tells a milestone on Today for as long as its day lasts", async () => {
    await add(entry("2026-10-05T12:00", 1), entry("2026-11-30T12:00", 5), entry("2026-12-01T23:00", 4));
    const news = async (local: string) => { nowIs(local); return (await dashboard(user, null, 7)).news; };
    const ten = { milestone: { kind: "hours", count: 10, language: "ja", day: "2026-12-01" } };
    assert.deepEqual(await news("2026-12-02T03:50"), ten);
    assert.deepEqual(await news("2026-12-02T04:10"), { ended: "2026-11" });
    assert.deepEqual(await news("2026-12-04T03:50"), { ended: "2026-11" });
    assert.equal(await news("2026-12-04T04:10"), null);
  });

  it("shows nobody else's log", async () => {
    await add(entry("2026-11-05T12:00", 1));
    assert.equal(await recap({ ...user, id: randomUUID() }, null, "2026-11"), null);
  });
});
