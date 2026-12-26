import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { unstable_getResponseFromNextConfig as answerTo } from "next/experimental/testing/server";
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
