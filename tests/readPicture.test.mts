import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, describe, it } from "node:test";
import { InvalidInput } from "../lib/entries";
import { LARGEST_PICTURE } from "../lib/pictureText";
import { NoPlace, pictureReader, unpackJpeg } from "../lib/readPicture";
import { fixture, thread, withoutFfmpeg, withoutThread } from "./programs.mts";

const folder = mkdtempSync(path.join(tmpdir(), "zuke-ocr-"));
after(() => rmSync(folder, { recursive: true, force: true }));

/** A thread that does what the first byte of a picture says: reads it after so many hundredths of a second, never answers, or falls over. It says how many it has read. */
const program = path.join(folder, "thread.mjs");
const NEVER = 254, FALLS = 255;
writeFileSync(program, `
  import { parentPort } from "node:worker_threads";
  let read = 0;
  parentPort.on("message", ({ data, width, height }) => {
    if (data[0] === ${FALLS}) throw new Error("fell over");
    if (data[0] !== ${NEVER}) setTimeout(() => parentPort.postMessage([[{ text: "読" + ++read, from: [width / 4, height / 2], along: [width / 2, 0], across: [0, height / 4], ends: [1 / 3, 1], upright: false }]]), data[0] * 10);
  });
`);
const unpack = async (jpeg: Buffer) => ({ width: 40, height: 20, data: new Uint8Array(jpeg) });
const reader = (more: { patience?: number; rest?: number } = {}) => {
  const read = pictureReader({ program, unpack, patience: 5000, rest: 5000, ...more });
  return (who: string, does: number, gone = new AbortController().signal) => read(who, gone, async () => Buffer.from([does]));
};
const texts = async (asked: Promise<{ text: string }[]>) => (await asked).map((r) => r.text).join();

describe("reading pictures one after another", () => {
  it("gives places as shares of the picture", async () => {
    assert.deepEqual(await reader()("ada", 0), [{ text: "読1", block: 0, from: [0.25, 0.5], along: [0.5, 0], across: [0, 0.25], ends: [0.33333, 1] }]);
  });

  it("reads them in the order they came, each for whoever sent it", async () => {
    const read = reader(), done: string[] = [];
    const say = (who: string) => (rows: { text: string }[]) => { done.push(`${who} ${rows[0]!.text}`); };
    await Promise.all([read("ada", 10).then(say("ada")), read("bo", 0).then(say("bo")), read("ada", 0).then(say("ada"))]);
    assert.deepEqual(done, ["ada 読1", "bo 読2", "ada 読3"]);
  });

  it("has two places for one person and eight in all, and asks for no upload without one", async () => {
    const read = reader(), going = [read("ada", 5), read("ada", 0)];
    await assert.rejects(read("ada", 0), NoPlace);
    for (const who of ["bo", "cy", "di"]) going.push(read(who, 0), read(who, 0));
    await assert.rejects(read("eve", 0), NoPlace);
    let asked = false;
    await assert.rejects(pictureReader({ program: path.join(folder, "missing.mjs"), unpack, patience: 1, rest: 1 })("ada", new AbortController().signal, async () => { asked = true; return Buffer.alloc(1); }), InvalidInput);
    assert.equal(asked, false);
    assert.equal((await Promise.all(going)).length, 8);
    assert.equal(await texts(read("ada", 0)), "読9");
  });

  it("gives a person their place back at once when a picture is closed, and reads none that nobody waits for", async () => {
    const read = reader(), first = new AbortController(), second = new AbortController();
    const [closed, left] = [read("ada", 20, first.signal), read("ada", 0, second.signal)];
    await new Promise((resolve) => setTimeout(resolve, 60));
    first.abort();
    second.abort();
    await assert.rejects(closed, InvalidInput);
    await assert.rejects(left, InvalidInput);
    // The first is still being read, the second never was.
    assert.deepEqual(await Promise.all([texts(read("ada", 0)), texts(read("ada", 0))]), ["読2", "読3"]);
  });

  it("leaves room for others however many somebody opens and closes while one is read", async () => {
    const read = reader(), slow = read("ada", 20);
    for (let i = 0; i < 9; i++) {
      const closes = new AbortController(), closed = read("ada", 0, closes.signal);
      closes.abort();
      await assert.rejects(closed, InvalidInput);
    }
    const others = ["bo", "cy", "di"].flatMap((who) => [read(who, 0), read(who, 0)]);
    assert.deepEqual([await texts(slow), (await Promise.all(others)).length], ["読1", 6]);
  });

  it("gives up after a while, on the one that is read and on those that wait, and reads the next one", async () => {
    const read = reader({ patience: 1500 }), began = Date.now();
    const both = await Promise.allSettled([read("ada", NEVER), read("bo", 0)]);
    assert.deepEqual(both.map((r) => r.status === "rejected" && (r.reason as Error).message), ["Reading the picture took too long.", "Reading the picture took too long."]);
    assert.ok(Date.now() - began < 3000);
    assert.equal(await texts(read("ada", 0)), "読1");
  });

  it("ends an upload that takes too long, and gives its place to the next", async () => {
    let ended = false;
    // Long enough for a busy machine to start a thread.
    const read = pictureReader({ program, unpack, patience: 1500, rest: 5000 }), here = new AbortController().signal;
    await assert.rejects(read("ada", here, (over) => new Promise((_, stop) => over.addEventListener("abort", () => { ended = true; stop(new Error("stopped")); }))), /too long/);
    assert.ok(ended);
    assert.equal(await texts(read("ada", here, async () => Buffer.from([0]))), "読1");
  });

  it("ends the unpacking of a picture that is closed, and never hands it to the thread", async () => {
    const told: unknown[] = [], closes = new AbortController();
    const slow = async (jpeg: Buffer, over: AbortSignal) => {
      if (jpeg[0] === 1) await new Promise<void>((done) => over.addEventListener("abort", () => { told.push("over"); done(); }, { once: true }));
      return unpack(jpeg);
    };
    const read = pictureReader({ program, unpack: slow, patience: 5000, rest: 5000 }), closed = read("ada", closes.signal, async () => Buffer.from([1]));
    await new Promise((resolve) => setTimeout(resolve, 20));
    closes.abort();
    await assert.rejects(closed, InvalidInput);
    // The first one the thread reads is this.
    assert.equal(await texts(read("bo", new AbortController().signal, async () => Buffer.from([0]))), "読1");
    assert.deepEqual(told, ["over"]);
  });

  it("goes on after the thread fell over", async () => {
    const read = reader();
    await assert.rejects(read("ada", FALLS), /fell over/);
    assert.equal(await texts(read("ada", 0)), "読1");
  });

  it("ends the thread once nothing came for a while, and not before", async () => {
    const read = reader({ rest: 200 });
    assert.equal(await texts(read("ada", 0)), "読1");
    await new Promise((resolve) => setTimeout(resolve, 50));
    assert.equal(await texts(read("ada", 0)), "読2");
    await new Promise((resolve) => setTimeout(resolve, 400));
    assert.equal(await texts(read("ada", 0)), "読1");
  });
});

/** The same picture under another size, as a file made to do harm could have. */
const calling = (jpeg: Buffer, width: number, height: number) => {
  const copy = Buffer.from(jpeg), at = copy.indexOf(Buffer.from([0xff, 0xc0]));
  copy.writeUInt16BE(height, at + 5);
  copy.writeUInt16BE(width, at + 7);
  return copy;
};

describe("pictures that are refused", () => {
  it("takes only a JPEG of the size a page sends", async () => {
    const png = Buffer.from("89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c489", "hex");
    for (const bytes of [png, Buffer.alloc(0), Buffer.from("no picture at all, only a line of text"), fixture("row.jpg").subarray(0, 100), calling(fixture("row.jpg"), 2561, 360), calling(fixture("row.jpg"), 640, 2561)]) {
      await assert.rejects(unpackJpeg(bytes), /Only a JPEG/);
    }
    assert.ok(fixture("row.jpg").length < LARGEST_PICTURE);
  });
});

describe("the real program", { skip: withoutFfmpeg }, () => {
  it("unpacks a JPEG to as many bytes as it has pixels", async () => {
    const { width, height, data } = await unpackJpeg(fixture("row.jpg"));
    assert.deepEqual([width, height, data.length], [640, 360, 640 * 360 * 3]);
    // The sign is bright and what is around it is not, and red comes first.
    const at = (x: number, y: number) => [...data.subarray((y * 640 + x) * 3, (y * 640 + x) * 3 + 3)];
    assert.ok(at(76, 160)[0]! > 220 && at(76, 160)[2]! < at(76, 160)[0]!);
    assert.ok(at(10, 10)[0]! < at(10, 10)[2]!);
  });

  it("refuses a file that holds more than it says, or that is cut off", async () => {
    const said = calling(fixture("row.jpg"), 64, 48), whole = fixture("row.jpg");
    // A second frame header with the real size, which is the one ffmpeg goes by.
    const header = said.indexOf(Buffer.from([0xff, 0xc0])), size = said.readUInt16BE(header + 2) + 2;
    const twice = Buffer.concat([said.subarray(0, header + size), whole.subarray(header, header + size), whole.subarray(header + size)]);
    for (const bytes of [said, twice]) await unpackJpeg(bytes).then(({ data }) => assert.equal(data.length, 64 * 48 * 3), (err) => assert.ok(err instanceof InvalidInput, String(err)));
  });

  it("reads a row, and two columns without the kana beside them", { skip: withoutThread }, async () => {
    const read = pictureReader({ program: thread, unpack: unpackJpeg, patience: 45_000, rest: 1000 }), here = new AbortController().signal;
    const [[row], columns] = await Promise.all([read("ada", here, async () => fixture("row.jpg")), read("ada", here, async () => fixture("columns.jpg"))]);
    assert.equal(row!.text, "駅前の喫茶店で待っています");
    assert.ok(Math.abs(row!.from[0] - 88 / 640) < 0.03 && Math.abs(row!.from[1] - 165 / 360) < 0.06);
    assert.deepEqual(columns.map((c) => [c.text, c.block, c.upright]), [["商店街の古い", 0, true], ["写真を見つけた", 0, true]]);
  });

  it("ends the real thread in the middle of a reading, and reads the next picture", { skip: withoutThread }, async () => {
    const patience = 4000, read = pictureReader({ program: thread, unpack: unpackJpeg, patience, rest: 1000 });
    const asked = async (after = 0) => (await read("ada", new AbortController().signal, async () => { await new Promise((resolve) => setTimeout(resolve, after)); return fixture("columns.jpg"); }))[0]!.text;
    assert.equal(await asked(), "商店街の古い");
    // Leaves it far less time than it needs, once it has everything loaded.
    await assert.rejects(asked(patience - 80), /too long/);
    assert.equal(await asked(), "商店街の古い");
  });
});
