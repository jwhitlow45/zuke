import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { available, finish, serve } from "./helpers.mts";

const { pool, query, ready } = await import("../lib/db");
const auth = await import("../lib/auth");

describe("bringing in a history from YouTube", { skip: !available && "no Postgres on localhost:5433" }, () => {
  let userId = "", folder = "";
  const asked: string[] = [];
  let worker: ReturnType<typeof spawn>;

  before(async () => {
    await ready();
    userId = await auth.createAccount({ username: "Importer", password: "a long password", languages: [{ language: "ja", goal_minutes: 60 }], timezone: "UTC" });
    folder = await mkdtemp(join(tmpdir(), "zuke-"));
    const youtube = await serve((req, res) => {
      asked.push(new URL(req.url!, "http://x").searchParams.get("v")!);
      res.statusCode = 429;
      res.end();
    });
    // The worker is a process of its own, so YouTube is replaced from the inside.
    const standIn = join(folder, "youtube.mjs");
    await writeFile(standIn, `const real = fetch; globalThis.fetch = (url, init) => { const { pathname, search } = new URL(url); return real(${JSON.stringify(youtube)} + pathname + search, init); };`);
    await query("INSERT INTO import_items (user_id, url, title, occurred_at, attempts) SELECT $1, 'https://www.youtube.com/watch?v=import0000' || n, 'x', now(), 2 FROM generate_series(1, 2) n", [userId]);
    worker = spawn(process.execPath, ["--import", "tsx", "--import", standIn, "worker/index.ts"], { env: { ...process.env, DICTIONARY: "off", YOUTUBE_API_KEY: "" }, stdio: "ignore" });
  });
  after(async () => {
    worker.kill();
    await rm(folder, { recursive: true, force: true });
    await finish(() => pool().end());
  });

  it("keeps an import waiting while YouTube refuses to answer, however many tries that takes", async () => {
    const waiting = () => query<{ attempts: number; error: string | null; later: boolean }>("SELECT attempts, error, retry_at > now() AS later FROM import_items ORDER BY id");
    for (let i = 0; i < 200 && !(await waiting())[0]?.later; i++) await new Promise((r) => setTimeout(r, 50));
    // Long enough for the worker to turn to the second one.
    await new Promise((r) => setTimeout(r, 3500));
    assert.deepEqual(await waiting(), [{ attempts: 2, error: null, later: true }, { attempts: 2, error: null, later: false }]);
    assert.deepEqual(asked, ["import00001"], "asking for the others would only make YouTube refuse for longer");
  });
});
