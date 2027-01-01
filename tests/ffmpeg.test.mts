import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { test } from "node:test";
import { runFfmpeg } from "../lib/ffmpeg";

test("ffmpeg has ended when its time is over or nobody waits for it, also in the middle of something", { timeout: 15_000 }, async (t) => {
  const folder = await mkdtemp(join(tmpdir(), "zuke-ffmpeg-")), began = join(folder, "began"), had = process.env.PATH;
  t.after(async () => { process.env.PATH = had; await rm(folder, { recursive: true }); });
  // Takes no notice of being asked to end.
  await writeFile(join(folder, "ffmpeg"), `#!/bin/sh\ntrap '' TERM\necho $$ >> '${began}'\nexec sleep 20\n`, { mode: 0o755 });
  process.env.PATH = `${folder}${delimiter}${had}`;
  const leaves = new AbortController(), ends = [runFfmpeg([], { timeout: 1000 }), runFfmpeg([], { signal: leaves.signal })], ended = ends.map((e) => assert.rejects(e, (err: { killed?: boolean }) => err.killed === true));
  const numbers = async () => (await readFile(began, "utf8").catch(() => "")).split("\n").filter(Boolean).map(Number);
  while ((await numbers()).length < ends.length) await new Promise((resolve) => setTimeout(resolve, 5));
  leaves.abort();
  await Promise.all(ended);
  for (const number of await numbers()) assert.throws(() => process.kill(number, 0), /ESRCH/);
  // Nobody waited for this one from the start.
  await assert.rejects(runFfmpeg([], { signal: leaves.signal }));
});
