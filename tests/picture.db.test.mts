import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { after, before, it } from "node:test";
import { ask } from "./ask.mts";
import { available, finish, person } from "./helpers.mts";

const { startVerifiedSession } = await import("../lib/auth");

const row = readFileSync(path.join(import.meta.dirname, "fixtures/row.jpg"));
const built = existsSync(path.join(process.cwd(), "dist/ocr/thread.mjs")), hasFfmpeg = !spawnSync("ffmpeg", ["-version"]).error;

let ada = "";
before(async () => { if (available) ada = await startVerifiedSession(await person("ada"), "test"); });
after(finish);

it("a picture is only read for somebody who is signed in", { skip: !available }, async () => {
  assert.equal((await ask("POST", "picture", null, row)).status, 401);
});

it("what is no picture a page sends is refused", { skip: !available || !built }, async () => {
  for (const bytes of [Buffer.from("no picture at all, only a line of text"), Buffer.concat([row, Buffer.alloc(8 * 1024 * 1024)])]) assert.equal((await ask("POST", "picture", ada, bytes)).status, 400);
});

it("what a picture says is taken as a list of lines, up to as much as one can hold", { skip: !available }, async () => {
  for (const lines of [undefined, "猫", [1], Array(201).fill("猫"), ["猫".repeat(20_001)]]) for (const address of ["vocabulary", "vocabulary/saved"]) assert.equal((await ask("POST", address, ada, { lines })).status, 400);
  const full = { lines: Array(200).fill("猫".repeat(100)) };
  assert.deepEqual([(await ask("POST", "vocabulary", ada, full)).json, (await ask("POST", "vocabulary/saved", ada, full)).json], [{ words: null }, { places: null }], "there is no dictionary here");
});

it("the text in a picture comes back with its places", { skip: !available || !built || !hasFfmpeg }, async () => {
  const { status, json } = await ask("POST", "picture", ada, row);
  assert.equal(status, 200);
  assert.deepEqual(json.rows.map((r: { text: string; ends: number[] }) => [r.text, r.ends.length]), [["駅前の喫茶店で待っています", 13]]);
});
