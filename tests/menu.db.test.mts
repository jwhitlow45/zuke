import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it } from "node:test";
import { TAB_BODY, TAB_ICON } from "../components/tabIcon.ts";
import { available, body, finish, serve } from "./helpers.mts";

const { one, pool, query, ready } = await import("../lib/db");
const auth = await import("../lib/auth");
const { createConnection } = await import("../lib/connections");
const { askDue, askDueSoon, dueCount, dueDecks, keepDeckDue, keepDue } = await import("../lib/dueCounts");
const { todayShare } = await import("../lib/goals");
const { setLayout } = await import("../lib/layouts");

describe("what the menu shows on its tabs", { skip: !available && "no Postgres on localhost:5433" }, () => {
  let me = "", id = "", token = "";
  const asked: string[] = [];
  const deck = (id: string, name: string, review: number) => ({ id, name, new: 0, learning: 0, review });
  const person = async () => (await auth.userForApiToken(token))!;
  const connection = async () => (await one<Parameters<typeof askDue>[0] & { last_polled_at: Date | null }>("SELECT * FROM connections WHERE id::text = $1", [id]))!;
  const shows = (order: string[], more: object = {}) => query("UPDATE users SET bar = $2 WHERE id = $1", [me, JSON.stringify({ order, ...more })]);
  before(async () => {
    await ready();
    me = await auth.createAccount({ username: "Me", password: "a long password", languages: [{ language: "ja", goal_minutes: 60 }], timezone: "UTC" });
    token = await auth.createApiToken(me, "Test");
  });
  beforeEach(async () => {
    await query("DELETE FROM connections");
    await query("DELETE FROM entries");
    asked.length = 0;
    const url = await serve(async (req, res) => {
      const { action } = JSON.parse(await body(req));
      asked.push(action);
      const stats = { "2": { deck_id: 2, name: "Core", new_count: 1, learn_count: 0, review_count: 4 }, "3": { deck_id: 3, name: "Nouns", new_count: 0, learn_count: 0, review_count: 3 }, "4": { deck_id: 4, name: "Zuke", new_count: 0, learn_count: 2, review_count: 0 }, "5": { deck_id: 5, name: "Done", new_count: 0, learn_count: 0, review_count: 0 } };
      res.end(JSON.stringify({ result: action === "deckNamesAndIds" ? { Core: 2, "Core::Nouns": 3, Zuke: 4, Done: 5 } : action === "getDeckStats" ? stats : [], error: null }));
    });
    id = await createConnection(await person(), { type: "anki", config: { url, decks: { Core: "ja" } }, secret: "a key" });
    asked.length = 0;
  });
  after(() => finish(() => pool().end()));

  it("asks an app only for a menu that has the number, and never has it sync", async () => {
    await askDue(await connection());
    assert.equal(asked.length, 0, "no tab for cards");
    await shows(["library", "cards", "settings"], { due: false });
    await askDue(await connection());
    assert.equal(asked.length, 0, "turned off");
    await shows(["library", "cards", "settings"]);
    await askDue(await connection());
    assert.ok(asked.length > 0 && !asked.includes("sync"));
    // A deck counts the ones inside it, and so do the numbers of Anki.
    assert.equal(await dueCount(me), 7);
    assert.deepEqual((await dueDecks(me, 3)).map((d) => [d.id, d.name, d.count]), [["2", "Core", 5], ["4", "Zuke", 2]]);
  });

  it("goes down with each answer, in the decks around it too, and up again when one is taken back", async () => {
    await keepDue(id, [deck("2", "Core", 5), deck("3", "Core::Nouns", 3), deck("4", "Zuke", 1)]);
    const counts = async () => [await dueCount(me), ...(await dueDecks(me, 5)).map((d) => d.count)];
    assert.deepEqual(await counts(), [6, 5, 1]);
    await keepDeckDue(id, { id: "3", name: "Core::Nouns" }, 2);
    assert.deepEqual(await counts(), [5, 4, 1]);
    await keepDeckDue(id, { id: "4", name: "Zuke" }, 0);
    assert.deepEqual(await counts(), [4, 4]);
    await keepDeckDue(id, { id: "4", name: "Zuke" }, 1);
    assert.deepEqual(await counts(), [5, 4, 1]);
  });

  it("counts only decks that are on Flashcards", async () => {
    await keepDue(id, [deck("2", "Core", 5), deck("3", "Core::Nouns", 3), deck("4", "Zuke", 1)]);
    const off = async (layout: object | null) => { await setLayout(me, "decks", layout && { groups: [], ...layout }); return [await dueCount(me), ...(await dueDecks(me, 5)).map((d) => d.name)]; };
    assert.deepEqual(await off({ off: [`${id}/4`] }), [5, "Core"]);
    // The deck around it still brings its cards along.
    assert.deepEqual(await off({ off: [`${id}/3`] }), [6, "Core", "Zuke"]);
    assert.deepEqual(await off({ off: [`${id}/2`] }), [1, "Zuke"], "and the one inside it goes with it");
    assert.deepEqual(await off({ groups: [{ id: "made:1", name: "Mine", decks: [`${id}/3`] }], off: [`${id}/2`] }), [4, "Core::Nouns", "Zuke"]);
    assert.deepEqual(await off({ fresh: { [id]: "off" } }), [0]);
    assert.deepEqual(await off(null), [6, "Core", "Zuke"]);
    await assert.rejects(setLayout(me, "decks", []), /not how/);
  });

  it("forgets a number from long ago, and asks for one soon after its tab was added", async () => {
    await keepDue(id, [deck("2", "Core", 5)]);
    await query("UPDATE connections SET state = jsonb_set(state, '{due,at}', to_jsonb((now() - interval '13 hours')::text)), last_polled_at = now()");
    assert.deepEqual([await dueCount(me), await dueDecks(me, 5)], [0, []]);
    await askDueSoon(me);
    assert.notEqual((await connection()).last_polled_at, null, "one that was asked before waits for its turn");
    await query("UPDATE connections SET state = state - 'due'");
    await askDueSoon(me);
    assert.equal((await connection()).last_polled_at, null);
  });

  it("says how much of today's goal is done, and no more than all of it", async () => {
    const log = (minutes: number) => query("INSERT INTO entries (user_id, language, category, title, seconds, occurred_at, source) VALUES ($1, 'ja', 'watching', 'x', $2, now(), 'manual')", [me, minutes * 60]);
    assert.equal(await todayShare(await person()), 0);
    await log(15);
    assert.equal(await todayShare(await person()), 0.25);
    await log(90);
    assert.equal(await todayShare(await person()), 1);
  });
});

describe("the icon of today", () => {
  it("has the line that makes way for the level, and fills between two heights on its canvas", () => {
    for (const [name, { from, to, line }] of Object.entries(TAB_BODY)) {
      assert.ok(from >= 0 && from < to && to <= 24, name);
      if (line) assert.ok(TAB_ICON[name as keyof typeof TAB_ICON].includes(line), name);
    }
  });
});
