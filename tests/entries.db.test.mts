import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";

import { available, body, finish, serve } from "./helpers.mts";

const { pool, query, transaction } = await import("../lib/db");
const auth = await import("../lib/auth");
const { countViewing, deleteEntry, insertEntry, parseEntry, takeOver } = await import("../lib/entries");
const { anki } = await import("../lib/sources/anki");
const { audiobookshelf } = await import("../lib/sources/audiobookshelf");
type NewEntry = import("../lib/entries").NewEntry;

describe("deleted entries", { skip: !available && "no Postgres on localhost:5433" }, () => {
  let user: import("../lib/auth").User;
  before(async () => {
    const id = await auth.createAccount({ username: "Entries", password: "a long password", languages: [{ language: "ja", goal_minutes: 60 }], timezone: "UTC" });
    user = (await auth.userForSession((await auth.startVerifiedSession(id, ""))!))!;
  });

  const rows = () => query<{ title: string; seconds: number; units: number | null }>("SELECT title, seconds, units FROM entries WHERE user_id = $1 ORDER BY occurred_at", [user.id]);
  const entry = (more: Partial<NewEntry> & { external_id: string }) => ({ category: "watching" as const, title: "薬屋のひとりごと", source: "browser", language: "ja", occurred_at: new Date("2026-12-21T10:00:00Z"), seconds: 600, ...more });

  it("stay deleted when their player reports at the same moment", async () => {
    const viewing = entry({ external_id: "browser:race" });
    assert.equal((await countViewing(user, viewing)).tracked, true);
    // Deletes as deleteEntry() does, and stays open until the player's report is waiting for it.
    const report = await transaction(async (db) => {
      await db.query("DELETE FROM entries WHERE user_id = $1", [user.id]);
      await db.query("INSERT INTO deleted_viewings (user_id, external_id) VALUES ($1, $2)", [user.id, viewing.external_id]);
      const waiting = countViewing(user, { ...viewing, seconds: 615 });
      await new Promise((r) => setTimeout(r, 300));
      return { waiting };
    });
    assert.deepEqual([(await report.waiting).renew, (await rows()).length], [true, 0]);
  });

  it("stay deleted when anki and audiobookshelf list their past again, apart from what was added since", async () => {
    for (const source of ["anki", "audiobookshelf"]) {
      const report = (seconds: number, units: number) => transaction((db) => insertEntry(db, user.id, entry({ source, external_id: `${source}:c:day`, seconds, units, unit_name: "reviews" }), "set"));
      const id = await report(600, 40);
      assert.ok(await deleteEntry(user.id, id!));
      assert.equal(await report(600, 40), null);
      assert.deepEqual(await rows(), []);
      const later = await report(900, 65);
      assert.deepEqual((await rows()).map((r) => [r.seconds, r.units]), [[300, 25]], "only the reviews made after it was deleted");
      await report(960, 70);
      assert.deepEqual((await rows()).map((r) => [r.seconds, r.units]), [[360, 30]]);
      assert.ok(await deleteEntry(user.id, later!));
      assert.equal(await report(960, 70), null, "deleted a second time");
      assert.deepEqual(await rows(), []);
    }
    const kept = await query("SELECT 1 FROM deleted_viewings WHERE user_id = $1 AND deleted_at > now() + interval '100 years'", [user.id]);
    assert.equal(kept.length, 2, "remembered for as long as they can be listed");
  });
});

describe("an entry that is edited", () => {
  it("may have no time at all when its time was left as it is", () => {
    const typed = { title: "葬送のフリーレン", category: "watching", language: "ja", seconds: 0 };
    assert.throws(() => parseEntry(typed, ["ja"]), /how long/);
    assert.equal(parseEntry(typed, ["ja"], true).seconds, 0);
  });
});

it("an entry says which video it is from only by a real id", () => {
  const of = (youtube: string) => parseEntry({ title: "葬送のフリーレン", category: "watching", language: "ja", seconds: 60, media_ref: { youtube, plex: "8" } }, ["ja"]).media_ref;
  assert.deepEqual(of("aaaaaaaaaaa"), { youtube: "aaaaaaaaaaa", plex: "8" });
  for (const no of ["", "aaaaaaaaaa", "https://youtu.be/aaaaaaaaaaa", "aaaaaaaaaaa:ja"]) assert.deepEqual(of(no), { plex: "8" });
});

describe("a connection that is removed and added again", { skip: !available && "no Postgres on localhost:5433" }, () => {
  let userId = "";
  before(async () => { userId = await auth.createAccount({ username: "Again", password: "a long password", invite: await auth.createInvite((await query<{ id: string }>("SELECT id FROM users LIMIT 1"))[0]!.id, null), languages: [{ language: "ja", goal_minutes: 60 }], timezone: "UTC" }); });

  after(() => finish(() => pool().end()));

  const DAY = 86_400_000, start = Date.parse("2026-06-10T10:00:00Z");
  const add = async (type: "anki" | "audiobookshelf", config: object) => (await query<{ id: string }>("INSERT INTO connections (user_id, type, name, config) VALUES ($1, $2, $2, $3) RETURNING id", [userId, type, JSON.stringify(config)]))[0]!.id;
  const remove = (id: string) => query("DELETE FROM connections WHERE id = $1", [id]);
  /** One round of the worker. */
  const round = async (id: string, type: "anki" | "audiobookshelf", config: object) => {
    const c = { id, user_id: userId, type, name: type, config: config as Record<string, unknown>, secret: "k", state: {}, allow_private: true };
    const { entries } = await (type === "anki" ? anki : audiobookshelf).poll(c, { targets: ["ja", "ko"], rules: [], timezone: "UTC", dayStartHour: 0 });
    await transaction(async (db) => {
      await takeOver(db, c, entries!.map((e) => e.entry));
      for (const e of entries!) await insertEntry(db, userId, e.entry, e.onDuplicate);
    });
  };
  const rows = (source: string) => query<{ id: string; title: string; series: string; language: string; seconds: number; connection_id: string | null }>("SELECT id, title, series, language, seconds, connection_id FROM entries WHERE user_id = $1 AND source = $2 ORDER BY occurred_at, seconds", [userId, source]);

  it("goes on with the past of anki, corrections and deletions included", async () => {
    let reviews: [number, number][] = [[start, 60_000], [start + DAY, 120_000], [start + 2 * DAY, 180_000]];
    const url = await serve(async (req, res) => {
      const { action } = JSON.parse(await body(req));
      res.end(JSON.stringify({ error: null, result: action === "deckNames" ? ["Core::N5"] : action === "deckNamesAndIds" ? { "Core::N5": 7 } : reviews.map(([at, ms], i) => [at, i, 0, 3, 1, 1, 2500, ms, 0]) }));
    });
    const decks = (language: string) => ({ url, decks: { "Core::N5": language } });
    const first = await add("anki", decks("ko"));
    await round(first, "anki", decks("ko"));
    const [one, two] = await rows("anki");
    await query("UPDATE entries SET seconds = 45, reported = 60, title = 'Kanji' WHERE id = $1", [one!.id]);
    assert.ok(await deleteEntry(userId, two!.id));
    await remove(first);

    reviews = [...reviews, [start + 2 * DAY + 1000, 20_000], [start + 3 * DAY, 30_000]];
    const second = await add("anki", decks("ja"));
    for (let i = 0; i < 2; i++) await round(second, "anki", decks("ja"));
    assert.deepEqual((await rows("anki")).map((r) => [r.title, r.language, r.seconds, r.connection_id]), [
      ["Kanji", "ja", 45, second], ["Anki reviews", "ja", 200, second], ["Anki reviews", "ja", 30, second],
    ]);

    // Somebody else's collection with a deck of that name has reviews of its own on the same days.
    await remove(second);
    reviews = [[start + 5000, 70_000]];
    const other = await add("anki", decks("ja"));
    await round(other, "anki", decks("ja"));
    assert.deepEqual((await rows("anki")).map((r) => [r.seconds, r.connection_id]), [[45, null], [70, other], [200, null], [30, null]]);
  });

  it("goes on with the past of audiobookshelf", async () => {
    let listened = 600;
    const url = await serve((_, res) => void res.end(JSON.stringify({ sessions: [{ id: "a", mediaType: "book", displayTitle: "コンビニ人間", mediaMetadata: { title: "コンビニ人間", language: "ja" }, timeListening: listened, startedAt: start, updatedAt: start }] })));
    const first = await add("audiobookshelf", { url });
    await round(first, "audiobookshelf", { url });
    await remove(first);
    listened = 900;
    const second = await add("audiobookshelf", { url });
    await round(second, "audiobookshelf", { url });
    assert.deepEqual((await rows("audiobookshelf")).map((r) => [r.seconds, r.connection_id]), [[900, second]]);
  });
});
