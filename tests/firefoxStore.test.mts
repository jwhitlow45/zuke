import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import { promisify } from "node:util";
import { readZip } from "../lib/zip";

const run = promisify(execFile);
const ID = "zuke-test@zuke", SECRET = "not-a-real-secret";

/** Mozilla's store, as far as the script talks to it. It notes what it was asked. */
async function store(valid: boolean) {
  const asked: { what: string; body: Buffer; token: string }[] = [];
  let looks = 0, preview = 100;
  const server = createServer(async (req, res) => {
    const parts: Buffer[] = [];
    for await (const part of req) parts.push(part as Buffer);
    const what = `${req.method} ${req.url!.replace("/api/v5/addons/", "")}`;
    asked.push({ what, body: Buffer.concat(parts), token: req.headers.authorization! });
    const answer = what === "POST upload/" ? { uuid: "u1", processed: false, valid: false, validation: null }
      : what === "GET upload/u1/" ? { uuid: "u1", processed: ++looks > 1, valid, validation: { messages: valid ? [] : [{ type: "error", message: "Wrong icon", file: "manifest.json" }] } }
      : what.startsWith("GET") ? { previews: [{ id: 1 }, { id: 2 }] }
      : what.endsWith("versions/") ? { version: "9.9" }
      : what.startsWith("POST") ? { id: preview++ } : null;
    res.writeHead(answer ? 200 : 204, { "Content-Type": "application/json" }).end(answer ? JSON.stringify(answer) : undefined);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const env = { ...process.env, FIREFOX_ADDON_ID: ID, AMO_ISSUER: "user:1", AMO_SECRET: SECRET, AMO_URL: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, AMO_WAIT_MS: "1" };
  const sent = await run("node_modules/.bin/tsx", ["scripts/firefox-store.mts"], { env }).then((r) => ({ ok: true, said: r.stdout }), (e: { stdout: string; stderr: string }) => ({ ok: false, said: e.stdout + e.stderr }));
  server.close();
  return { asked, ...sent };
}

test("the extension goes to Firefox's store with its page, and the version comes last", async () => {
  const { asked, ok, said } = await store(true);
  assert.ok(ok, said);
  const { pictures } = JSON.parse(readFileSync("docs/firefox-store/page.json", "utf8")) as { pictures: { caption: string }[] };
  const addon = `addon/${encodeURIComponent(ID)}/`;
  assert.deepEqual(asked.map((a) => a.what), [
    "POST upload/", "GET upload/u1/", "GET upload/u1/", `PATCH ${addon}`, `GET ${addon}`,
    ...pictures.flatMap((_, i) => [`POST ${addon}previews/`, `PATCH ${addon}previews/${100 + i}/`]),
    `DELETE ${addon}previews/1/`, `DELETE ${addon}previews/2/`, `POST ${addon}versions/`,
  ]);

  const form = asked[0]!.body, zip = form.subarray(form.indexOf("PK\x03\x04"), form.lastIndexOf("PK\x05\x06") + 22);
  const manifest = JSON.parse([...readZip(zip)].find((f) => f.name === "manifest.json")!.data().toString()) as { version: string; browser_specific_settings: { gecko: { id: string } } };
  assert.equal(manifest.browser_specific_settings.gecko.id, ID);

  const version = JSON.parse(asked.at(-1)!.body.toString()) as { upload: string; release_notes: Record<string, string> };
  assert.equal(version.upload, "u1");
  assert.ok(version.release_notes["en-US"]!.startsWith("- "));

  const tokens = asked.map((a) => a.token.slice("JWT ".length).split("."));
  assert.equal(new Set(tokens.map(([, claims]) => (JSON.parse(Buffer.from(claims!, "base64url").toString()) as { jti: string }).jti)).size, asked.length);
  for (const [head, claims, signature] of tokens) assert.equal(createHmac("sha256", SECRET).update(`${head}.${claims}`).digest("base64url"), signature);
});

test("a file that Mozilla refuses changes nothing in the store", async () => {
  const { asked, ok, said } = await store(false);
  assert.ok(!ok);
  assert.match(said, /Wrong icon \(manifest\.json\)[^]*Mozilla refuses the file/);
  assert.ok(asked.every((a) => a.what.includes("upload/")));
});
