import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { after, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { available, finish, serve } from "./helpers.mts";

const { pool, query } = await import("../lib/db");
const auth = await import("../lib/auth");
const { encrypt } = await import("../lib/crypto");

describe("the worker", { skip: !available && "no Postgres on localhost:5433" }, () => {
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
    const user = await auth.createAccount({ username: "Worker", password: "a long password", languages: [{ language: "ja", goal_minutes: 60 }], timezone: "UTC" });
    await query("INSERT INTO connections (user_id, type, name, config, secret, allow_private) VALUES ($1, 'plex', 'Plex', $2, $3, true)", [user, JSON.stringify({ url, account: "aki", history: "all" }), encrypt("k")]);
    const connection = async () => (await query<{ last_error: string | null; done: boolean | null }>("SELECT last_error, (state->'history'->>'done')::boolean AS done FROM connections"))[0]!;
    const until = async (what: string, test: () => boolean | Promise<boolean>) => {
      for (const limit = Date.now() + 20_000; !(await test()); await new Promise((r) => setTimeout(r, 100))) assert.ok(Date.now() < limit, what);
    };
    /** Moves the last look, instead of waiting for the next one to come due. */
    const lookAgain = async (when: string, problem: string) => {
      const before = looks;
      await query(`UPDATE connections SET last_polled_at = now() ${when}`);
      await until(problem, () => looks > before);
      await until("the look was not saved", async () => (await query("SELECT 1 FROM connections WHERE last_polled_at BETWEEN now() - interval '10 seconds' AND now()")).length === 1);
    };

    const root = fileURLToPath(new URL("..", import.meta.url));
    const worker = spawn(process.execPath, ["--import", "tsx", "worker/index.ts"], { cwd: root, env: { ...process.env, DICTIONARY: "off" }, stdio: "ignore" });
    try {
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
    } finally {
      worker.kill();
      await new Promise((r) => worker.once("exit", r));
    }
  });
});
