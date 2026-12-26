import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { unstable_getResponseFromNextConfig as answerTo } from "next/experimental/testing/server";
import { cssFiles } from "../components/cardHtml";
import nextConfig from "../next.config";

describe("files that come from outside", () => {
  const policyOf = async (path: string) => (await answerTo({ url: `http://zuke.lan${path}`, nextConfig })).headers.get("content-security-policy")!;

  it("have no rights of a page when they are opened by themselves, however the address is written", async () => {
    for (const path of ["/api/study/c1/file?name=a.svg", "/api/study/c1/file/x?name=a.svg", "/api/study/c1/%66ile?name=a.svg", "/api/media/c1/image/video/v1", "/api/media/c1/hls/videos/v1/x/y.html", "/api/books/b1/cover"])
      assert.match(await policyOf(path), /^default-src 'none';.*; sandbox$/, path);
  });
  it("leave the pages of Zuke as they are", async () => {
    for (const path of ["/", "/cards", "/watch?v=abc", "/apis"]) {
      const policy = await policyOf(path);
      assert.match(policy, /script-src 'self'/, path);
      assert.doesNotMatch(policy, /sandbox/, path);
    }
  });
});

describe("the styles of a card", () => {
  const files = (css: string) => cssFiles(css, (name) => `/file/${name}`);

  it("load the files of the deck, and nothing from another website", () => {
    assert.equal(files(`@import "a.css"; a { src: url(_font.ttf), url( "my font.ttf" ), url('b.ttf') }`), ` a { src: url("/file/_font.ttf"), url("/file/my font.ttf"), url("/file/b.ttf") }`);
    assert.doesNotMatch(files(`a { background: url(https://other.example/a.png) } b { background: url("//other.example/b.png") }`), /other/);
  });
  it("cannot keep the page busy", () => {
    const started = performance.now();
    for (const css of [`url(${" ".repeat(4_000)}"`, "url(".repeat(4_000), `url("${" ".repeat(4_000)}`]) files(css);
    // A pattern that tries every way to share out the spaces takes many seconds.
    assert.ok(performance.now() - started < 1000);
  });
});
