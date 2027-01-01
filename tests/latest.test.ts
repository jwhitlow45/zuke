import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { latest } from "../components/latest";

describe("answers that come late", () => {
  it("count only for the last question about the same thing", () => {
    const words = latest(), first = words.ask("ja"), other = words.ask("zh"), second = words.ask("ja");
    // The language changed to Chinese and back meanwhile.
    assert.deepEqual([first(), other(), second()], [false, true, true]);
  });

  it("no longer count once something was changed here, and are asked for again if they were the first", () => {
    const words = latest(), first = words.ask("ja");
    assert.equal(words.change("ja"), true);
    assert.equal(first(), false);
    // A question that failed is none that was answered.
    words.ask("ja");
    assert.equal(words.change("ja"), true);
    assert.equal(words.ask("ja")(), true);
    const later = words.ask("ja");
    assert.equal(words.change("ja"), false);
    assert.equal(later(), false);
    // A change to one language leaves the other alone.
    const other = words.ask("zh");
    words.change("ja");
    assert.equal(other(), true);
  });
});
