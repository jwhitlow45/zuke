import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import http from "node:http";
import https from "node:https";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";

/**
 * Runs against a real Postgres, in a database of its own that is dropped at the
 * end. Skipped when none is running, so `pnpm test` works without Docker.
 *
 * Import this before anything from lib/, which reads DATABASE_URL.
 */
const admin = process.env.TEST_DATABASE_URL ?? "postgres://zuke:zuke@localhost:5433/zuke";
const name = `zuke_test_${randomUUID().slice(0, 8)}`;
const { Client } = await import("pg").then((m) => m.default);
const root = new Client({ connectionString: admin, connectionTimeoutMillis: 2000 });
export const available = await root.connect().then(() => true, () => false);
if (available) await root.query(`CREATE DATABASE ${name}`);
process.env.DATABASE_URL = admin.replace(/\/[^/]*$/, `/${name}`);
// The worker writes one as soon as there is somebody to back up.
export const backups = process.env.BACKUP_DIR = await mkdtemp(path.join(tmpdir(), "zuke-backups-"));
export const books = process.env.BOOK_DIR = await mkdtemp(path.join(tmpdir(), "zuke-books-"));

const servers: http.Server[] = [];
export const serve = async (handler: http.RequestListener) => {
  const server = http.createServer(handler);
  servers.push(server);
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
};

export const body = async (req: http.IncomingMessage) => {
  let text = "";
  for await (const chunk of req) text += chunk;
  return text;
};

/** Sends requests for real https sites to a stand-in, which sees the host they were meant for. */
export async function standInFor(handler: (host: string, path: string, req: http.IncomingMessage, body: string) => { status?: number; json?: unknown; text?: string }) {
  const local = await serve(async (req, res) => {
    const answer = handler(String(req.headers["x-meant-for"]), req.url!, req, await body(req));
    res.statusCode = answer.status ?? 200;
    res.end(answer.text ?? (answer.json === undefined ? "" : JSON.stringify(answer.json)));
  });
  const real = https.request;
  https.request = ((url: URL, options: http.RequestOptions, done: (res: http.IncomingMessage) => void) =>
    http.request(new URL(url.pathname + url.search, local), { ...options, agent: undefined, lookup: undefined, headers: { ...options.headers, "x-meant-for": url.hostname } }, done)) as typeof https.request;
  return () => { https.request = real; };
}

export async function finish(closePool: () => Promise<void>) {
  servers.forEach((s) => { s.closeAllConnections(); s.close(); });
  await closePool();
  await root.query(`DROP DATABASE ${name} WITH (FORCE)`);
  await root.end();
  for (const folder of [backups, books]) await rm(folder, { recursive: true, force: true });
}
