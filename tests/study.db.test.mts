import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { available, body, finish, serve, standInFor } from "./helpers.mts";

const { pool, query, ready, transaction } = await import("../lib/db");
const auth = await import("../lib/auth");
const { followRename } = await import("../lib/decks");
const { deleteEntry, insertEntry } = await import("../lib/entries");
const { anki } = await import("../lib/sources/anki");
const { wanikani } = await import("../lib/sources/wanikani");
type Connection = import("../lib/sources/types").Connection;

describe("study apps", { skip: !available && "no Postgres on localhost:5433" }, () => {
  const context = { targets: ["ja"], rules: [], timezone: "UTC", dayStartHour: 0 };
  const DAY = 86_400_000;
  let userId = "";
  before(async () => {
    await ready();
    userId = await auth.createAccount({ username: "Student", password: "a long password", languages: [{ language: "ja", goal_minutes: 60 }], timezone: "UTC" });
  });
  after(() => finish(() => pool().end()));

  const connect = async (type: string, config: object) => (await query<{ id: string }>("INSERT INTO connections (user_id, type, name, config) VALUES ($1, $2, $2, $3) RETURNING id", [userId, type, JSON.stringify(config)]))[0]!.id;
  /** Looks once and stores the answer, the way the worker does. */
  const look = async (source: typeof anki, id: string): Promise<void> => {
    const [row] = await query<Connection>("SELECT * FROM connections WHERE id = $1", [id]);
    const c = { ...row!, secret: "key", allow_private: true };
    const { entries = [], gone = [], state = {}, renamed = [] } = await source.poll(c, context);
    for (const { from, to } of renamed) await followRename(c, from, to);
    if (renamed.length) return look(source, id);
    await transaction(async (db) => {
      for (const e of entries) await insertEntry(db, userId, e.entry, e.onDuplicate);
      await db.query("DELETE FROM entries WHERE user_id = $1 AND external_id = ANY($2::text[])", [userId, gone]);
      await db.query("UPDATE connections SET state = state || $2 WHERE id = $1", [id, JSON.stringify(state)]);
    });
  };

  it("follows a deck that was renamed in Anki, and logs none of its past again", async () => {
    let decks: Record<string, { id: number; reviews: [at: number, ms: number][] }> = {
      Default: { id: 1, reviews: [] },
      Japanese: { id: 20, reviews: [[Date.now() - 40 * DAY, 60_000], [Date.now() - DAY, 30_000]] },
      "Japanese::Verbs": { id: 21, reviews: [[Date.now() - 40 * DAY, 5_000]] },
      Songs: { id: 22, reviews: [[Date.now() - 3 * DAY, 9_000]] },
    };
    const url = await serve(async (req, res) => {
      const { action, params } = JSON.parse(await body(req));
      const result = action === "deckNamesAndIds" ? Object.fromEntries(Object.entries(decks).map(([name, d]) => [name, d.id]))
        : action === "deckNames" ? Object.keys(decks)
          : decks[params.deck]!.reviews.filter(([at]) => at > params.startID).map(([at, ms]) => [at, 1, 0, 3, 1, 1, 2500, ms, 1]);
      res.end(JSON.stringify({ result, error: null }));
    });
    const id = await connect("anki", { url, decks: { Japanese: "ja", "Japanese::Verbs": "ja", Songs: "ja" } });
    const logged = async () => (await query<{ series: string; seconds: number }>("SELECT series, sum(seconds)::int AS seconds FROM entries WHERE connection_id = $1 GROUP BY 1 ORDER BY series COLLATE \"C\"", [id])).map((r) => [r.series, r.seconds]);
    await look(anki, id);
    assert.deepEqual(await logged(), [["Japanese", 90], ["Japanese::Verbs", 5], ["Songs", 9]]);

    // A day deleted from History stays deleted under the new name.
    await deleteEntry(userId, (await query<{ id: string }>("SELECT id FROM entries WHERE connection_id = $1 AND series = 'Songs'", [id]))[0]!.id);

    // Verbs moves out of the deck around it at the same time.
    decks = { Default: decks.Default!, 日本語: decks.Japanese!, 動詞: decks["Japanese::Verbs"]!, 歌: decks.Songs! };
    decks["日本語"]!.reviews.push([Date.now() - 1000, 10_000]);
    await look(anki, id);
    assert.deepEqual(await logged(), [["動詞", 5], ["日本語", 100]]);
    const [{ config }] = await query<{ config: { decks: object } }>("SELECT config FROM connections WHERE id = $1", [id]) as [{ config: { decks: object } }];
    assert.deepEqual(config.decks, { 日本語: "ja", 動詞: "ja", 歌: "ja" });
  });

  it("puts WaniKani answers on the day they were given, not the day Zuke heard of them", async () => {
    const at = (daysAgo: number, time: string) => `${new Date(Date.now() - daysAgo * DAY).toISOString().slice(0, 10)}T${time}Z`;
    let statistics: [subject: number, total: number, updated: string][] = [[1, 5, at(9, "10:00:00")], [2, 5, at(9, "10:00:00")]];
    const restore = await standInFor(() => ({
      json: { pages: { next_url: null }, data: statistics.map(([subject_id, total, data_updated_at]) => ({ data_updated_at, data: { subject_id, meaning_correct: total, meaning_incorrect: 0, reading_correct: 0, reading_incorrect: 0 } })) },
    }));
    try {
      const id = await connect("wanikani", {});
      const logged = () => query<{ day: string; units: number }>("SELECT to_char(occurred_at AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI') AS day, units FROM entries WHERE connection_id = $1 ORDER BY 1", [id]);
      await look(wanikani, id);
      assert.deepEqual(await logged(), []);
      // Zuke was off for two days.
      statistics = [[1, 8, at(2, "23:55:00")], [2, 6, at(1, "00:10:00")], [3, 2, at(1, "00:05:00")]];
      await look(wanikani, id);
      statistics = [[1, 9, at(1, "09:00:00")]];
      await look(wanikani, id);
      assert.deepEqual(await logged(), [{ day: at(2, "23:55:00").slice(0, 16).replace("T", " "), units: 3 }, { day: at(1, "00:05:00").slice(0, 16).replace("T", " "), units: 4 }]);
    } finally { restore(); }
  });
});
