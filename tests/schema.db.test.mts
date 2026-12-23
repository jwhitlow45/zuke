import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { after, before, describe, it } from "node:test";
import { available, finish } from "./helpers.mts";

const { pool, ready } = await import("../lib/db");

describe("applying the schema", { skip: !available && "no Postgres on localhost:5433" }, () => {
  before(ready);
  after(() => finish(() => pool().end()));

  it("does not wait for a dictionary that is being loaded", async () => {
    const [loading, starting] = await Promise.all([pool().connect(), pool().connect()]);
    try {
      await loading.query("BEGIN");
      for (const table of ["dictionary_entries", "dictionary_terms", "wiktionary_words", "wiktionary_forms"]) await loading.query(`DELETE FROM ${table}`);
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
});
