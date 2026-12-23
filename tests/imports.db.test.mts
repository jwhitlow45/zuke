import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";

import { available, finish } from "./helpers.mts";

const { pool, query, transaction } = await import("../lib/db");
const auth = await import("../lib/auth");
const { insertEntry, withoutHeard, withoutSeen } = await import("../lib/entries");
const { readNetflixCsv, readSpotify } = await import("../lib/imports");
type NewEntry = import("../lib/entries").NewEntry;

describe("imports beside what is logged already", { skip: !available && "no Postgres on localhost:5433" }, () => {
  let userId = "";
  const user = () => ({ id: userId, timezone: "UTC", day_start_hour: 0 });
  before(async () => { userId = await auth.createAccount({ username: "Imports", password: "a long password", languages: [{ language: "ja", goal_minutes: 60 }], timezone: "UTC" }); });
  after(() => finish(() => pool().end()));

  const add = (...entries: NewEntry[]) => transaction(async (db) => { let added = 0; for (const e of entries) if (await insertEntry(db, userId, e)) added++; return added; });
  const clear = () => query("DELETE FROM entries WHERE user_id = $1", [userId]);
  const spotify = (plays: object[], dayStartHour = 0) => readSpotify([JSON.stringify(plays)], { since: new Date(0), songs: true, targets: ["ja"], rules: [], timezone: "UTC", dayStartHour });

  it("does not take a spotify file twice after the start of the day was changed", async () => {
    const episode = (ts: string) => ({ ts, ms_played: 1_200_000, episode_name: "第1回", episode_show_name: "ゆる言語学ラジオ", spotify_episode_uri: "spotify:episode:a", master_metadata_track_name: null });
    const plays = [episode("2026-02-02T01:30:00Z"), episode("2026-02-02T20:30:00Z")];
    assert.equal(await add(...(await withoutHeard(user(), spotify(plays)))), 1);
    assert.equal(spotify(plays, 4).length, 2, "the first one belongs to the evening before now");
    assert.equal(await add(...(await withoutHeard(user(), spotify(plays, 4)))), 0);
    await clear();
  });

  it("leaves out the songs of days on which zuke was listening along", async () => {
    const live = (title: string, artist: string, at: string): NewEntry => ({ category: "listening", title, series: artist, library: "Spotify (Music)", source: "spotify", language: "ja", occurred_at: new Date(at), seconds: 240, media_ref: { spotify: title }, external_id: `spotify:c:${title}` });
    await add(live("夜に駆ける", "YOASOBI", "2026-12-21T10:00:00Z"), live("Lemon", "米津玄師", "2026-12-21T10:04:00Z"));
    const song = (ts: string, name: string, artist: string) => ({ ts, ms_played: 240_000, master_metadata_track_name: name, master_metadata_album_artist_name: artist, episode_name: null });
    const plays = [song("2026-12-20T10:04:00Z", "アイドル", "YOASOBI"), song("2026-12-21T10:04:00Z", "夜に駆ける", "YOASOBI"), song("2026-12-21T10:08:00Z", "Lemon", "米津玄師")];
    assert.deepEqual((await withoutHeard(user(), spotify(plays))).map((e) => [e.occurred_at.toISOString().slice(0, 10), e.seconds]), [["2026-12-20", 240]]);
    await clear();
  });

  it("leaves out what the browser extension saw on netflix", async () => {
    await add({ category: "watching", title: "S1:E1 The Pilot", series: "Midnight Diner", library: "Netflix", source: "browser", language: "ja", occurred_at: new Date("2026-12-21T20:00:12Z"), seconds: 1400, external_id: "browser:a" });
    const file = ["Profile Name,Start Time,Duration,Title,Supplemental Video Type", "J,2026-12-21 20:00:10,00:23:30,Midnight Diner: Season 1: Pilot,", "J,2026-12-21 20:23:35,00:23:00,Midnight Diner: Season 1: Two,", "J,2026-12-21 09:00:00,00:23:00,Midnight Diner: Season 1: On the TV,"].join("\n");
    const { entries } = readNetflixCsv(file, null, new Date(0), ["ja"], []);
    assert.equal(entries.length, 3);
    assert.deepEqual((await withoutSeen(userId, entries)).map((e) => e.title), ["Midnight Diner: Season 1: Two", "Midnight Diner: Season 1: On the TV"]);
    await clear();
  });
});
