import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import { chapterAt, chaptersAround, chaptersOf } from "../lib/chapters.ts";
import { SOURCES } from "../lib/sources/index.ts";

const starts = (...at: number[]) => at.map((start) => ({ start }));

test("the chapters of a file are in order and cover it from the very start", () => {
  assert.deepEqual(chaptersOf([{ title: "Part B", start: 700 }, { title: " Part A ", start: 90.5 }], 1400), [{ title: "Start", start: 0 }, { title: "Part A", start: 90.5 }, { title: "Part B", start: 700 }]);
  assert.deepEqual(chaptersOf([{ title: "Part A", start: 0.04 }, { title: "Part B", start: 700 }], 1400), [{ title: "Part A", start: 0 }, { title: "Part B", start: 700 }]);
});

test("a chapter named by its time, or not at all, goes by its number", () => {
  const found = [{ title: "00:00:00.000", start: 0 }, { title: "00:05:42.342", start: 342 }, { title: "", start: 900 }, { title: null, start: 1000 }, { title: "Ending", start: 1300 }];
  assert.deepEqual(chaptersOf(found, 1400).map((c) => c.title), ["Chapter 1", "Chapter 2", "Chapter 3", "Chapter 4", "Ending"]);
});

test("one chapter is the whole video, and none is none", () => {
  assert.deepEqual(chaptersOf([], 1400), []);
  assert.deepEqual(chaptersOf([{ title: "Main", start: 0 }], 1400), []);
  assert.equal(chaptersOf([{ title: "Main", start: 60 }], 1400).length, 2);
});

test("a chapter without length, and one at the end or after it, is left out", () => {
  assert.deepEqual(chaptersOf([{ title: "A", start: 0 }, { title: "Slip", start: 99.5 }, { title: "B", start: 100 }, { title: "End", start: 1399.6 }, { title: "Later", start: 1500 }], 1400).map((c) => c.title), ["A", "B"]);
  assert.equal(chaptersOf(starts(0, 100, 1500), null).length, 3, "a video whose length is not known keeps all");
});

test("chapters that a server made up, one every few minutes, are left out", () => {
  assert.deepEqual(chaptersOf(starts(0, 300, 600, 900), 1000), []);
  assert.deepEqual(chaptersOf([0, 300, 600].map((start, i) => ({ title: `Kapitel ${i + 1}`, start })), 1000), []);
  assert.deepEqual(chaptersOf(starts(0, 300), 580), [], "a short one has only two");
  assert.equal(chaptersOf(starts(0, 312.4), 580).length, 2);
  assert.equal(chaptersOf(starts(0, 310, 600, 900), 1000).length, 4);
  assert.equal(chaptersOf([{ title: "Opening", start: 0 }, { title: "Part A", start: 300 }, { title: "Part B", start: 600 }], 1000).length, 3);
});

test("an intro and credits that a server found divide a video without chapters", () => {
  assert.deepEqual(chaptersAround([{ kind: "credits", start: 1290, end: 1380 }, { kind: "intro", start: 40, end: 130 }], 1440), [
    { title: "Start", start: 0 }, { title: "Intro", start: 40 }, { title: "After the intro", start: 130 }, { title: "Credits", start: 1290 }, { title: "After the credits", start: 1380 },
  ]);
  assert.deepEqual(chaptersAround([{ kind: "intro", start: 1.5, end: 90 }, { kind: "credits", start: 1350, end: 1438.5 }], 1440).map((c) => c.title), ["Intro", "After the intro", "Credits"]);
  assert.deepEqual(chaptersAround([{ kind: "credits", start: 1350 }], 1440).map((c) => c.title), ["Start", "Credits"]);
});

test("a moment is in the last chapter that has begun", () => {
  const chapters = chaptersOf(starts(0, 100, 250), 400);
  assert.deepEqual([0, 99.9, 100, 249, 250, 399].map((now) => chapterAt(chapters, now)), [0, 0, 1, 1, 2, 2]);
});

test("plex, jellyfin, and emby each say them in their own way", async () => {
  let item: object = {}, asked = "";
  const server = http.createServer((req, res) => {
    if (req.url === "/Users") return res.end(JSON.stringify([{ Id: "u1", Name: "aki" }]));
    if (/Ancestors/.test(req.url!)) return res.end("[]");
    if (/metadata\/18\?|Items\/18$/.test(req.url!)) asked = req.url!;
    const one = { ratingKey: "18", Id: "18", type: "movie", Type: "Movie", title: "Film", Name: "Film", duration: 1_440_000, RunTimeTicks: 14_400_000_000, ...item };
    res.end(JSON.stringify({ ...one, Items: [], MediaContainer: { Metadata: [one] } }));
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const read = async (type: "plex" | "jellyfin" | "emby", of: object) => {
    item = of;
    const { chapters } = await SOURCES[type]!.library!.video({ id: type, user_id: "u", type, name: type, config: { url, account: "aki" }, secret: "s", state: {}, allow_private: true }, "18");
    return chapters.map((c) => `${c.start} ${c.title}`);
  };
  const ticks = (seconds: number) => seconds * 10_000_000, own = ["0 OP", "90.5 Part A"], found = ["0 Start", "40 Intro", "130 After the intro", "1300 Credits"];
  try {
    const marker = [{ type: "commercial", startTimeOffset: 600_000, endTimeOffset: 630_000 }, { type: "intro", startTimeOffset: 40_000, endTimeOffset: 130_000 }, { type: "credits", startTimeOffset: 1_300_000, endTimeOffset: 1_440_000 }];
    assert.deepEqual(await read("plex", { Chapter: [{ tag: "OP", startTimeOffset: 0 }, { tag: "Part A", startTimeOffset: 90_500 }], Marker: marker }), own);
    assert.match(asked, /includeChapters=1&includeMarkers=1/, "plex keeps both to itself otherwise");
    assert.deepEqual(await read("plex", { Marker: marker }), found);
    assert.deepEqual(await read("plex", {}), []);
    assert.deepEqual(await read("jellyfin", { Chapters: [{ StartPositionTicks: 0, Name: "OP" }, { StartPositionTicks: ticks(90.5), Name: "Part A" }] }), own);
    const marks = [{ StartPositionTicks: ticks(40), Name: "Intro Start", MarkerType: "IntroStart" }, { StartPositionTicks: ticks(130), Name: "Intro End", MarkerType: "IntroEnd" }, { StartPositionTicks: ticks(1300), Name: "Credits", MarkerType: "CreditsStart" }];
    const chapters = [0, 300, 600, 900, 1200].map((s, i) => ({ StartPositionTicks: ticks(s), Name: `Chapter ${i + 1}`, MarkerType: "Chapter" }));
    assert.deepEqual(await read("emby", { Chapters: [...chapters, ...marks] }), found);
    assert.deepEqual(await read("emby", { Chapters: [{ StartPositionTicks: 0, Name: "OP", MarkerType: "Chapter" }, { StartPositionTicks: ticks(90.5), Name: "Part A", MarkerType: "Chapter" }, ...marks] }), own);
  } finally {
    server.close();
  }
});
