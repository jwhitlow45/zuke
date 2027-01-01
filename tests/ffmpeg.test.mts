import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { test } from "node:test";
import { runFfmpeg } from "../lib/ffmpeg";

test("ffmpeg ends when its time is over or nobody waits for it, also in the middle of something", async (t) => {
  const folder = await mkdtemp(join(tmpdir(), "zuke-ffmpeg-")), had = process.env.PATH;
  t.after(async () => { process.env.PATH = had; await rm(folder, { recursive: true }); });
  // Takes no notice of being asked to end.
  await writeFile(join(folder, "ffmpeg"), "#!/bin/sh\ntrap '' TERM\nexec sleep 6\n", { mode: 0o755 });
  process.env.PATH = `${folder}${delimiter}${had}`;
  const began = Date.now();
  await Promise.all([
    assert.rejects(runFfmpeg([], { timeout: 100 }), (err: { killed?: boolean }) => err.killed === true),
    assert.rejects(runFfmpeg([], { signal: AbortSignal.timeout(100) })),
  ]);
  assert.ok(Date.now() - began < 3000);
});
