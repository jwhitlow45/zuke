import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { findLink, pageForLink, youtubeIds } from "../lib/youtubeIds";

describe("links inside a sentence", () => {
  it("finds the video whatever ends the sentence", () => {
    for (const text of ["See https://youtu.be/jNQXAC9IVRw.", "(https://youtu.be/jNQXAC9IVRw)", "「https://youtu.be/jNQXAC9IVRw」", "https://youtu.be/jNQXAC9IVRw。面白い", "これ→https://www.youtube.com/watch?v=jNQXAC9IVRw、見て", "youtu.be/jNQXAC9IVRw, then"])
      assert.equal(pageForLink(text), "/watch?v=jNQXAC9IVRw", text);
    assert.equal(pageForLink("(https://youtu.be/jNQXAC9IVRw?t=90)."), "/watch?v=jNQXAC9IVRw&t=90");
    assert.equal(youtubeIds("https://youtu.be/jNQXAC9IVRwX")?.video, null, "a longer id is not a video");
  });
  it("takes off only what is not the link's own", () => {
    assert.equal(findLink("Read https://example.com/a?b=c, please"), "https://example.com/a?b=c");
    assert.equal(findLink("(https://example.com/a)"), "https://example.com/a");
    assert.equal(findLink("https://en.wikipedia.org/wiki/Totoro_(film) is good"), "https://en.wikipedia.org/wiki/Totoro_(film)");
    assert.equal(findLink("https://en.wikipedia.org/wiki/Yahoo!"), "https://en.wikipedia.org/wiki/Yahoo!", "all that was pasted");
  });
});
