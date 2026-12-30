import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { available, finish } from "./helpers.mts";
import { ask } from "./ask.mts";

const { pool, query, ready } = await import("../lib/db");
const auth = await import("../lib/auth");
const { EXTENSION_TOKEN } = await import("../lib/extension");

describe("keys", { skip: !available && "no Postgres on localhost:5433" }, () => {
  let phone: string, extension: string, word: string, session: string;
  before(async () => {
    await ready();
    const ada = await auth.createAccount({ username: "Ada", password: "a long password", languages: [{ language: "ja", goal_minutes: 60 }], timezone: "UTC" });
    [phone, extension] = [await auth.createApiToken(ada, "iPhone shortcut"), await auth.createApiToken(ada, EXTENSION_TOKEN)];
    word = (await query<{ id: string }>("INSERT INTO saved_words (user_id, language, word) VALUES ($1, 'ja', '猫') RETURNING id", [ada]))[0]!.id;
    session = await auth.startVerifiedSession(ada, "");
  });
  after(() => finish(() => pool().end()));

  it("lets every key log", async () => {
    for (const key of [phone, extension]) assert.equal((await ask("POST", "ingest", { key }, { title: "Something", seconds: 60, category: "watching", language: "ja" })).status, 201);
  });

  it("leaves saved words to the key of the browser extension", async () => {
    assert.deepEqual([(await ask("GET", "word-decks?language=ja", { key: phone })).status, (await ask("DELETE", `words/${word}`, { key: phone })).status], [401, 403]);
    assert.equal((await query("SELECT 1 FROM saved_words")).length, 1);
    assert.deepEqual([(await ask("GET", "word-decks?language=ja", { key: extension })).status, (await ask("DELETE", `words/${word}`, { key: extension })).status], [200, 200]);
  });

  it("says which key a new one is, so that revoking another leaves it shown", async () => {
    const { status, json } = await ask("POST", "tokens", session, { name: "Home server" });
    assert.deepEqual([status, (await query("SELECT name FROM api_tokens WHERE id = $1", [json.id]))[0]], [201, { name: "Home server" }]);
    assert.equal((await ask("DELETE", `tokens/${json.id}`, session)).status, 200);
    assert.equal(await auth.userForApiToken(json.token), null);
  });
});
