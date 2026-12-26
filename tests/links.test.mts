import assert from "node:assert/strict";
import http from "node:http";
import https from "node:https";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { after, before, describe, it } from "node:test";
import { lookupLink, readFeed } from "../lib/links";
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
  it("reads what a page says about itself, however its tags are written", async () => {
    page = Buffer.from(`<!doctype html><!-- by hand --><html dir="ltr" lang='ko'><head><title class="x">A plain\ntitle</title>
      <META content="고양이 &amp; <개" property="og:title"><meta name="og:site_name" content='A "site"'><meta property="video:duration" content="90"></head>`);
    assert.deepEqual(await lookupLink("https://example.com/a").then((i) => [i.title, i.series, i.seconds, i.language, i.kind]), ["고양이 & <개", "A \"site\"", 90, "ko", "single"]);
    page = Buffer.from(`<html><title>Just this &#x732B;</title><script>{"duration" : "PT1M5S"}</script>`);
    assert.deepEqual(await lookupLink("https://example.com/a").then((i) => [i.title, i.series, i.seconds]), ["Just this 猫", null, 65]);
  });
  it("knows a feed by its first element", async () => {
    const feed = (before: string) => Buffer.from(`${before}<rss version="2.0"><channel><title>番組</title><language>ja</language><item><title><![CDATA[一 & 二]]></title><itunes:duration>1:05</itunes:duration></item>
      <item type="x"><link> https://example.com/2 </link></item><item><title>cut off`);
    for (const before of ["", ' <?xml version="1.0"?>\n', '<?xml version="1.0"?><!-- one --> <!-- two -->\n', '<?xml version="1.0"?><?xml-stylesheet href="a.xsl"?>']) {
      page = feed(before);
      const info = await lookupLink("https://example.com/feed");
      assert.deepEqual([info.kind, info.title, info.language, info.choices], ["choices", "番組", "ja", [{ title: "一 & 二", seconds: 65, url: null }, { title: "Untitled", seconds: null, url: "https://example.com/2" }]], before);
    }
  });
  it("is done quickly with a page that nothing in it ends", async () => {
    const pages = ["<!---->".repeat(40), "<title>", "<title ", "<meta ", "<html ", `<title>${"<![CDATA[".repeat(100_000)}</title>`].map((part) => part.repeat(part.length < 10 ? 100_000 : 1));
    for (const text of pages) {
      page = Buffer.from(`${text}x`);
      const began = performance.now();
      await lookupLink("https://example.com/a");
      assert.ok(performance.now() - began < 2000, text.slice(0, 20));
    }
    const began = performance.now();
    for (const text of ["<item>".repeat(100_000), `<item>${"<title>".repeat(100_000)}</item>`, `<item>${"<title ".repeat(100_000)}</item>`]) readFeed(`<rss>${text}`);
    assert.ok(performance.now() - began < 2000);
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
