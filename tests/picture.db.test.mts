import assert from "node:assert/strict";
import { after, before, it } from "node:test";
import { ask } from "./ask.mts";
import { available, finish, person } from "./helpers.mts";
import { fixture, withoutFfmpeg, withoutThread } from "./programs.mts";

const { startVerifiedSession } = await import("../lib/auth");

const row = fixture("row.jpg");

let ada = "";
before(async () => { if (available) ada = await startVerifiedSession(await person("ada"), "test"); });
after(finish);

it("a picture is only read for somebody who is signed in, and not for another site", { skip: !available }, async () => {
  assert.equal((await ask("POST", "picture", null, row)).status, 401);
  for (const address of ["picture", "vocabulary", "vocabulary/saved"]) assert.equal((await ask("POST", address, ada, address === "picture" ? row : { lines: ["猫"] }, "https://elsewhere.test")).status, 403);
});

it("what is no picture a page sends is refused", { skip: !available || withoutThread }, async () => {
  for (const bytes of [Buffer.from("no picture at all, only a line of text"), Buffer.concat([row, Buffer.alloc(8 * 1024 * 1024)])]) assert.equal((await ask("POST", "picture", ada, bytes)).status, 400);
});

it("what a picture says is taken as a list of lines, up to as much as two can hold", { skip: !available }, async () => {
  for (const lines of [undefined, "猫", [1], Array(401).fill("猫"), ["猫".repeat(30_401)]]) for (const address of ["vocabulary", "vocabulary/saved"]) assert.equal((await ask("POST", address, ada, { lines })).status, 400);
  // Two pages of a manga side by side.
  const full = { lines: Array(400).fill("猫".repeat(75)) };
  assert.deepEqual([(await ask("POST", "vocabulary", ada, full)).json, (await ask("POST", "vocabulary/saved", ada, full)).json], [{ words: null }, { places: null }], "there is no dictionary here");
});

it("the text in a picture comes back with its places", { skip: !available || withoutThread || withoutFfmpeg }, async () => {
  const { status, json } = await ask("POST", "picture", ada, row);
  assert.equal(status, 200);
  assert.deepEqual(json.rows.map((r: { text: string; ends: number[] }) => [r.text, r.ends.length]), [["駅前の喫茶店で待っています", 13]]);
});
