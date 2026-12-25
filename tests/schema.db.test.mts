import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import net from "node:net";
import { after, before, describe, it } from "node:test";
import { available, finish } from "./helpers.mts";

// Postgres is reached through this, so a test can take it away without stopping it for everybody else.
const real = new URL(process.env.DATABASE_URL!);
const lines = new Set<net.Socket>();
const between = net.createServer((near) => {
  const far = net.connect(Number(real.port), real.hostname);
  for (const [line, other] of [[near, far], [far, near]] as const) {
    lines.add(line);
    line.on("error", () => {}).on("close", () => { lines.delete(line); other.destroy(); }).pipe(other);
  }
});
await new Promise<void>((r) => between.listen(0, "127.0.0.1", r));
const { port } = between.address() as net.AddressInfo;
process.env.DATABASE_URL = Object.assign(new URL(real), { hostname: "127.0.0.1", port: String(port) }).href;

const { DatabaseUnavailable, pool, query, ready, transaction } = await import("../lib/db");
const { forgetTranscripts } = await import("../lib/connections");
const { NextRequest } = await import("next/server");
const { GET } = await import("../app/api/[[...route]]/route");

describe("the database", { skip: !available && "no Postgres on localhost:5433" }, () => {
  before(ready);
  after(() => finish(async () => { await pool().end(); between.close(); }));

  it("applies its schema without waiting for a dictionary that is being loaded", async () => {
    const [loading, starting] = await Promise.all([pool().connect(), pool().connect()]);
    try {
      await loading.query("BEGIN");
      for (const table of ["dictionary_entries", "dictionary_terms", "dictionary_names", "wiktionary_words", "wiktionary_forms"]) await loading.query(`DELETE FROM ${table}`);
      await starting.query("SET lock_timeout = '3s'");
      await starting.query(await readFile("db/schema.sql", "utf8"));
    } finally {
      await loading.query("ROLLBACK");
      loading.release();
      starting.release(true);
    }
    const { rows } = await pool().query<{ n: number }>("SELECT count(*)::int AS n FROM pg_indexes WHERE indexname IN ('dictionary_terms_entry', 'wiktionary_words_key_idx', 'wiktionary_forms_word_idx')");
    assert.equal(rows[0]!.n, 3);
  });

  it("drops what was read from a media server along with its account, and nothing else", async () => {
    const [gone, stays] = await Promise.all(["Gone", "Stays"].map(async (name) => {
      const [user] = await query<{ id: string }>("INSERT INTO users (username, password_hash) VALUES ($1, 'x') RETURNING id", [name]);
      const [plex] = await query<{ id: string }>("INSERT INTO connections (user_id, type, name) VALUES ($1, 'plex', 'Plex') RETURNING id", [user!.id]);
      await query("INSERT INTO transcripts (media_key, language, automatic, lines) VALUES ($1, 'ja', false, '[]')", [`media:${plex!.id}:7:ja`]);
      return { user: user!.id, key: `media:${plex!.id}:7:ja` };
    }));
    await query("INSERT INTO transcripts (media_key, language, automatic, lines) VALUES ('youtube:abcdefghijk:ja', 'ja', false, '[]')");
    await query("DELETE FROM users WHERE id = $1", [gone!.user]);
    await forgetTranscripts();
    assert.deepEqual((await query<{ media_key: string }>("SELECT media_key FROM transcripts ORDER BY 1")).map((t) => t.media_key), [stays!.key, "youtube:abcdefghijk:ja"]);
  });

  it("says so when it went away after the start, and works again once it is back", async () => {
    const ask = () => GET(new NextRequest("http://localhost/api/health"), { params: Promise.resolve({ route: ["health"] }) });
    const health = async () => (await ask()).status;
    assert.equal(await health(), 200);
    assert.equal(typeof ((await (await ask()).json()) as { version: unknown }).version, "string", "open pages tell by it that Zuke was updated");
    const closed = new Promise((r) => between.close(r));
    lines.forEach((line) => line.destroy());
    await closed;
    while (pool().totalCount) await new Promise((r) => setTimeout(r, 5));
    await assert.rejects(query("SELECT 1"), DatabaseUnavailable);
    await assert.rejects(transaction((db) => db.query("SELECT 1")), DatabaseUnavailable);
    assert.equal(await health(), 503);
    await new Promise<void>((r) => between.listen(port, "127.0.0.1", r));
    assert.deepEqual(await query("SELECT 1 AS n"), [{ n: 1 }]);
    await assert.rejects(query("SELECT nothing"), (err) => !(err instanceof DatabaseUnavailable));
    assert.equal(await health(), 200);
    assert.equal(pool().idleCount, pool().totalCount);
  });
});
