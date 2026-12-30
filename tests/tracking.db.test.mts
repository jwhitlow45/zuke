import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import crypto from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { promisify } from "node:util";

import type http from "node:http";
import { available, body, finish, plainDecks, serve } from "./helpers.mts";
import { ask } from "./ask.mts";

const { pool, query, transaction } = await import("../lib/db");
const auth = await import("../lib/auth");
const { encrypt, hashPassword, hashToken } = await import("../lib/crypto");
const { alreadyHeard, observe } = await import("../lib/live");
const { deleteEntry, insertEntry, judge, languageContext, mediaAlreadyLogged } = await import("../lib/entries");
const { updateConnection } = await import("../lib/connections");
const { changeRule, changeSubtitleRule, resolve, reviewCount, reviewGroups } = await import("../lib/review");
const { choices, DAY, setCounting } = await import("../lib/stats");
const { dashboard } = await import("../lib/today");
const { readHistory } = await import("../lib/history");
const { localDay } = await import("../lib/time");
const { totpAt, currentStep } = await import("../lib/totp");
const { anki } = await import("../lib/sources/anki");
const { audiobookshelf } = await import("../lib/sources/audiobookshelf");
const { jellyfin } = await import("../lib/sources/jellyfin");
const { plex } = await import("../lib/sources/plex");
const { TvListener } = await import("../lib/sources/youtubeTv");
type Observed = import("../lib/entries").Observed;

describe("with a database", { skip: !available && "no Postgres on localhost:5433" }, () => {
  let userId = "";
  let connection = { id: "", user_id: "", type: "plex" };
  const show = (over: Partial<Observed> = {}): Observed => ({
    category: "watching", title: "S01E01 Pilot", series: "Polar Bear Cafe", library: "Anime", url: null, originalLanguage: "ja", subtitleLanguage: "en", mediaRef: { plex: "1" },
    tracks: [{ language: "eng", title: null, selected: true }], ...over,
  });

  before(async () => {
    userId = await auth.createAccount({ username: "Test", password: "a long password", languages: [{ language: "ja", goal_minutes: 60 }], timezone: "UTC" });
    const [c] = await query<{ id: string }>("INSERT INTO connections (user_id, type, name) VALUES ($1, 'plex', 'Plex') RETURNING id", [userId]);
    connection = { id: c!.id, user_id: userId, type: "plex" };
  });
  after(() => finish(() => pool().end()));

  /** Plays a script of [seconds from start, state] looks, then lets it finish. */
  const play = async (key: string, item: Observed, looks: [number, "play" | "pause" | "gone"][]) => {
    const start = Date.parse("2026-05-01T12:00:00Z");
    for (const [at, state] of looks) await observe(connection, state === "gone" ? [] : [{ key, playing: state === "play", item }], new Date(start + at * 1000));
    await observe(connection, [], new Date(start + looks.at(-1)![0] * 1000 + 120_000));
    return query<{ status: string; seconds: number; language: string; tagged_language: string; subtitle_language: string }>("SELECT * FROM entries WHERE external_id LIKE $1", [`plex:${connection.id}:${key}:%`]);
  };
  const every15 = (from: number, to: number, state: "play" | "pause") => Array.from({ length: (to - from) / 15 }, (_, i) => [from + i * 15, state] as [number, "play" | "pause"]);

  it("counts playing time and not pauses", async () => {
    const [e] = await play("pause", show({ tracks: [{ language: "jpn", title: null, selected: true }] }), [...every15(0, 300, "play"), ...every15(300, 900, "pause"), ...every15(900, 1200, "play")]);
    // 300 before the pause and 285 after it, since the last look has nothing following it.
    assert.deepEqual([e!.status, e!.seconds, e!.subtitle_language], ["logged", 585, "en"]);
  });
  it("does not credit time the worker was down for", async () => {
    const [e] = await play("gap", show({ tracks: [{ language: "jpn", title: null, selected: true }] }), [...every15(0, 120, "play"), [3600, "play"], [3615, "play"]]);
    assert.equal(e!.seconds, 105 + 45 + 15);
  });
  it("counts a device the server lists twice while it plays, in either order", async () => {
    const item = show({ tracks: [{ language: "jpn", title: null, selected: true }] });
    for (const [key, states] of [["twice1", [true, false]], ["twice2", [false, true]]] as const) {
      const start = Date.parse("2026-05-01T12:00:00Z");
      for (let at = 0; at <= 300; at += 15) await observe(connection, states.map((playing) => ({ key, playing, item })), new Date(start + at * 1000));
      await observe(connection, [], new Date(start + 420_000));
      const [e] = await query<{ seconds: number }>("SELECT seconds FROM entries WHERE external_id LIKE $1", [`plex:${connection.id}:${key}:%`]);
      assert.equal(e?.seconds, 300, key);
    }
  });
  it("counts what is watched after a night on pause for the new day", async () => {
    const item = show({ tracks: [{ language: "jpn", title: null, selected: true }] });
    const start = Date.parse("2026-05-02T22:00:00Z");
    const look = (hours: number, seconds: number, playing: boolean) => observe(connection, [{ key: "overnight", playing, item }], new Date(start + hours * 3600_000 + seconds * 1000));
    for (let at = 0; at < 600; at += 15) await look(0, at, true);
    for (let hour = 0; hour < 20; hour++) await look(hour, 600, false);
    for (let at = 0; at <= 3000; at += 15) await look(20, at, true);
    await observe(connection, [], new Date(start + 22 * 3600_000));
    const rows = await query<{ day: string; seconds: number }>("SELECT (occurred_at AT TIME ZONE 'UTC')::date::text AS day, seconds FROM entries WHERE external_id LIKE $1 ORDER BY occurred_at", [`plex:${connection.id}:overnight:%`]);
    assert.deepEqual(rows, [{ day: "2026-05-02", seconds: 600 }, { day: "2026-05-03", seconds: 3000 }]);
  });
  it("judges by what the server says once it has time to answer, not by a bare first look", async () => {
    const full = show({ series: "Late Answer", library: "Films" }), bare = { ...full, originalLanguage: null, library: null };
    const start = Date.parse("2026-05-04T12:00:00Z");
    // The last look is bare again, as after a restart.
    for (let i = 0; i <= 40; i++) await observe(connection, [{ key: "bare", playing: true, item: i === 0 || i === 40 ? bare : full }], new Date(start + i * 15_000));
    await observe(connection, [], new Date(start + 3600_000));
    const [e] = await query<{ status: string; library: string }>("SELECT status, library FROM entries WHERE external_id LIKE $1", [`plex:${connection.id}:bare:%`]);
    assert.deepEqual(e, { status: "review", library: "Films" });
  });
  it("ignores something opened for a moment", async () => assert.equal((await play("brief", show(), every15(0, 45, "play"))).length, 0));
  it("sends a mistagged show to review, then remembers the answer for the next episode", async () => {
    const [first] = await play("bear1", show(), every15(0, 600, "play"));
    assert.deepEqual([first!.status, first!.language, first!.tagged_language], ["review", "ja", "en"]);
    const updated = await resolve(userId, { status: "review", source: "plex", name: "Polar Bear Cafe", library: "Anime", connection_id: connection.id, action: "count", language: "ja", remember: "library" });
    assert.equal(updated, 1);
    const [next] = await play("bear2", show({ series: "Mushi-Shi" }), every15(0, 600, "play"));
    assert.deepEqual([next!.status, next!.language], ["logged", "ja"]);
    const [dub] = await play("dub", show({ series: "Frieren", tracks: [{ language: "jpn", title: null, selected: false }, { language: "eng", title: null, selected: true }] }), every15(0, 600, "play"));
    assert.equal(dub!.status, "skipped");
  });
  it("moves a whole library that was skipped over a wrong tag, and leaves its dubs", async () => {
    const english = { language: "eng", title: null, selected: true };
    const at = (name: string, tracks: Observed["tracks"]) => play(name, show({ series: name, title: "One", library: "Shelf", originalLanguage: null, tracks }), every15(0, 600, "play"));
    for (const [name, tracks] of [["Wrong 1", [english]], ["Wrong 2", [english]], ["Real dub", [{ ...english, language: "jpn", selected: false }, english]], ["Named dub", [{ ...english, title: "English Dub" }]]] as const) assert.equal((await at(name, [...tracks]))[0]!.status, "skipped", name);
    assert.equal(await resolve(userId, { status: "skipped", source: "plex", name: "Wrong 1", library: "Shelf", connection_id: connection.id, action: "count", language: "ja", remember: "library" }), 2);
    const rows = await query<{ series: string; status: string }>("SELECT series, status FROM entries WHERE user_id = $1 AND library = 'Shelf' ORDER BY series", [userId]);
    assert.deepEqual(rows.map((r) => [r.series, r.status]), [["Named dub", "skipped"], ["Real dub", "skipped"], ["Wrong 1", "logged"], ["Wrong 2", "logged"]]);
    await query("DELETE FROM entries WHERE user_id = $1 AND library = 'Shelf'", [userId]);
    await query("DELETE FROM language_rules WHERE user_id = $1 AND value = 'Shelf'", [userId]);
  });
  it("sends a song guessed from its label to review, then counts the artist from the answer", async () => {
    const guessed = show({ category: "listening", title: "Songs", series: "Kenshi Yonezu", library: "Spotify (Music)", originalLanguage: "ja", subtitleLanguage: null, mediaRef: {}, tracks: [{ language: null, title: null, selected: true }], reviewReason: "Guessed from the label, which is in Japan." });
    const [e] = await play("label/ja/Kenshi Yonezu", guessed, every15(0, 240, "play"));
    assert.deepEqual([e!.status, e!.language, (e as unknown as { language_reason: string }).language_reason], ["review", "ja", "Guessed from the label, which is in Japan."]);
    await resolve(userId, { status: "review", source: "plex", name: "Kenshi Yonezu", library: "Spotify (Music)", connection_id: connection.id, action: "count", language: "ja", remember: "series" });
    const rules = await query<import("../lib/decide").Rule>("SELECT action, language, scope, value FROM language_rules WHERE user_id = $1", [userId]);
    const { songLanguage } = await import("../lib/sources/spotify");
    assert.deepEqual(songLanguage({ name: "Lemon", artists: [{ id: null, name: "Kenshi Yonezu" }], album: { name: "Lemon" }, external_ids: { isrc: "JPU901800001" } }, rules, ["ja"]), { language: "ja" });
  });
  it("logs a song from the recently played list only where nothing else heard it", async () => {
    const [row] = await query<{ id: string }>("INSERT INTO connections (user_id, type, name) VALUES ($1, 'spotify', 'Spotify') RETURNING id", [userId]);
    const spotify = { id: row!.id, user_id: userId, type: "spotify" };
    const at = (minute: number) => new Date(Date.parse("2026-12-21T22:00:00Z") + minute * 60_000);
    const song = (key: string, minute: number, seconds: number) => ({ key, entry: { category: "listening" as const, title: key, source: "spotify", occurred_at: at(minute), seconds } });
    const live = (key: string, minute: number, seconds: number) => ({ category: "listening" as const, title: key, source: "spotify", occurred_at: at(minute), seconds, connection_id: spotify.id, external_id: `spotify:${spotify.id}:${key}:${at(minute).getTime()}` });
    const id = await transaction(async (db) => {
      // From before songs were logged one at a time: a stretch of them.
      await insertEntry(db, userId, live("songs/ja", 0, 140));
      await insertEntry(db, userId, live("track/x", 10, 200));
      return insertEntry(db, userId, live("track/y", 30, 200));
    });
    // Made once the viewing was over, as live entries are.
    await query("UPDATE entries SET created_at = occurred_at + (seconds + 60) * interval '1 second' WHERE connection_id = $1", [spotify.id]);
    assert.ok(await deleteEntry(userId, id!));
    const heard = (play: ReturnType<typeof song>) => transaction((db) => alreadyHeard(db, spotify, play));
    assert.equal(await heard(song("track/a", -1.5, 200)), true, "inside the stretch");
    assert.equal(await heard(song("track/x", 25, 200)), true, "the same song, ending long after a pause");
    assert.equal(await heard(song("track/y", 30, 200)), true, "deleted from History");
    assert.equal(await heard(song("track/z", 2.1, 200)), false, "only touching the stretch");
    assert.equal(await heard(song("track/x", 50, 200)), false, "the same song played again later");
  });

  it("changes a remembered answer, moving the time it counted from one language to the other", async () => {
    const id = await auth.createAccount({ username: "switching", password: "a long password", languages: [{ language: "ja", goal_minutes: 60 }, { language: "ko", goal_minutes: 30 }], invite: await auth.createInvite(userId, null) });
    const add = (series: string, language: string) => transaction((db) => insertEntry(db, id, { category: "watching", title: "E1", series, source: "plex", occurred_at: new Date(), seconds: 600, language }));
    await add("Reply 1988", "ja"); await add("reply 1988", "ja"); await add("Reply 1988", "ko"); await add("Mushi-Shi", "ja");
    const [rule] = await query<{ id: string }>("INSERT INTO language_rules (user_id, scope, value, action, language) VALUES ($1, 'series', 'Reply 1988', 'assume', 'ja') RETURNING id::text", [id]);
    const languages = async () => (await query<{ series: string; language: string }>("SELECT series, language FROM entries WHERE user_id = $1 ORDER BY series, language", [id])).map((e) => `${e.series} ${e.language}`);

    assert.equal(await changeRule(id, rule!.id, "ko", ["ja", "ko"]), true);
    assert.deepEqual(await languages(), ["Mushi-Shi ja", "Reply 1988 ko", "Reply 1988 ko", "reply 1988 ko"]);
    // Skipping only changes what plays next, so nothing logged turns into something that is later deleted.
    await changeRule(id, rule!.id, "skip", ["ja", "ko"]);
    assert.deepEqual((await query("SELECT action, language FROM language_rules WHERE id::text = $1", [rule!.id]))[0], { action: "skip", language: null });
    assert.deepEqual(await languages(), ["Mushi-Shi ja", "Reply 1988 ko", "Reply 1988 ko", "reply 1988 ko"]);

    await assert.rejects(changeRule(id, rule!.id, "es", ["ja", "ko"]), /one of your languages/);
    assert.equal(await changeRule(userId, rule!.id, "ja", ["ja"]), false, "somebody else's answer is not found");
  });
  it("leaves skipped and unreviewed time out of the dashboard", async () => {
    await transaction((db) => insertEntry(db, userId, { category: "watching", title: "Now", source: "manual", occurred_at: new Date(), seconds: 600, language: "ja" }));
    await transaction((db) => insertEntry(db, userId, { status: "skipped", category: "watching", title: "Dub", source: "manual", occurred_at: new Date(), seconds: 9999, language: "en" }));
    const user = { id: userId, username: "Test", is_admin: true, timezone: "UTC", day_start_hour: 0, today_range: 7 as const, recaps: true, mfa: false, password: true, vessel: "jar", bar: null, same_theme: true, theme: "eggplant" as const, appearance: "auto" as const, graph_colors: "pickles" as const, onboarded: true, languages: [{ language: "ja", goal_minutes: 60 }] };
    const data = await dashboard(user, null, 7);
    assert.deepEqual([data.today.watching, data.rangeSeconds, data.goalSeconds, data.streak], [600, 600, 3600, 1]);
  });

  it("counts only the languages somebody is learning, and keeps the rest in the history", async () => {
    const id = await auth.createAccount({ username: "changing", password: "a long password", languages: [{ language: "ja", goal_minutes: 60 }], invite: await auth.createInvite(userId, null) });
    const session = await auth.startVerifiedSession(id, "");
    await auth.changeLanguages(id, [{ language: "ko", goal_minutes: 30 }]);
    for (const language of ["ja", "ko", "es"]) await transaction((db) => insertEntry(db, id, { category: "listening", title: language, source: "manual", occurred_at: new Date(), seconds: 600, language }));
    const totals = async () => { const d = await dashboard((await auth.userForSession(session))!, null, 7); return [d.today.listening, d.allTimeSeconds, d.goalSeconds]; };
    assert.deepEqual(await totals(), [1200, 1200, 5400]);
    // Many at once, as a slider sends them.
    await Promise.all([15, 20, 25, 30].map((goal_minutes) => auth.changeLanguages(id, [{ language: "ja", goal_minutes }])));
    await auth.changeLanguages(id, [{ language: "ja", goal_minutes: 45 }, { language: "ko", goal_minutes: null }]);
    assert.deepEqual(await totals(), [600, 600, 2700]);
    await assert.rejects(auth.changeLanguages(id, [{ language: "ja", goal_minutes: null }]), /at least one/);
  });
  it("leaves out videos with English subtitles when asked to, but never English ones", async () => {
    const id = await auth.createAccount({ username: "subtitles", password: "a long password", languages: [{ language: "ja", goal_minutes: 60 }, { language: "en", goal_minutes: 60 }], invite: await auth.createInvite(userId, null) });
    const session = await auth.startVerifiedSession(id, "");
    const add = (seconds: number, subtitle_language: string | null, more: object = {}) => transaction((db) => insertEntry(db, id, { category: "watching", title: String(subtitle_language), source: "plex", occurred_at: new Date(), seconds, language: "ja", subtitle_language, ...more }));
    await add(100, "en"); await add(200, "ja"); await add(400, "none"); await add(800, null); await add(1600, "en", { language: "en" });
    await add(3200, "en", { category: "reading", title: "A book" });
    const look = async () => dashboard((await auth.userForSession(session))!, null, 7);
    const numbers = (d: Awaited<ReturnType<typeof look>>) => [d.today.watching, d.today.reading, d.rangeSeconds, d.allTimeSeconds];
    assert.deepEqual(numbers(await look()), [3100, 3200, 6300, 6300]);
    await query("UPDATE users SET count_english_subtitles = false WHERE id = $1", [id]);
    const without = await look();
    assert.deepEqual(numbers(without), [3000, 3200, 6200, 6200], "what has no subtitles known still counts");
    assert.deepEqual(without.subtitles.map((s) => [s.name, s.seconds]), [["en", 1600], ["unknown", 800], ["none", 400], ["ja", 200]]);
    const { rows, totals } = await readHistory((await auth.userForSession(session))!, {}, 1);
    assert.deepEqual([rows.length, totals.seconds, totals.uncounted, rows.filter((r) => !r.counts).map((r) => r.seconds)], [6, 6200, 100, [100]], "it stays in the history");
    await setCounting(id, [{ place: "Plex", way: "app", counts: false }]);
    assert.deepEqual(numbers(await look()), [0, 0, 0, 0], "together with a place left out");
  });
  it("leaves out what somebody does not want counted, and shows it only when asked", async () => {
    const id = await auth.createAccount({ username: "music", password: "a long password", languages: [{ language: "ja", goal_minutes: 60 }], invite: await auth.createInvite(userId, null) });
    const session = await auth.startVerifiedSession(id, "");
    const add = (library: string, series: string, seconds: number, daysAgo = 0) => transaction((db) => insertEntry(db, id, { category: "listening", title: "x", series, library, source: "spotify", occurred_at: new Date(Date.now() - daysAgo * 86_400_000), seconds, language: "ja" }));
    await add("Spotify (Music)", "Songs on Spotify", 900);
    await add("Spotify (Music)", "Songs on Spotify", 900, 1);
    await add("Spotify (Podcasts)", "Nihongo con Teppei", 600);
    await query("INSERT INTO connections (user_id, type, name) VALUES ($1, 'plex', 'Plex')", [id]);
    const look = async () => dashboard((await auth.userForSession(session))!, null, 7);
    const numbers = (d: Awaited<ReturnType<typeof look>>) => [d.today.listening, d.rangeSeconds, d.allTimeSeconds, d.streak, d.year.at(-2)!.seconds];
    const all = await look();
    assert.deepEqual(numbers(all), [1500, 2400, 2400, 2, 900]);
    assert.equal(all.since, all.days.at(-2)!.day, "the days before the first one say nothing about somebody");
    const [yesterday, today] = [all.days.at(-2)!.day, all.days.at(-1)!.day];
    assert.deepEqual(Object.keys(all.slices).sort(), [yesterday, today], "only bars with something in them");
    assert.deepEqual(all.slices[yesterday]!.titles, [{ name: "Songs on Spotify", seconds: 900, uncounted: 0, count: 1 }], "a bar has only its own days");
    assert.deepEqual(all.slices[today]!.places[0]!.ways.map((w) => [w.way, w.seconds]), [["music", 900], ["podcasts", 600]]);
    assert.deepEqual(all.titles[0], { name: "Songs on Spotify", seconds: 1800, uncounted: 0, count: 2 }, "the whole range adds its days up");

    await setCounting(id, [{ place: "Spotify", way: "music", counts: false }]);
    const hidden = await look();
    assert.deepEqual(numbers(hidden), [600, 600, 600, 1, 0]);
    assert.deepEqual([hidden.titles.map((t) => t.name), hidden.places[0]!.ways.map((w) => w.way), hidden.days.at(-1)!.uncounted], [["Nihongo con Teppei"], ["podcasts"], undefined]);
    assert.deepEqual(await choices(id), [{ place: "Spotify", way: "music", counts: false }, { place: "Spotify", way: "podcasts", counts: true }, { place: "Plex", way: "app", counts: true }], "what is connected can be chosen before it is used");

    await query("UPDATE users SET show_uncounted = true WHERE id = $1", [id]);
    const shown = await look();
    assert.deepEqual(numbers(shown), numbers(hidden), "seeing it changes no number");
    await add("Spotify (Podcasts)", "Nihongo con Teppei", 60, 30);
    assert.equal((await look()).since, null, "started before the range");
    await query("DELETE FROM entries WHERE user_id = $1 AND seconds = 60", [id]);
    assert.deepEqual([shown.days.at(-1)!.uncounted, shown.places[0]!.uncounted, shown.titles[0]], [{ listening: 900 }, 1800, { name: "Songs on Spotify", seconds: 0, uncounted: 1800, count: 2 }]);
    await setCounting(id, [{ place: "Spotify", way: "music", counts: true }]);
    assert.deepEqual(numbers(await look()), [1500, 2400, 2400, 2, 900]);
    await assert.rejects(setCounting(id, [{ place: "Spotify", way: "nonsense", counts: false }]), /list/);
  });
  it("starts a day by the clock on the wall, also when the clocks change", async () => {
    for (const [at, day] of [["2026-03-08T08:30:00Z", "2026-03-08"], ["2026-03-08T07:59:00Z", "2026-03-07"], ["2026-11-01T08:30:00Z", "2026-10-31"], ["2026-11-01T09:00:00Z", "2026-11-01"]] as const) {
      const [row] = await query<{ day: string }>(`SELECT ${DAY}::text AS day FROM (SELECT $1::timestamptz AS occurred_at) e`, [at, "America/New_York", 4]);
      assert.deepEqual([row!.day, localDay(new Date(at), "America/New_York", 4)], [day, day], at);
    }
  });
  it("undoes an answer, and refuses to answer twice", async () => {
    const add = () => transaction((db) => insertEntry(db, userId, { status: "review", category: "watching", title: "S1", series: "Dark Show", source: "netflix", occurred_at: new Date("2026-04-01"), seconds: 600 }));
    const rules = () => query("SELECT action FROM language_rules WHERE user_id = $1 AND value = 'Dark Show'", [userId]);
    const answer = (status: string, action: string, remember: string | null) => resolve(userId, { status, source: "netflix", name: "Dark Show", action, language: "ja", remember });
    await add();
    await answer("review", "skip", "series");
    assert.deepEqual(await rules(), [{ action: "skip" }]);
    await assert.rejects(answer("review", "count", "series"), /already answered/);
    assert.deepEqual(await rules(), [{ action: "skip" }]);
    await answer("skipped", "count", null);
    assert.deepEqual(await rules(), []);
  });

  it("asks which subtitles were on when nobody knows, while the time counts", async () => {
    const id = await auth.createAccount({ username: "asking", password: "a long password", languages: [{ language: "ja", goal_minutes: 60 }], invite: await auth.createInvite(userId, null) });
    const session = await auth.startVerifiedSession(id, "");
    const japanese = [{ language: "jpn", title: null, selected: true }];
    const watch = async (series: string, more: Partial<Observed> = {}, external_id: string | null = null) => {
      const item = show({ series, title: "S1", library: "Anime", tracks: japanese, subtitleLanguage: null, ...more });
      return transaction(async (db) => insertEntry(db, id, { ...judge(item, await languageContext(id, null)), category: item.category, title: item.title, source: "player", occurred_at: new Date(), seconds: 600, external_id }, "grow"));
    };
    const subtitles = async () => (await query<{ series: string; subtitle_language: string | null; status: string }>("SELECT series, subtitle_language, status FROM entries WHERE user_id = $1 ORDER BY created_at, id", [id])).map((e) => `${e.series} ${e.subtitle_language} ${e.status}`);
    const answer = (name: string, more: object) => resolve(id, { status: "logged", source: "player", name, library: "Anime", ...more });

    await watch("Known", { subtitleLanguage: "none" });
    await watch("Radio", { category: "listening" });
    assert.equal(await reviewCount(id), 0, "only videos have subtitles, and these are known");
    await watch("One"); await watch("One"); await watch("Two"); await watch("Three");
    assert.equal(await reviewCount(id), 4);
    assert.deepEqual((await reviewGroups(id, "review")).map((g) => [g.name, g.status, g.count, g.title]).sort(), [["One", "logged", 2, "S1"], ["Three", "logged", 1, "S1"], ["Two", "logged", 1, "S1"]]);
    assert.equal((await dashboard((await auth.userForSession(session))!, null, 7)).today.watching, 3000, "all of them count");

    // Switched off, nobody is asked. The questions come back with the switch.
    await query("UPDATE users SET ask_subtitles = false WHERE id = $1", [id]);
    assert.deepEqual([await reviewCount(id), (await reviewGroups(id, "review")).length], [0, 0]);
    await query("UPDATE users SET ask_subtitles = true WHERE id = $1", [id]);

    await assert.rejects(answer("One", { subtitles: "" }), /Choose which/);
    assert.equal(await answer("One", { subtitles: "en" }), 2);
    await assert.rejects(answer("One", { subtitles: "en" }), /already answered/);
    assert.equal(await answer("Two", { action: "dismiss", remember: "series" }), 1);
    assert.deepEqual([await reviewCount(id), (await subtitles()).slice(2)], [1, ["One en logged", "One en logged", "Two null logged", "Three null logged"]], "a dismissed one stays unknown and counts");
    await watch("One"); await watch("Two");
    assert.equal(await reviewCount(id), 3, "nothing was to be remembered");

    // A library settles what waits in it, and everything from it after that.
    assert.equal(await answer("One", { subtitles: "none", remember: "library" }), 3);
    await watch("Four"); await watch("Five", { subtitleLanguage: "en" }); await watch("Six", { library: "Films" });
    assert.deepEqual([await reviewCount(id), (await subtitles()).slice(-3)], [1, ["Four none logged", "Five en logged", "Six null logged"]]);
    const [rule] = await query<{ id: string }>("SELECT id FROM subtitle_rules WHERE user_id = $1", [id]);
    assert.equal(await changeSubtitleRule(userId, rule!.id, "ja"), false, "somebody else's");
    assert.equal(await changeSubtitleRule(id, rule!.id, "ja"), true);
    await watch("Seven");
    assert.equal((await subtitles()).at(-1), "Seven ja logged");

    // A player that starts before its subtitles have loaded says so a little later.
    await watch("Eight", { library: "Films" }, "player:late"); await watch("Eight", { library: "Films", subtitleLanguage: "ja" }, "player:late"); await watch("Eight", { library: "Films", subtitleLanguage: "en" }, "player:late");
    assert.deepEqual([await reviewCount(id), (await subtitles()).at(-1)], [1, "Eight ja logged"]);
  });
  it("asks for the subtitles once the language is known, and dismisses without remembering", async () => {
    const id = await auth.createAccount({ username: "dismissing", password: "a long password", languages: [{ language: "ja", goal_minutes: 60 }], invite: await auth.createInvite(userId, null) });
    const add = (series: string) => transaction((db) => insertEntry(db, id, { status: "review", category: "watching", title: "S1", series, source: "netflix", occurred_at: new Date(), seconds: 600, asks_subtitles: true }));
    const waiting = async () => (await reviewGroups(id, "review")).map((g) => `${g.name} ${g.status}`).sort();
    await add("Dark"); await add("Alice");
    assert.deepEqual(await waiting(), ["Alice review", "Dark review"]);
    await resolve(id, { status: "review", source: "netflix", name: "Alice", action: "count", language: "ja", remember: "series" });
    assert.deepEqual(await waiting(), ["Alice logged", "Dark review"]);
    assert.equal(await resolve(id, { status: "review", source: "netflix", name: "Dark", action: "dismiss", remember: "series" }), 1);
    assert.deepEqual([await waiting(), (await reviewGroups(id, "skipped")).map((g) => [g.name, g.reason])], [["Alice logged"], [["Dark", "Dismissed in Review."]]]);
    assert.deepEqual(await query("SELECT value FROM language_rules WHERE user_id = $1", [id]), [{ value: "Alice" }]);
  });
  it("asks for the subtitles of whatever was logged without them, until somebody says or dismisses it", async () => {
    const id = await auth.createAccount({ username: "unsure", password: "a long password", languages: [{ language: "ja", goal_minutes: 60 }], invite: await auth.createInvite(userId, null) });
    const session = await auth.startVerifiedSession(id, ""), key = { key: await auth.createApiToken(id, "Shortcut") };
    const video = (title: string, more: object = {}) => ({ title, seconds: 600, category: "watching", language: "ja", ...more });
    const waiting = async () => (await reviewGroups(id, "review")).map((g) => g.name).sort();
    const answer = (name: string, source: string, more: object) => resolve(id, { status: "logged", source, name, ...more });
    const log = async (entry: object) => (await ask("POST", "entries", session, entry)).json.id as string;

    const unsure = await log(video("Not sure", { subtitle_language: null }));
    await log(video("None", { subtitle_language: "none" })); await log({ ...video("Radio"), category: "listening" });
    await ask("POST", "ingest", key, video("Shortcut")); await ask("POST", "ingest", key, video("Null", { subtitle_language: null }));
    await ask("POST", "import/csv", session, "title,minutes,subtitles\nEmpty,10,\nEnglish,10,en\n");
    assert.deepEqual(await waiting(), ["Empty", "Not sure", "Null", "Shortcut"]);

    // Another title is no answer. Dismissed ones are not asked about again, unless the subtitles were known in between.
    const edit = (title: string, subtitle_language: string | null) => ask("PATCH", `entries/${unsure}`, session, video(title, { subtitle_language }));
    await edit("Still not sure", null);
    assert.ok((await waiting()).includes("Still not sure"));
    await answer("Still not sure", "manual", { action: "dismiss" });
    await edit("Dismissed", null);
    assert.ok(!(await waiting()).includes("Dismissed"));
    await ask("POST", `entries/${unsure}/again`, session, {});
    assert.ok(!(await waiting()).includes("Dismissed"), "nor when it is logged again");
    await edit("Known", "ja"); await edit("Unknown again", null);
    assert.ok((await waiting()).includes("Unknown again"));

    // What was to be remembered holds for these as well.
    await answer("Shortcut", "api", { subtitles: "none", remember: "series" });
    await log(video("Shortcut")); await ask("POST", "ingest", key, video("Two", { series: "Shortcut" })); await ask("POST", "import/csv", session, "title,minutes\nShortcut,12\n");
    assert.deepEqual(await query("SELECT DISTINCT subtitle_language AS on FROM entries WHERE user_id = $1 AND COALESCE(series, title) = 'Shortcut'", [id]), [{ on: "none" }]);
    assert.deepEqual(await waiting(), ["Empty", "Null", "Unknown again"]);
  });

  it("runs the whole two-factor flow, with each code usable once", async () => {
    const client = { ip: null, userAgent: "test" };
    const { token } = await auth.signIn("TEST", "a long password", client);
    const user = (await auth.userForSession(token))!;
    const { secret } = await auth.beginMfa(user);
    const now = currentStep();
    const recovery = await auth.finishMfa(user, totpAt(secret, now - 1), token);
    assert.equal(recovery.length, 10);

    const login = await auth.signIn("test", "a long password", client);
    assert.equal(login.needsCode, true);
    assert.equal(await auth.userForSession(login.token), null, "a password alone must not sign in");
    await assert.rejects(auth.submitCode(login.token, totpAt(secret, now - 1), ""), /did not work/);
    const verified = await auth.submitCode(login.token, totpAt(secret, now), "");
    assert.equal((await auth.userForSession(verified))!.mfa, true);

    const second = await auth.signIn("test", "a long password", client);
    await auth.submitCode(second.token, recovery[0]!, "");
    const third = await auth.signIn("test", "a long password", client);
    await assert.rejects(auth.submitCode(third.token, recovery[0]!, ""), /did not work/);
  });
  it("lets nobody in with what stopped being right while it was checked", async (t) => {
    const id = await auth.createAccount({ username: "racing", password: "a long password", invite: await auth.createInvite(userId, null) });
    const signIn = (password: string) => auth.signIn("racing", password, { ip: null, userAgent: "" });
    const session = await auth.startVerifiedSession(id, ""), next = await hashPassword("another password");
    const { secret } = await auth.beginMfa((await auth.userForSession(session))!);
    // Happens once the password is found to be right, and before anything else does.
    let meanwhile: () => Promise<unknown> = async () => {};
    const scrypt = crypto.scrypt as (...args: unknown[]) => void;
    const checked = t.mock.method(crypto, "scrypt", (...args: unknown[]) => {
      const done = args.pop() as (...found: unknown[]) => void;
      scrypt(...args, (...found: unknown[]) => void meanwhile().then(() => done(...found)));
    });
    syncBuiltinESMExports();
    t.after(() => { checked.mock.restore(); syncBuiltinESMExports(); });
    const sessions = async () => (await query("SELECT 1 FROM sessions WHERE user_id = $1", [id])).length;

    meanwhile = () => transaction((db) => auth.setPassword(db, id, next, session));
    await assert.rejects(signIn("a long password"), /took too long/);
    assert.equal(await sessions(), 1);

    let recovery: string[] = [];
    meanwhile = async () => { recovery = await auth.finishMfa((await auth.userForSession(session))!, totpAt(secret, currentStep()), session); };
    await assert.rejects(signIn("another password"), /took too long/);
    assert.equal(await sessions(), 1);

    meanwhile = async () => {};
    const { token } = await signIn("another password");
    const both = await Promise.allSettled([0, 1].map((n) => auth.submitCode(token, recovery[n]!, "")));
    assert.deepEqual(both.map((r) => r.status).sort(), ["fulfilled", "rejected"], "one password is good for one session");
  });
  it("forgets links for a new password once there is one", async () => {
    const id = await auth.createAccount({ username: "relinked", password: "a long password", invite: await auth.createInvite(userId, null) });
    const link = await auth.createInvite(userId, id), session = await auth.startVerifiedSession(id, "");
    await auth.changePassword(id, "a long password", "another password", session);
    await assert.rejects(auth.resetPassword(link, "a stranger's password"), /expired or was already used/);
    assert.ok(await auth.userForSession(session));
  });
  it("does not let a stranger use up somebody's guesses at their own address", async () => {
    await auth.createAccount({ username: "alice", password: "a long password", invite: await auth.createInvite(userId, null) });
    for (let i = 0; i < 8; i++) await assert.rejects(auth.signIn("alice@203.0.113.7", "wrong password", { ip: "198.51.100.9", userAgent: "" }), /Wrong username/);
    assert.ok((await auth.signIn("alice", "a long password", { ip: "203.0.113.7", userAgent: "" })).token);
  });
  it("takes recovery codes from before they were kept with the secret", async () => {
    const id = await auth.createAccount({ username: "longstanding", password: "a long password", invite: await auth.createInvite(userId, null) });
    const session = await auth.startVerifiedSession(id, ""), { secret } = await auth.beginMfa((await auth.userForSession(session))!);
    const [code] = await auth.finishMfa((await auth.userForSession(session))!, totpAt(secret, currentStep()), session);
    const plain = hashToken(code!.replaceAll("-", ""));
    assert.equal((await query("SELECT 1 FROM recovery_codes WHERE code_hash = $1", [plain])).length, 0);
    await query("INSERT INTO recovery_codes (user_id, code_hash) VALUES ($1, $2)", [id, hashToken("abcdefghjkmn")]);
    const { token } = await auth.signIn("longstanding", "a long password", { ip: null, userAgent: "" });
    assert.ok(await auth.userForSession(await auth.submitCode(token, "abcd-efgh-jkmn", "")));
  });
  it("survives losing the database in the middle of something", async () => {
    await assert.rejects(transaction(async (db) => {
      const { rows } = await db.query<{ pid: number }>("SELECT pg_backend_pid() AS pid");
      await query("SELECT pg_terminate_backend($1)", [rows[0]!.pid]);
      await new Promise((done) => setTimeout(done, 100));
      await db.query("SELECT 1");
    }));
    assert.deepEqual(await query("SELECT 1 AS one"), [{ one: 1 }]);
  });
  it("stops guessing", async () => {
    const guess = () => auth.signIn("nobody", "wrong password", { ip: null, userAgent: "" });
    for (let i = 0; i < 8; i++) await assert.rejects(guess(), /Wrong username/);
    await assert.rejects(guess(), /Too many/);
  });
  it("counts guesses for the account they are for, however its name is written", async () => {
    await auth.createAccount({ username: "Smiling", password: "a long password", invite: await auth.createInvite(userId, null) });
    const signIn = (name: string, password: string) => auth.signIn(name, password, { ip: null, userAgent: "" });
    const names = ["smiling", "SMILING", "sm\u0130l\u0130ng", "sm\u0130ling"];
    for (let i = 0; i < 8; i++) await assert.rejects(signIn(names[i % names.length]!, "wrong password"), /Wrong username/);
    for (const name of names) await assert.rejects(signIn(name, "a long password"), /Too many/, name);
  });
  it("stops guessing when every guess arrives at once", async () => {
    const outcomes = async (guesses: Promise<unknown>[]) => {
      const messages = (await Promise.allSettled(guesses)).map((r) => (r.status === "rejected" ? String(r.reason.message) : "in"));
      return [messages.filter((m) => /Wrong username|did not work/.test(m)).length, messages.filter((m) => /Too many/.test(m)).length];
    };
    assert.deepEqual(await outcomes(Array.from({ length: 20 }, () => auth.signIn("nobody-at-once", "wrong password", { ip: null, userAgent: "" }))), [8, 12]);

    const id = await auth.createAccount({ username: "burst", password: "a long password", invite: await auth.createInvite(userId, null) });
    const session = await auth.startVerifiedSession(id, "");
    const { secret } = await auth.beginMfa((await auth.userForSession(session))!);
    await auth.finishMfa((await auth.userForSession(session))!, totpAt(secret, currentStep() - 1), session);
    const { token } = await auth.signIn("burst", "a long password", { ip: null, userAgent: "" });
    assert.deepEqual(await outcomes(Array.from({ length: 60 }, () => auth.submitCode(token, "not a code", ""))), [6, 54]);
    assert.deepEqual(await query("SELECT count(*)::int AS n FROM login_failures WHERE subject = $1", [`code:${id}`]), [{ n: 6 }], "a refused guess does not make the wait longer");
  });
  it("does not count a right password toward the limit", async () => {
    await auth.createAccount({ username: "steady", password: "a long password", invite: await auth.createInvite(userId, null) });
    for (let i = 0; i < 10; i++) assert.ok((await auth.signIn("steady", "a long password", { ip: null, userAgent: "" })).token);
  });
  it("makes a new account answer the setup questions first", async () => {
    const id = await auth.createAccount({ username: "newcomer", password: "a long password", invite: await auth.createInvite(userId, null) });
    const user = (await auth.userForSession(await auth.startVerifiedSession(id, "")))!;
    assert.deepEqual([user.onboarded, user.languages, user.vessel], [false, [], "jar"]);
  });
  it("allows only one first account, and invitations only once", async () => {
    const account = (username: string, invite?: string) => auth.createAccount({ username, password: "a long password", languages: [{ language: "ko" }], invite });
    await assert.rejects(account("intruder"), /invitation/);
    const invite = await auth.createInvite(userId, null);
    await account("friend", invite);
    await assert.rejects(account("other", invite), /invitation/);
  });

  it("hashes a password only for somebody whose link is good", async (t) => {
    const hashed = t.mock.method(crypto, "scrypt");
    syncBuiltinESMExports();
    t.after(() => { hashed.mock.restore(); syncBuiltinESMExports(); });
    const [invite, reset] = [await auth.createInvite(userId, null), await auth.createInvite(userId, userId)];
    for (const token of [undefined, "made up", reset]) await assert.rejects(auth.createAccount({ username: "stranger", password: "a long password", invite: token }), /invitation has expired/);
    for (const token of ["", "made up", invite]) await assert.rejects(auth.resetPassword(token, "a long password"), /link has expired/);
    assert.equal(hashed.mock.callCount(), 0);
    await auth.createAccount({ username: "invited", password: "a long password", invite });
    assert.equal(hashed.mock.callCount(), 1);
    await query("DELETE FROM invites");
  });
  it("lets somebody who guessed too often in with the password set on the server", async () => {
    await auth.createAccount({ username: "locked-out", password: "a long password", invite: await auth.createInvite(userId, null) });
    const signIn = (password: string) => auth.signIn("locked-out", password, { ip: null, userAgent: "" });
    for (let i = 0; i < 8; i++) await assert.rejects(signIn("wrong password"), /Wrong username/);
    await assert.rejects(signIn("a long password"), /Too many/);
    const { stdout } = await promisify(execFile)(process.execPath, ["--import", "tsx", "worker/cli.ts", "reset-password", "locked-out"]);
    assert.ok((await signIn(stdout.trim().split(": ")[1]!)).token);
  });
  it("does not repeat a stored key when a source that needs no sign in is asked to sign in", async () => {
    const { beginSignIn } = await import("../lib/connections");
    const id = (await query<{ id: string }>("INSERT INTO connections (user_id, type, name, secret) VALUES ($1, 'wanikani', 'WaniKani', $2) RETURNING id", [userId, encrypt("a-key-nobody-may-see")]))[0]!.id;
    await assert.rejects(beginSignIn({ id: userId, is_admin: false }, { id, type: "wanikani" }, "http://localhost"), /does not need a sign in/);
    await query("DELETE FROM connections WHERE id = $1", [id]);
  });
  it("ends every reset link of an account once one is used, and nobody else's", async () => {
    const id = await auth.createAccount({ username: "forgetful", password: "a long password", invite: await auth.createInvite(userId, null) });
    const [astray, second, invite, other] = await Promise.all([auth.createInvite(userId, id), auth.createInvite(userId, id), auth.createInvite(userId, null), auth.createInvite(userId, userId)]);
    await auth.resetPassword(second, "another long password");
    await assert.rejects(auth.resetPassword(astray, "a stranger's password"), /expired or was already used/);
    assert.deepEqual([await auth.inviteKind(invite), await auth.inviteKind(other)], ["signup", "reset"]);
  });

  it("imports Anki reviews by deck and day, including subdecks, without double counting", async () => {
    const day = Date.parse("2026-06-10T10:00:00Z");
    const url = await serve(async (req, res) => {
      const { action, params, key } = JSON.parse(await body(req));
      const reviews: Record<string, unknown[]> = {
        Japanese: [[day, 1, 0, 3, 1, 1, 2500, 6000, 0]], "Japanese::Core": [[day + 1000, 2, 0, 3, 1, 1, 2500, 4000, 0], [day + 86_400_000, 3, 0, 3, 1, 1, 2500, 5000, 0]], Geography: [[day, 9, 0, 3, 1, 1, 2500, 99_000, 0]],
      };
      const result = key !== "k" ? null : action === "deckNamesAndIds" ? Object.fromEntries(Object.keys(reviews).map((name, i) => [name, i + 2])) : action === "multi" ? plainDecks(params.actions) : reviews[params.deck]!.filter((r) => (r as number[])[0]! > params.startID);
      res.end(JSON.stringify(key === "k" ? { result, error: null } : { result: null, error: "valid api key must be provided" }));
    });
    const c = { id: connection.id, user_id: userId, type: "anki", name: "Anki", config: { url, decks: { Japanese: "ja" } }, secret: "k", state: {}, allow_private: true };
    const context = { targets: ["ja"], rules: [], timezone: "UTC", dayStartHour: 0 };
    for (let i = 0; i < 2; i++) {
      const { entries } = await anki.poll(c, context);
      await transaction(async (db) => { for (const e of entries!) await insertEntry(db, userId, e.entry, e.onDuplicate); });
    }
    const rows = await query<{ seconds: number; units: number }>("SELECT seconds, units FROM entries WHERE source = 'anki' ORDER BY occurred_at", []);
    assert.deepEqual(rows, [{ seconds: 10, units: 2 }, { seconds: 5, units: 1 }]);
    await assert.rejects(anki.poll({ ...c, secret: "bad" }, context), /api key/);
  });

  it("copies Audiobookshelf sessions, updating one that is still growing", async () => {
    const at = Date.parse("2026-06-11T10:00:00Z");
    let listened = 600;
    const url = await serve((req, res) => {
      const session = (id: string, title: string, language: string | null, seconds: number) => ({ id, mediaType: "book", displayTitle: title, mediaMetadata: { title, language }, timeListening: seconds, startedAt: at, updatedAt: at });
      res.end(JSON.stringify({ sessions: [session("a", "コンビニ人間", "Japanese", listened), session("b", "Dune", "en", 900), session("c", "銀河鉄道の夜", null, 900), session("d", "短い", "ja", 5)] }));
    });
    const c = { id: connection.id, user_id: userId, type: "audiobookshelf", name: "ABS", config: { url }, secret: "k", state: {}, allow_private: true };
    for (listened of [600, 1500]) {
      const { entries } = await audiobookshelf.poll(c, { targets: ["ja"], rules: [], timezone: "UTC", dayStartHour: 0 });
      await transaction(async (db) => { for (const e of entries!) await insertEntry(db, userId, e.entry, e.onDuplicate); });
    }
    const rows = await query("SELECT title, status, seconds FROM entries WHERE source = 'audiobookshelf' ORDER BY title COLLATE \"C\"", []);
    assert.deepEqual(rows, [{ title: "Dune", status: "skipped", seconds: 900 }, { title: "コンビニ人間", status: "logged", seconds: 1500 }, { title: "銀河鉄道の夜", status: "logged", seconds: 900 }]);
  });

  it("leaves a deleted Audiobookshelf entry deleted, and takes in what was played offline earlier", async () => {
    const at = Date.parse("2026-06-20T10:00:00Z"), hour = 3600_000;
    const session = (id: string, updatedAt: number, timeListening = 900) => ({ id, mediaType: "book", displayTitle: id, mediaMetadata: { title: id, language: "ja" }, timeListening, startedAt: updatedAt - hour, updatedAt });
    let sessions = [session("latest", at)];
    const url = await serve((_, res) => res.end(JSON.stringify({ sessions })));
    let state: Record<string, unknown> = {};
    const poll = async () => {
      const result = await audiobookshelf.poll({ id: connection.id, user_id: userId, type: "audiobookshelf", name: "ABS", config: { url }, secret: "k", state, allow_private: true }, { targets: ["ja"], rules: [], timezone: "UTC", dayStartHour: 0 });
      await transaction(async (db) => { for (const e of result.entries!) await insertEntry(db, userId, e.entry, e.onDuplicate); });
      state = { ...state, ...result.state };
      return (await query<{ title: string; seconds: number }>("SELECT title, seconds FROM entries WHERE source = 'audiobookshelf' AND title IN ('latest', 'offline', 'next') ORDER BY title")).map((e) => `${e.title} ${e.seconds}`);
    };
    assert.deepEqual(await poll(), ["latest 900"]);
    const [entry] = await query<{ id: string }>("SELECT id FROM entries WHERE source = 'audiobookshelf' AND title = 'latest'");
    assert.ok(await deleteEntry(userId, entry!.id));
    assert.deepEqual(await poll(), [], "a deleted entry came back");
    sessions = [session("next", at + hour), session("latest", at), session("offline", at - 30 * hour)];
    assert.deepEqual(await poll(), ["next 900", "offline 900"]);
    sessions = [session("next", at + 2 * hour, 1800), ...sessions.slice(1)];
    assert.deepEqual(await poll(), ["next 1800", "offline 900"]);
  });

  it("reads past viewing on Plex although everything in it was deleted since", async () => {
    const watched = Date.parse("2026-02-01T20:00:00Z") / 1000;
    const url = await serve((req, res) => {
      const path = req.url!.split("?")[0]!;
      const send = (data: unknown) => res.end(JSON.stringify({ MediaContainer: data }));
      if (path === "/accounts") return send({ Account: [{ id: 1, name: "aki" }] });
      // Plex leaves out the key of what it no longer has.
      const episode = (index: number, minutes: number, ratingKey?: string) => ({ historyKey: `/status/sessions/history/${index}`, ratingKey, type: "episode", title: `Part ${index}`, grandparentTitle: "Kept Show", grandparentKey: "/library/metadata/40", parentIndex: 1, index, viewedAt: watched + minutes * 60 });
      if (path === "/status/sessions/history/all") return send({ Metadata: req.url!.includes("Start=0") ? [episode(3, 60), episode(2, 30), episode(1, 0, "41"), ...Array.from({ length: 97 }, () => ({ type: "track" }))] : [{ historyKey: "/status/sessions/history/9", ratingKey: "900", type: "movie", title: "Gone", viewedAt: watched }] });
      if (path === "/library/metadata/41") return send({ Metadata: [{ ratingKey: "41", type: "episode", title: "Part 1", grandparentTitle: "Kept Show", duration: 1_500_000, Media: [{ Part: [{ Stream: [{ streamType: 2, languageCode: "jpn", selected: true }] }] }] }] });
      res.statusCode = 404;
      res.end("<html><head><title>Not Found</title></head></html>");
    });
    const c = { id: connection.id, user_id: userId, type: "plex", name: "Plex", config: { url, account: "aki" }, secret: "k", state: {}, allow_private: true };
    const read = (cursor: unknown) => plex.history!(c, { targets: ["ja"], rules: [], timezone: "UTC", dayStartHour: 0 }, { since: null, before: new Date(), cursor });
    const first = await read(null);
    assert.deepEqual([first.entries.length, first.cursor], [3, 100]);
    for (const e of first.entries) assert.equal(await mediaAlreadyLogged(pool(), userId, e), false);
    assert.equal(await transaction(async (db) => { for (const e of first.entries) { if (!(await mediaAlreadyLogged(db, userId, e))) await insertEntry(db, userId, e); } return (await db.query("SELECT 1 FROM entries WHERE series = 'Kept Show'")).rowCount; }), 3, "episodes watched on one evening were taken for the same one");
    // A film has no neighbors to take a length from, so nobody's guess is made for it.
    const last = await read(100);
    assert.deepEqual([last.entries.map((e) => [e.title, e.seconds, e.notes]), last.cursor], [[["Gone", 0, "Deleted from Plex, so its length is not known."]], null]);
  });

  it("gives a film deleted from Plex its own length, never that of another", async () => {
    const watched = Date.parse("2026-02-03T20:00:00Z") / 1000;
    const film = (title: string, released: string, more: object = {}) => ({ type: "movie", title, originallyAvailableAt: released, viewedAt: watched, ...more });
    const url = await serve((req, res) => {
      const [path, search] = req.url!.split("?") as [string, string];
      const send = (data: unknown) => res.end(JSON.stringify({ MediaContainer: data }));
      if (path === "/accounts") return send({ Account: [{ id: 1, name: "aki" }] });
      if (path === "/status/sessions/history/all") return send({ Metadata: [film("Kept", "2001-07-20", { ratingKey: "50" }), film("Back Again", "2004-11-20"), film("Known Elsewhere", "2008-07-19"), film("Tracked", "2013-07-20"), film("Nobody Knows", "2004-08-07")] });
      if (path === "/library/metadata/50") return send({ Metadata: [film("Kept", "2001-07-20", { ratingKey: "50", duration: 7_500_000 })] });
      // Another film of the same name is not the one that was watched.
      if (path === "/hubs/search") return send({ Hub: [{ type: "movie", Metadata: new URLSearchParams(search).get("query") === "Back Again" ? [film("Back Again", "1970-01-01", { duration: 1000 }), film("Back Again", "2004-11-20", { duration: 7_140_000 })] : [] }] });
      res.statusCode = 404;
      res.end();
    });
    const real = globalThis.fetch;
    process.env.TMDB_API_KEY = "k";
    globalThis.fetch = (async (address: string) => {
      const { pathname, searchParams } = new URL(address);
      const results = searchParams.get("query") === "Known Elsewhere" ? [{ id: 1, title: "Another", release_date: "2008-01-01" }, { id: 2, title: "Under another name", release_date: "2008-07-19" }] : [];
      return Response.json(pathname.endsWith("/search/movie") ? { results } : { runtime: pathname.endsWith("/2") ? 101 : 5 });
    }) as typeof fetch;
    try {
      const c = { id: connection.id, user_id: userId, type: "plex", name: "Plex", config: { url, account: "aki" }, secret: "k", state: {}, allow_private: true };
      const { entries } = await plex.history!(c, { targets: ["ja"], rules: [], timezone: "UTC", dayStartHour: 0 }, { since: null, before: new Date(), cursor: null });
      assert.deepEqual(entries.map((e) => [e.title, e.seconds]), [["Kept", 7500], ["Back Again", 7140], ["Known Elsewhere", 6060], ["Tracked", 0], ["Nobody Knows", 0]]);
      // What was tracked while it played has the real time, so its past is not logged a second time.
      await transaction((db) => insertEntry(db, userId, { category: "watching", title: "Tracked", source: "plex", language: "ja", occurred_at: new Date((watched - 6000) * 1000), seconds: 5900, external_id: "plex:old:tv:1" }));
      const logged = await Promise.all(entries.map((e) => mediaAlreadyLogged(pool(), userId, e)));
      assert.deepEqual(entries.filter((_, i) => logged[i]).map((e) => e.title), ["Tracked"]);
    } finally {
      globalThis.fetch = real;
      delete process.env.TMDB_API_KEY;
    }
  });

  it("asks Plex again about a show it could not describe", async () => {
    let busy = true;
    const url = await serve((req, res) => {
      const path = req.url!.split("?")[0]!;
      const send = (data: unknown) => res.end(JSON.stringify({ MediaContainer: { Metadata: [data] } }));
      if (path === "/status/sessions") return send({ ratingKey: "2", type: "episode", title: "One", grandparentTitle: "Show", grandparentRatingKey: "1", User: { title: "aki" }, Player: { state: "playing", machineIdentifier: "tv" } });
      if (path === "/library/metadata/2") return send({ ratingKey: "2", type: "episode", title: "One" });
      res.statusCode = busy ? 503 : 200;
      return send({ ratingKey: "1", type: "show", title: "Show", Country: [{ tag: "Japan" }] });
    });
    const madeIn = async () => (await plex.poll({ id: "plex-busy", user_id: userId, type: "plex", name: "Plex", config: { url, account: "aki" }, secret: "k", state: { machine: "m" }, allow_private: true }, { targets: ["ja"], rules: [], timezone: "UTC", dayStartHour: 0 })).playing![0]!.item.originalLanguage;
    assert.equal(await madeIn(), null);
    busy = false;
    assert.equal(await madeIn(), "ja");
  });

  it("asks Jellyfin again for a library it could not name", async () => {
    let busy = true;
    const url = await serve((req, res) => {
      const path = req.url!.split("?")[0]!;
      if (path === "/Sessions") return res.end(JSON.stringify([{ Id: "s", UserId: "u", UserName: "aki", DeviceId: "tv", NowPlayingItem: { Id: "e1", SeriesId: "show", SeriesName: "Show", Name: "One", Type: "Episode", MediaStreams: [] }, PlayState: {} }]));
      if (path.endsWith("/Ancestors")) { res.statusCode = busy ? 503 : 200; return res.end(JSON.stringify([{ Type: "CollectionFolder", Name: "Anime" }])); }
      res.end(JSON.stringify({ Id: "show", Name: "Show", Type: "Series" }));
    });
    const library = async () => (await jellyfin.poll({ id: "jf-busy", user_id: userId, type: "jellyfin", name: "Jellyfin", config: { url, account: "aki" }, secret: "k", state: {}, allow_private: true }, { targets: ["ja"], rules: [], timezone: "UTC", dayStartHour: 0 })).playing![0]!.item.library;
    assert.equal(await library(), null);
    busy = false;
    assert.equal(await library(), "Anime");
  });

  it("brings in the past again when somebody else turns out to be the one watching", async () => {
    const history = { before: "2026-01-01T00:00:00Z", cursor: null, found: 0, done: true };
    const [row] = await query<{ id: string }>("INSERT INTO connections (user_id, type, name, config, state, secret) VALUES ($1, 'plex', 'Plex', $2, $3, $4) RETURNING id", [userId, JSON.stringify({ url: "http://plex", account: "guest", history: "all" }), JSON.stringify({ history, machine: "m" }), encrypt("k")]);
    const edit = async (config: object) => {
      await updateConnection({ id: userId, is_admin: true }, row!.id, { config });
      return (await query<{ state: unknown }>("SELECT state FROM connections WHERE id = $1", [row!.id]))[0]!.state;
    };
    assert.deepEqual(await edit({ account: "guest" }), { history, machine: "m" });
    assert.deepEqual(await edit({ account: "aki" }), { machine: "m" });
    await query("DELETE FROM connections WHERE id = $1", [row!.id]);
  });

  it("follows a TV through play, ads, pause, and disconnect", async () => {
    let stream: http.ServerResponse | undefined;
    const chunk = (events: unknown[]) => { const s = JSON.stringify(events); return `${s.length}\n${s}`; };
    process.env.YOUTUBE_LOUNGE_URL = await serve(async (req, res) => {
      const path = req.url!.split("?")[0];
      const form = new URLSearchParams(await body(req));
      if (path === "/pairing/get_lounge_token_batch") return void res.end(JSON.stringify({ screens: [{ screenId: form.get("screen_ids"), loungeToken: "t" }] }));
      if (path === "/pairing/get_screen_availability") return void res.end(JSON.stringify({ screens: [{ status: "online" }] }));
      if (req.method === "POST") return void res.end(chunk([[0, ["c", "sid"]], [1, ["S", "gs"]]]));
      stream = res;
      res.write(chunk([[2, ["nowPlaying", { videoId: "jNQXAC9IVRw", state: "1", currentTime: "0", duration: "19" }]]]));
    });
    const tv = new TvListener("screen", 50);
    const seen = async (test: () => boolean) => { for (let i = 0; i < 200 && !test(); i++) await new Promise((r) => setTimeout(r, 10)); assert.ok(test()); };
    const inside = tv as unknown as { videoId: string; state: number; sid: string };
    await seen(() => inside.state === 1);
    assert.equal(inside.videoId, "jNQXAC9IVRw");
    stream!.write(chunk([[3, ["onAdStateChange", { adState: "1" }]]]));
    await seen(() => inside.state === 1081);
    stream!.write(chunk([[4, ["onStateChange", { state: "2" }]]]));
    await seen(() => inside.state === 2);
    const before = stream;
    stream!.write(chunk([[5, ["loungeScreenDisconnected", {}]]]));
    await seen(() => stream !== before && inside.state === 1);
    tv.stop();
  });

  it("takes the name of a playlist, and follows it when it changes", async () => {
    const { youtubePlaylist } = await import("../lib/sources/youtubePlaylist");
    const folder = await mkdtemp(join(tmpdir(), "zuke-"));
    const path = process.env.PATH;
    const named = (title: string) => writeFile(join(folder, "yt-dlp"), `#!/bin/sh\necho '${JSON.stringify({ title, entries: [] })}'\n`, { mode: 0o755 });
    const c = { id: "p", user_id: userId, type: "youtube-playlist", name: "YouTube playlist", config: { url: "https://www.youtube.com/playlist?list=PLabcdefghijklmnop" }, secret: "", state: {}, allow_private: false };
    const context = { targets: ["ja"], rules: [], timezone: "UTC", dayStartHour: 0 };
    try {
      process.env.PATH = `${folder}:${path}`;
      await named("To watch");
      const first = await youtubePlaylist.poll(c, context);
      await named("Listening");
      const second = await youtubePlaylist.poll({ ...c, state: first.state! }, context);
      assert.deepEqual([first.name, second.name], ["To watch", "Listening"]);
    } finally {
      process.env.PATH = path;
      await rm(folder, { recursive: true });
    }
  });
});
