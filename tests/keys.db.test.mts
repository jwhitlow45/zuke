import assert from "node:assert/strict";
import { AsyncLocalStorage } from "node:async_hooks";
import { after, before, describe, it } from "node:test";
import { available, finish } from "./helpers.mts";

const { pool, query, ready } = await import("../lib/db");
const auth = await import("../lib/auth");
const { EXTENSION_TOKEN } = await import("../lib/extension");
// Next's server sets this up as it starts.
Object.assign(globalThis, { AsyncLocalStorage });
const { NextRequest } = await import("next/server");
const route = await import("../app/api/[[...route]]/route");
const { workAsyncStorage } = await import("next/dist/server/app-render/work-async-storage.external.js");
const { workUnitAsyncStorage } = await import("next/dist/server/app-render/work-unit-async-storage.external.js");

/** Asks with a key, as a program does, and gives the status. Nothing runs after the answer. */
async function ask(method: "GET" | "POST" | "DELETE", address: string, key: string, body?: object) {
  const req = new NextRequest(`http://zuke.test/api/${address}`, { method, headers: { host: "zuke.test", authorization: `Bearer ${key}`, "content-type": "application/json" }, body: body && JSON.stringify(body) });
  const store = { type: "request", phase: "render", cookies: req.cookies, headers: req.headers };
  const params = Promise.resolve({ route: address.split("?")[0]!.split("/") });
  return (await workAsyncStorage.run({ route: "/api", afterContext: { after() {} } } as never, () => workUnitAsyncStorage.run(store as never, () => route[method](req, { params })))).status;
}

describe("keys", { skip: !available && "no Postgres on localhost:5433" }, () => {
  let phone: string, extension: string, word: string;
  before(async () => {
    await ready();
    const ada = await auth.createAccount({ username: "Ada", password: "a long password", languages: [{ language: "ja", goal_minutes: 60 }], timezone: "UTC" });
    [phone, extension] = [await auth.createApiToken(ada, "iPhone shortcut"), await auth.createApiToken(ada, EXTENSION_TOKEN)];
    word = (await query<{ id: string }>("INSERT INTO saved_words (user_id, language, word) VALUES ($1, 'ja', '猫') RETURNING id", [ada]))[0]!.id;
  });
  after(() => finish(() => pool().end()));

  it("lets every key log", async () => {
    for (const key of [phone, extension]) assert.equal(await ask("POST", "ingest", key, { title: "Something", seconds: 60, category: "watching", language: "ja" }), 201);
  });

  it("leaves saved words to the key of the browser extension", async () => {
    assert.deepEqual([await ask("GET", "word-decks?language=ja", phone), await ask("DELETE", `words/${word}`, phone)], [401, 403]);
    assert.equal((await query("SELECT 1 FROM saved_words")).length, 1);
    assert.deepEqual([await ask("GET", "word-decks?language=ja", extension), await ask("DELETE", `words/${word}`, extension)], [200, 200]);
  });
});
