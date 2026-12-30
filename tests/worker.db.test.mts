import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { available, finish, serve } from "./helpers.mts";

const { pool, query } = await import("../lib/db");
const auth = await import("../lib/auth");
const { encrypt } = await import("../lib/crypto");
const { updateConnection } = await import("../lib/connections");

const root = fileURLToPath(new URL("..", import.meta.url));
const until = async (what: string, test: () => boolean | Promise<boolean>) => {
  for (const limit = Date.now() + 20_000; !(await test()); await new Promise((r) => setTimeout(r, 100))) assert.ok(Date.now() < limit, what);
};
/** Runs the real worker for as long as `work` takes. */
async function withWorker(work: () => Promise<void>) {
  const worker = spawn(process.execPath, ["--import", "tsx", "worker/index.ts"], { cwd: root, env: { ...process.env, DICTIONARY: "off" }, stdio: "ignore" });
  const gone = new Promise((r) => worker.once("exit", r));
  try {
    await work();
  } finally {
    worker.kill();
    await gone;
  }
}

describe("the worker", { skip: !available && "no Postgres on localhost:5433" }, () => {
  let user: string;
  before(async () => { user = await auth.createAccount({ username: "Worker", password: "a long password", languages: [{ language: "ja", goal_minutes: 60 }], timezone: "UTC" }); });
  after(() => finish(() => pool().end()));

  it("goes on looking at what plays while the past cannot be read, and after the clock is set back", async () => {
    let looks = 0, pages = 0, broken = true;
    const url = await serve((req, res) => {
      const path = req.url!.split("?")[0];
      const send = (data: unknown) => res.end(JSON.stringify({ MediaContainer: data }));
      if (path === "/status/sessions") { looks++; return send({}); }
      if (path === "/accounts") return send({ Account: [{ id: 1, name: "aki" }] });
      if (path === "/status/sessions/history/all") { pages++; res.statusCode = broken ? 500 : 200; return send({}); }
      return send({ machineIdentifier: "m" });
    });
    await query("INSERT INTO connections (user_id, type, name, config, secret, allow_private) VALUES ($1, 'plex', 'Plex', $2, $3, true)", [user, JSON.stringify({ url, account: "aki", history: "all" }), encrypt("k")]);
    const connection = async () => (await query<{ last_error: string | null; done: boolean | null }>("SELECT last_error, (state->'history'->>'done')::boolean AS done FROM connections"))[0]!;
    /** Moves the last look, instead of waiting for the next one to come due. */
    const lookAgain = async (when: string, problem: string) => {
      const before = looks;
      await query(`UPDATE connections SET last_polled_at = now() ${when}`);
      await until(problem, () => looks > before);
      await until("the look was not saved", async () => (await query("SELECT 1 FROM connections WHERE last_polled_at BETWEEN now() - interval '10 seconds' AND now()")).length === 1);
    };

    await withWorker(async () => {
      await until("the past was never asked for", async () => pages === 1 && (await connection()).last_error !== null);
      await lookAgain("- interval '16 seconds'", "it waited because of the past");
      assert.equal(pages, 1, "the past was asked for again at once");
      assert.notEqual((await connection()).last_error, null, "what is wrong was not shown");
      await lookAgain("+ interval '1 hour'", "it waited for the clock to catch up");

      // As saving on the Sources page does.
      broken = false;
      await query("UPDATE connections SET last_polled_at = NULL, last_error = NULL");
      await until("the past was not asked for again", async () => (await connection()).done === true);
      assert.equal((await connection()).last_error, null);
    });
  });

  it("leaves a playlist alone for as long as it was told to at the last look", async () => {
    await query("DELETE FROM connections");
    const folder = await mkdtemp(join(tmpdir(), "zuke-")), path = process.env.PATH;
    const list = (letter: string) => `PL${letter.repeat(16)}`;
    try {
      await writeFile(join(folder, "yt-dlp"), `#!/bin/sh\necho "$@" >> ${folder}/asked\necho '{"title": "List", "entries": []}'\n`, { mode: 0o755 });
      process.env.PATH = `${folder}:${path}`;
      for (const [letter, wait] of [["a", 1800], ["b", 800], ["c", null]] as const) {
        await query("INSERT INTO connections (user_id, type, name, config, state, last_polled_at) VALUES ($1, 'youtube-playlist', $2, $3, $4, now() - interval '15 minutes')", [user, letter, JSON.stringify({ url: `https://www.youtube.com/playlist?list=${list(letter)}` }), JSON.stringify(wait ? { wait } : {})]);
      }
      const asked = () => readFile(join(folder, "asked"), "utf8").catch(() => "");
      const looked = async () => (await query<{ name: string; wait: number }>("SELECT config->>'url' AS name, (state->>'wait')::int AS wait FROM connections WHERE last_ok_at IS NOT NULL ORDER BY 1"));
      await withWorker(async () => {
        await until("the ones that are due were not looked at", async () => (await looked()).length === 2);
        assert.ok((await looked()).every((c) => c.wait >= 2100));
        assert.ok(!(await asked()).includes(list("a")));
        await query("UPDATE connections SET last_polled_at = now() - interval '31 minutes' WHERE config->>'url' LIKE $1", [`%${list("a")}`]);
        await until("it was not looked at in the end", async () => (await looked()).length === 3);
        for (const letter of ["b", "c"]) assert.equal((await asked()).split(list(letter)).length, 2, "it was looked at twice");
      });
    } finally {
      process.env.PATH = path;
      await rm(folder, { recursive: true, force: true });
      await query("DELETE FROM connections");
    }
  });

  it("looks up what was watched while it was off, but not during a pause", async () => {
    await query("DELETE FROM connections");
    const minute = 60_000, now = Date.now(), at = (ago: number) => Math.floor((now - ago * minute) / 1000);
    const asked: string[] = [];
    const episode = (key: string, ago: number, language = "jpn") => ({ ratingKey: key, type: "episode", title: `Part ${key}`, grandparentTitle: "Away", grandparentRatingKey: "9", index: Number(key), parentIndex: 1, viewedAt: at(ago), duration: 24 * minute, Media: [{ Part: [{ Stream: [{ streamType: 2, languageCode: language, selected: true }] }] }] });
    // 1 was tracked as it played, 2 and 3 played while Zuke was off, 4 still plays, and 5 is in another language.
    const items = [episode("4", 2), episode("5", 30, "fra"), episode("3", 60), episode("2", 90), episode("1", 178)];
    const url = await serve((req, res) => {
      const [path, search] = req.url!.split("?") as [string, string];
      const send = (data: unknown) => res.end(JSON.stringify({ MediaContainer: data }));
      if (path === "/status/sessions") return send({ Metadata: [{ ...items[0], sessionKey: "s", viewOffset: 23 * minute, User: { title: "aki" }, Player: { state: "playing", machineIdentifier: "tv" }, Session: { id: "s" } }] });
      if (path === "/accounts") return send({ Account: [{ id: 1, name: "aki" }] });
      if (path === "/status/sessions/history/all") { asked.push(search); return send({ Metadata: items }); }
      const keys = /^\/library\/metadata\/([\d,]+)$/.exec(path!)?.[1]?.split(",");
      if (keys) return send({ Metadata: items.filter((i) => keys.includes(i.ratingKey)) });
      return send({ machineIdentifier: "m" });
    });
    const [connection] = await query<{ id: string }>("INSERT INTO connections (user_id, type, name, config, secret, allow_private, last_polled_at, last_ok_at) VALUES ($1, 'plex', 'Plex', $2, $3, true, now() - interval '3 hours', now() - interval '3 hours') RETURNING id", [user, JSON.stringify({ url, account: "aki" }), encrypt("k")]);
    await query("INSERT INTO entries (user_id, category, title, series, source, occurred_at, seconds, language, status, media_ref, external_id) VALUES ($1, 'watching', 'S1E1 Part 1', 'Away', 'plex', $2, 1380, 'ja', 'logged', '{\"plex\": \"1\"}', 'live')", [user, new Date(now - 202 * minute)]);
    const caughtUp = async () => (await query("SELECT 1 FROM connections WHERE id = $1 AND last_ok_at > now() - interval '1 minute' AND NOT state ? 'missed'", [connection!.id])).length === 1;
    const logged = () => query<{ ref: string; status: string }>("SELECT media_ref->>'plex' AS ref, status FROM entries WHERE user_id = $1 ORDER BY occurred_at", [user]);

    await withWorker(async () => {
      await until("it was never caught up", async () => asked.length > 0 && (await caughtUp()));
      assert.deepEqual((await logged()).map((e) => `${e.ref} ${e.status}`), ["1 logged", "2 logged", "3 logged", "5 skipped"]);
      const window = new URLSearchParams(asked[0]);
      assert.ok(Math.abs(Number(window.get("viewedAt>")) - at(180)) < 60 && Math.abs(Number(window.get("viewedAt<")) - at(0)) < 60, asked[0]);

      // Goes on from a pause as if nothing had been.
      const actor = { id: user, is_admin: true } as Parameters<typeof updateConnection>[0];
      await updateConnection(actor, connection!.id, { enabled: false });
      await query("UPDATE connections SET last_polled_at = now() - interval '3 hours', last_ok_at = now() - interval '3 hours'");
      await updateConnection(actor, connection!.id, { enabled: true });
      await until("it did not go on", caughtUp);
    });
    assert.equal(asked.length, 1, "the pause was looked up too");
  });
});
