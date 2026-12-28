import assert from "node:assert/strict";
import { test } from "node:test";
import { keptSize, SUBTITLE_SIZES } from "../lib/subtitleSize.ts";

test("a size kept while there were three is still that size", () => {
  assert.deepEqual(["0", "1", "2"].map((kept) => SUBTITLE_SIZES[keptSize(kept)]!.name), ["Small", "Medium", "Large"]);
});

test("every size is kept as itself, and anything else is medium", () => {
  for (const [i, { share }] of SUBTITLE_SIZES.entries()) assert.equal(keptSize(String(share)), i);
  for (const other of [null, "", "3", "x", "-1"]) assert.equal(SUBTITLE_SIZES[keptSize(other)]!.name, "Medium");
});

test("each is larger than the one before, on a small picture too", () => {
  for (const [i, size] of SUBTITLE_SIZES.entries()) if (i > 0) assert.ok(size.share > SUBTITLE_SIZES[i - 1]!.share && size.least > SUBTITLE_SIZES[i - 1]!.least);
});
