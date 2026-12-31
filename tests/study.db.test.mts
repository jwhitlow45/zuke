import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { ankiConnect, available, finish, person, plainDecks, standInFor } from "./helpers.mts";

const { pool, query, ready, transaction } = await import("../lib/db");
const { followRename } = await import("../lib/decks");
const { deleteEntry, insertEntry } = await import("../lib/entries");
const { anki } = await import("../lib/sources/anki");
const { wanikani } = await import("../lib/sources/wanikani");
const { dropTimes, keepTime, keptTimes } = await import("../lib/studyTime");
type Connection = import("../lib/sources/types").Connection;

describe("study apps", { skip: !available && "no Postgres on localhost:5433" }, () => {
  const context = { targets: ["ja"], rules: [], timezone: "UTC", dayStartHour: 0 };
  const DAY = 86_400_000;
  let userId = "";
  before(async () => {
    await ready();
    userId = await person("Student");
  });
  after(finish);

  const connect = async (type: string, config: object) => (await query<{ id: string }>("INSERT INTO connections (user_id, type, name, config) VALUES ($1, $2, $2, $3) RETURNING id", [userId, type, JSON.stringify(config)]))[0]!.id;
  /** Looks once and stores the answer, the way the worker does. */
  const look = async (source: typeof anki, id: string): Promise<void> => {
    const [row] = await query<Connection>("SELECT * FROM connections WHERE id = $1", [id]);
    const c = { ...row!, secret: "key", allow_private: true };
    const { entries = [], gone = [], state = {}, renamed = [], timed } = await source.poll(c, { ...context, timed: () => keptTimes(id) });
    for (const { from, to } of renamed) await followRename(c, from, to);
    if (renamed.length) return look(source, id);
    await transaction(async (db) => {
      for (const e of entries) await insertEntry(db, userId, e.entry, e.onDuplicate);
      if (timed) await dropTimes(db, id, timed);
      await db.query("DELETE FROM entries WHERE user_id = $1 AND external_id = ANY($2::text[])", [userId, gone]);
      await db.query("UPDATE connections SET state = state || $2 WHERE id = $1", [id, JSON.stringify(state)]);
    });
  };

  it("follows a deck that was renamed in Anki, and logs none of its past again", async () => {
    let decks: Record<string, { id: number; reviews: [at: number, ms: number][] }> = {
      Default: { id: 1, reviews: [] },
      Japanese: { id: 20, reviews: [[Date.now() - 40 * DAY, 60_000], [Date.now() - DAY, 30_000]] },
      "Japanese::Verbs": { id: 21, reviews: [[Date.now() - 40 * DAY, 5_000], [Date.now() - 40 * DAY + 1, 0]] },
      Songs: { id: 22, reviews: [[Date.now() - 3 * DAY, 9_000]] },
      Quiet: { id: 23, reviews: [] },
    };
    const url = await ankiConnect({
      deckNamesAndIds: () => Object.fromEntries(Object.entries(decks).map(([name, d]) => [name, d.id])),
      multi: ({ actions }) => plainDecks(actions),
      // A card put on another day has a line as well, with no button and no time.
      cardReviews: ({ deck, startID }) => decks[deck]!.reviews.filter(([at]) => at > startID).map(([at, ms]) => [at, 1, 0, ms ? 3 : 0, 1, 1, 2500, ms, ms ? 1 : 4]),
    });
    // Quiet counts as nothing, and still has a choice of its own to keep.
    const id = await connect("anki", { url, decks: { Japanese: "ja", "Japanese::Verbs": "ja", Songs: "ja" }, play: { Japanese: "before", Quiet: "after" }, pitch: { Quiet: "all" } });
    const logged = async () => (await query<{ series: string; seconds: number }>("SELECT series, sum(seconds)::int AS seconds FROM entries WHERE connection_id = $1 GROUP BY 1 ORDER BY series COLLATE \"C\"", [id])).map((r) => [r.series, r.seconds]);
    await look(anki, id);
    assert.deepEqual(await logged(), [["Japanese", 90], ["Japanese::Verbs", 5], ["Songs", 9]]);
    assert.deepEqual(await query("SELECT units::int AS units FROM entries WHERE connection_id = $1 AND series = 'Japanese::Verbs'", [id]), [{ units: 1 }]);

    // A day deleted from History stays deleted under the new name.
    await deleteEntry(userId, (await query<{ id: string }>("SELECT id FROM entries WHERE connection_id = $1 AND series = 'Songs'", [id]))[0]!.id);

    // Verbs moves out of the deck around it at the same time.
    decks = { Default: decks.Default!, 日本語: decks.Japanese!, 動詞: decks["Japanese::Verbs"]!, 歌: decks.Songs!, 静か: decks.Quiet! };
    decks["日本語"]!.reviews.push([Date.now() - 1000, 10_000]);
    await look(anki, id);
    assert.deepEqual(await logged(), [["動詞", 5], ["日本語", 100]]);
    const [{ config }] = await query<{ config: Record<string, object> }>("SELECT config FROM connections WHERE id = $1", [id]) as [{ config: Record<string, object> }];
    assert.deepEqual([config.decks, config.play, config.pitch], [{ 日本語: "ja", 動詞: "ja", 歌: "ja" }, { 日本語: "before", 静か: "after" }, { 静か: "all" }]);
  });

  it("follows a renamed deck that has nothing chosen but when it shows kana", async () => {
    let decks: Record<string, number> = { Default: 1, Kanji: 30 };
    const url = await ankiConnect({ deckNamesAndIds: () => decks, multi: ({ actions }) => plainDecks(actions), "*": [] });
    const id = await connect("anki", { url, kana: { Kanji: "tap" } });
    await look(anki, id);
    decks = { Default: 1, 漢字: 30 };
    await look(anki, id);
    assert.deepEqual(await query("SELECT config->'kana' AS kana FROM connections WHERE id = $1", [id]), [{ kana: { 漢字: "tap" } }]);
  });

  it("counts the reviews of a custom study session once, for the decks the cards are from", async () => {
    type Card = { home: string; in?: string; reviews: [at: number, ms: number][] };
    const long = Date.now() - 40 * DAY, late = Date.now() - 2 * DAY, SESSION = "Custom Study Session";
    const cards: Record<number, Card> = { 1: { home: "Core", reviews: [[long, 60_000], [late, 10_000]] }, 2: { home: "Core::Verbs", in: SESSION, reviews: [[late + 1, 5_000]] }, 3: { home: "Other", in: SESSION, reviews: [[late + 2, 7_000]] } };
    const asked: string[] = [];
    let fails = true;
    const all = Object.entries(cards), at = (c: Card) => c.in ?? c.home;
    const url = await ankiConnect({
      deckNamesAndIds: { Default: 1, Core: 2, "Core::Verbs": 3, Other: 4, [SESSION]: 5 },
      // One version of AnkiConnect fails for such a deck, and another gives the deck.
      multi: ({ actions }) => actions.map(({ params: { deck } }: { params: { deck: string } }) => (deck === SESSION && fails ? { result: null, error: "int() argument must be a string" } : { result: { dyn: deck === SESSION ? 1 : 0 }, error: null })),
      cardReviews: ({ deck, startID }) => all.filter(([, c]) => at(c) === deck).flatMap(([id, c]) => c.reviews.filter(([when]) => when > startID).map(([when, ms]) => [when, Number(id), 0, 3, 1, 1, 2500, ms, 1])),
      findCards: ({ query }) => { const [, deck] = /"deck:([^"]+)" -/.exec(query) ?? []; assert.match(query, /^deck:filtered/); return all.filter(([, c]) => c.in && (!deck || c.home === deck)).map(([id]) => Number(id)); },
      getReviewsOfCards: (params) => Object.fromEntries(params.cards.map((id: number) => [id, [...cards[id]!.reviews.map(([when, time]) => ({ id: when, time, ease: 3 })), { id: late + 9, time: 0, ease: 0 }]])),
    }, { hears: (action) => asked.push(action) });
    const id = await connect("anki", { url, decks: { Core: "ja", [SESSION]: "ja" } });
    const logged = async () => (await query<{ series: string; seconds: number; units: number }>("SELECT series, sum(seconds)::int AS seconds, sum(units)::int AS units FROM entries WHERE connection_id = $1 GROUP BY 1 ORDER BY 1", [id])).map((r) => [r.series, r.seconds, r.units]);
    // As it was logged once: the session for itself, on top of what went back to Core.
    const before = (deck: string, seconds: number, units: number) => transaction((db) => insertEntry(db, userId, { status: "logged", language: "ja", category: "study", title: "Anki reviews", series: deck, source: "anki", occurred_at: new Date(late), seconds, units, unit_name: "reviews", connection_id: id, external_id: `anki:${id}:${deck}:${new Date(late).toISOString().slice(0, 10)}` }, "set"));
    await before(SESSION, 12, 2);
    // Two of its cards were deleted since, and their time stays.
    await before("Core", 90, 4);
    await query("UPDATE connections SET state = $2 WHERE id = $1", [id, JSON.stringify({ synced: ["Core", SESSION], ids: { Core: 2, [SESSION]: 5 } })]);
    await look(anki, id);
    assert.deepEqual(await logged(), [["Core", 60 + 90, 1 + 4]]);

    await query("DELETE FROM entries WHERE connection_id = $1", [id]);
    fails = false;
    await look(anki, id);
    // Only the last two weeks from here on. The card in the session counts for the deck it is from, and the one from a deck that does not count is left out.
    assert.deepEqual(await logged(), [["Core", 15, 2]]);
    // Back in its deck nothing changes, and nothing is asked that is not needed.
    delete cards[2]!.in;
    delete cards[3]!.in;
    asked.length = 0;
    await look(anki, id);
    assert.deepEqual(await logged(), [["Core", 15, 2]]);
    assert.deepEqual(asked, ["deckNamesAndIds", "multi", "findCards", "cardReviews", "cardReviews"]);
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

  it("logs WaniKani answers given in Zuke with the time they took, and estimates the others", async () => {
    const now = Date.now(), stamp = new Date(now).toISOString();
    let statistics: [subject: number, total: number][] = [[1, 5], [2, 5]];
    const restore = await standInFor(() => ({
      json: { pages: { next_url: null }, data: statistics.map(([subject_id, total]) => ({ data_updated_at: stamp, data: { subject_id, meaning_correct: total, meaning_incorrect: 0, reading_correct: 0, reading_incorrect: 0 } })) },
    }));
    try {
      const id = await connect("wanikani", { secondsPerAnswer: 5 });
      const logged = async () => (await query<{ seconds: number; units: number; estimated: boolean }>("SELECT sum(seconds)::int AS seconds, sum(units)::int AS units, bool_or(estimated) AS estimated FROM entries WHERE connection_id = $1", [id])).map((r) => [r.seconds, r.units, r.estimated])[0];
      await look(wanikani, id);
      await keepTime(id, { item: "1", answers: 2, at: now, ms: 9000 });
      statistics = [[1, 7], [2, 5]];
      await look(wanikani, id);
      assert.deepEqual(await logged(), [9, 2, false]);

      // WaniKani has not said a word of the second one yet. A lesson takes time and is no answer.
      await keepTime(id, { item: "2", answers: 2, at: now, ms: 4000 });
      await keepTime(id, { item: "8", answers: 0, at: now, ms: 7000 });
      await look(wanikani, id);
      assert.deepEqual(await logged(), [9 + 4 + 7, 2, false]);
      assert.deepEqual((await keptTimes(id)).map((t) => [t.item, t.ms]), [["2", 0]]);
      // Then it does, with three answers more that were given on its own site.
      statistics = [[1, 8], [2, 9]];
      await look(wanikani, id);
      assert.deepEqual(await logged(), [20 + 3 * 5, 2 + 5, true]);
      assert.deepEqual(await keptTimes(id), []);
    } finally { restore(); }
  });

  it("keeps an answer that was given while the app was being asked", async () => {
    const id = await connect("wanikani", {}), answer = (item: string) => ({ item, answers: 1, at: 1, ms: 1000 });
    await keepTime(id, answer("1"));
    await keepTime(id, answer("2"));
    const { length } = await keptTimes(id);
    await keepTime(id, answer("3"));
    await dropTimes(pool(), id, { read: length, left: [{ ...answer("2"), ms: 0 }] });
    assert.deepEqual((await keptTimes(id)).map((t) => [t.item, t.ms]), [["2", 0], ["3", 1000]]);
  });
});
