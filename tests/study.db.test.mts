import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { available, body, finish, serve } from "./helpers.mts";

const { pool, query, ready, transaction } = await import("../lib/db");
const auth = await import("../lib/auth");
const { followRename } = await import("../lib/decks");
const { insertEntry } = await import("../lib/entries");
const { anki } = await import("../lib/sources/anki");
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

    // Verbs moves out of the deck around it at the same time.
    decks = { Default: decks.Default!, 日本語: decks.Japanese!, 動詞: decks["Japanese::Verbs"]!, Songs: decks.Songs! };
    decks["日本語"]!.reviews.push([Date.now() - 1000, 10_000]);
    await look(anki, id);
    assert.deepEqual(await logged(), [["Songs", 9], ["動詞", 5], ["日本語", 100]]);
    const [{ config }] = await query<{ config: { decks: object } }>("SELECT config FROM connections WHERE id = $1", [id]) as [{ config: { decks: object } }];
    assert.deepEqual(config.decks, { 日本語: "ja", 動詞: "ja", Songs: "ja" });
  });
});
