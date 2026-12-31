import assert from "node:assert/strict";
import { test } from "node:test";
import { convertedRate, fitting, limitsOf, linesName, lowerThan, perHour, pictureOf, playedAs, readQuality } from "../lib/quality";

test("a file is offered in fewer lines than it has, and a wide film counts as the size it was cut from", () => {
  assert.deepEqual(lowerThan(pictureOf(1920, 1080)), [720, 480, 360]);
  assert.deepEqual(lowerThan(pictureOf(1920, 800)), [720, 480, 360]);
  assert.deepEqual(lowerThan(pictureOf(3840, 2160)), [1080, 720, 480, 360]);
  assert.deepEqual(lowerThan(pictureOf(640, 480)), [360]);
  assert.deepEqual(lowerThan(pictureOf(640, 360)), []);
  assert.deepEqual(lowerThan(pictureOf()), [1080, 720, 480, 360], "a server that does not say");
  assert.deepEqual([1080, 800, 720, 576, 2160].map((height) => linesName(pictureOf(Math.round((height * 16) / 9), height).lines!)), ["1080p", "800p", "720p", "576p", "4K"]);
});

test("a usual quality above what the file has leaves it as it is", () => {
  assert.equal(fitting(1080, pictureOf(1920, 1080)), null);
  assert.equal(fitting(720, pictureOf(1920, 1080)), 720);
  assert.equal(fitting(null, pictureOf(1920, 1080)), null);
});

test("a smaller picture is only offered where it takes less data than the file", () => {
  assert.deepEqual(lowerThan(pictureOf(1920, 1080, 9000)), [720, 480, 360]);
  assert.deepEqual(lowerThan(pictureOf(1920, 1080, 2300)), [480, 360]);
  assert.equal(fitting(720, pictureOf(1920, 1080, 2300)), null, "it already takes less than the usual quality would");
  assert.deepEqual(limitsOf(720), { width: 1280, height: 720, rate: 4000 });
  assert.equal(limitsOf(480).width % 2, 0);
});

test("a file that has to be converted keeps its size, and is compared by what it takes then", () => {
  const lean = { ...pictureOf(1920, 1080, 2300), converted: convertedRate(2300, 1080) };
  assert.equal(lean.converted, 8000, "with less, Plex would send 720p");
  assert.deepEqual(lowerThan(playedAs(lean, true)), [720, 480, 360]);
  assert.deepEqual([[1200, 720], [1200, 1088], [9000, 1080], [30_000, 1080], [9000, 2160], [900, 360], [2300, null]].map(([rate, lines]) => convertedRate(rate!, lines!)), [4000, 8000, 13_500, 20_000, 20_000, 1350, 8000]);
  assert.deepEqual(lowerThan(playedAs(pictureOf(1920, 1080, 2300), true)), [720, 480, 360], "a server that converts to no certain rate");
});

test("what is not a quality is read as the file's own", () => {
  assert.deepEqual(["720", "source", "721", null, undefined, "0"].map(readQuality), [720, null, null, null, null, null]);
});

test("data is told by the hour", () => {
  assert.deepEqual([700, 4000, 20_000, 60_000].map(perHour), ["0.3\u00a0GB an\u00a0hour", "1.8\u00a0GB an\u00a0hour", "9.0\u00a0GB an\u00a0hour", "27\u00a0GB an\u00a0hour"]);
});
