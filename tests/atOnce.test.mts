import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { test } from "node:test";
import { atOnce } from "../lib/atOnce";
import { keepRecording } from "../lib/clips";
import { ytDlp } from "../lib/youtube";

test("the rest waits in the order it came, also behind something that fails", async () => {
  const place = atOnce(2), began: number[] = [];
  let running = 0, most = 0;
  const all = Array.from({ length: 6 }, (_, i) => place(async () => {
    began.push(i);
    most = Math.max(most, ++running);
    await new Promise((done) => setTimeout(done, 5));
    running--;
    if (i % 2) throw new Error("no");
    return i;
  }));
  assert.deepEqual((await Promise.allSettled(all)).map((r) => r.status === "fulfilled"), [true, false, true, false, true, false]);
  assert.deepEqual([began, most, await place(async () => "after")], [[0, 1, 2, 3, 4, 5], 2, "after"]);
});

test("many words and links at once start only a few programs", async (t) => {
  const folder = await mkdtemp(join(tmpdir(), "zuke-programs-")), log = join(folder, "log"), had = process.env.PATH;
  t.after(async () => { process.env.PATH = had; await rm(folder, { recursive: true }); });
  for (const name of ["ffmpeg", "yt-dlp"]) await writeFile(join(folder, name), `#!/bin/sh\necho + >> '${log}'\nsleep 0.1\necho - >> '${log}'\n`, { mode: 0o755 });
  process.env.PATH = `${folder}${delimiter}${had}`;
  const most = async (work: () => Promise<unknown>) => {
    await writeFile(log, "");
    await Promise.all(Array.from({ length: 12 }, work));
    let running = 0;
    return Math.max(...(await readFile(log, "utf8")).trim().split("\n").map((line) => (running += line === "+" ? 1 : -1)));
  };
  assert.ok((await most(() => ytDlp(["--version"]))) <= 4);
  assert.ok((await most(() => keepRecording("nobody's", "UklGRg=="))) <= 2);
});
