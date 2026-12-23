import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";

import { available, finish } from "./helpers.mts";

const { pool, query, transaction } = await import("../lib/db");
const auth = await import("../lib/auth");
const { insertEntry, withoutHeard } = await import("../lib/entries");
const { readSpotify } = await import("../lib/imports");
type NewEntry = import("../lib/entries").NewEntry;

describe("imports beside what is logged already", { skip: !available && "no Postgres on localhost:5433" }, () => {
  let userId = "";
  before(async () => { userId = await auth.createAccount({ username: "Imports", password: "a long password", languages: [{ language: "ja", goal_minutes: 60 }], timezone: "UTC" }); });
  after(() => finish(() => pool().end()));

  const add = (...entries: NewEntry[]) => transaction(async (db) => { let added = 0; for (const e of entries) if (await insertEntry(db, userId, e)) added++; return added; });
  const clear = () => query("DELETE FROM entries WHERE user_id = $1", [userId]);
  const spotify = (plays: object[], dayStartHour = 0) => readSpotify([JSON.stringify(plays)], { since: new Date(0), songs: true, targets: ["ja"], rules: [], timezone: "UTC", dayStartHour });

  it("does not take a spotify file twice after the start of the day was changed", async () => {
    const episode = (ts: string) => ({ ts, ms_played: 1_200_000, episode_name: "第1回", episode_show_name: "ゆる言語学ラジオ", spotify_episode_uri: "spotify:episode:a", master_metadata_track_name: null });
    const plays = [episode("2026-02-02T01:30:00Z"), episode("2026-02-02T20:30:00Z")];
    assert.equal(await add(...(await withoutHeard(userId, spotify(plays)))), 1);
    assert.equal(spotify(plays, 4).length, 2, "the first one belongs to the evening before now");
    assert.equal(await add(...(await withoutHeard(userId, spotify(plays, 4)))), 0);
    await clear();
  });
});
