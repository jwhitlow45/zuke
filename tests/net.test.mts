import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { it } from "node:test";
import { requestJson } from "../lib/net";

it("states the length of what it sends, which AnkiConnect requires", async () => {
  const server = http.createServer((req, res) => {
    req.resume();
    res.end(JSON.stringify({ length: req.headers["content-length"], encoding: req.headers["transfer-encoding"] ?? null }));
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  try {
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    assert.deepEqual(await requestJson(url, { allowPrivate: true, method: "POST", body: "「漬け」" }), { length: "12", encoding: null });
  } finally {
    server.close();
  }
});
