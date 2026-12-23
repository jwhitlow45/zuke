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

it("refuses a private address by name, also right after a connection that may use it", async () => {
  const server = http.createServer((_, res) => res.end("{}"));
  await new Promise<void>((r) => server.listen(0, "localhost", r));
  try {
    const url = `http://localhost:${(server.address() as AddressInfo).port}`;
    await assert.rejects(requestJson(url, { allowPrivate: false }), /private network/);
    await requestJson(url, { allowPrivate: true });
    // Its socket is still open for the next request to the same host, and no name is looked up for that one.
    await assert.rejects(requestJson(url, { allowPrivate: false }), /private network/);
  } finally {
    server.closeAllConnections();
    server.close();
  }
});
