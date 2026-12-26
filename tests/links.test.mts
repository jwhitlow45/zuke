import assert from "node:assert/strict";
import http from "node:http";
import https from "node:https";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { after, before, describe, it } from "node:test";
import { lookupLink } from "../lib/links";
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

describe("pages of other sites", () => {
  const title = Buffer.from("89c496da9ff990ce20965682c182bf82e182f1", "hex");
  const real = https.request;
  let asked = "", page = Buffer.alloc(0);
  const site = http.createServer((req, res) => { asked = req.url!; res.end(page); });
  before(async () => {
    await new Promise<void>((r) => site.listen(0, "127.0.0.1", r));
    https.request = ((url: URL, options: http.RequestOptions, done: (res: http.IncomingMessage) => void) =>
      http.request(new URL(url.pathname + url.search, `http://127.0.0.1:${(site.address() as AddressInfo).port}`), { ...options, agent: undefined, lookup: undefined }, done)) as typeof https.request;
  });
  after(() => { https.request = real; site.close(); });

  it("reads a page that is not written in UTF-8", async () => {
    page = Buffer.concat([Buffer.from('<?xml version="1.0" encoding="Shift_JIS"?><html><head><title>'), title, Buffer.from("</title></head></html>")]);
    const info = await lookupLink("Try https://www.aozora.gr.jp/cards/000148/files/752_14964.html.");
    assert.deepEqual([info.title, info.language, info.site, asked], ["夏目漱石 坊っちゃん", "ja", "Aozora Bunko", "/cards/000148/files/752_14964.html"]);
  });
  it("reads one that names an encoding nobody knows", async () => {
    page = Buffer.from('<html><head><meta charset="nonsense"><title>猫の話</title>');
    assert.equal((await lookupLink("https://example.com/a")).title, "猫の話");
  });
});

it("gives yt-dlp the address of the site it was recognized as", async (t) => {
  const folder = await mkdtemp(join(tmpdir(), "zuke-yt-dlp-")), had = process.env.PATH;
  t.after(async () => { process.env.PATH = had; await rm(folder, { recursive: true }); });
  await writeFile(join(folder, "yt-dlp"), `#!${process.execPath}\nconsole.log(JSON.stringify({ title: process.argv.at(-1) }));\n`, { mode: 0o755 });
  process.env.PATH = `${folder}${delimiter}${had}`;
  assert.equal((await lookupLink("https://vimeo.com/76979871?a=b#t=5")).title, "https://vimeo.com/76979871?a=b#t=5");
  assert.equal((await lookupLink("https://vimeo.com\\@example.com/a")).title, "https://vimeo.com/@example.com/a");
});
