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
const listen = (handler: http.RequestListener, port: number) => new Promise<http.Server | null>((r) => {
  const server = http.createServer(handler);
  server.once("error", () => r(null)).listen(port, "127.0.0.1", () => { servers.push(server); r(server); });
});
/** `next` answers on the port after it, where an Anki may have an add-on. Taken either way, so that it never is another test's server. */
export const serve = async (handler: http.RequestListener, next: http.RequestListener = (_, res) => void res.writeHead(404).end()): Promise<string> => {
  const { port } = (await listen(handler, 0))!.address() as AddressInfo;
  return port < 65535 && (await listen(next, port + 1)) ? `http://127.0.0.1:${port}` : serve(handler, next);
};

export const body = async (req: http.IncomingMessage) => {
  let text = "";
  for await (const chunk of req) text += chunk;
  return text;
};

/** Sends requests for real https sites to a stand-in, which sees the host they were meant for. */
export async function standInFor(handler: (host: string, path: string, req: http.IncomingMessage, body: string) => { status?: number; json?: unknown; text?: string | Buffer }) {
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

/** Makes an account and gives its id. Everybody after the first one needs an `invite`. */
export const person = async (username: string, more: { invite?: string; languages?: { language: string; goal_minutes: number }[]; timezone?: string } = {}): Promise<string> =>
  (await import("../lib/auth")).createAccount({ username, password: "a long password", languages: [{ language: "ja", goal_minutes: 60 }], timezone: "UTC", ...more });

/** Closes what a test file opened, the pool of lib/db included, and drops its database. */
export async function finish() {
  servers.forEach((s) => { s.closeAllConnections(); s.close(); });
  // Not at the top: lib/db may only load once DATABASE_URL is set.
  await (await import("../lib/db")).pool().end();
  await root.query(`DROP DATABASE ${name} WITH (FORCE)`);
  await root.end();
  for (const folder of [backups, books]) await rm(folder, { recursive: true, force: true });
}

type Answer = ((params: any) => unknown) | object | string | number | boolean | null;
/**
 * Stands in for AnkiConnect, with what it answers to each action, and to those not named under "*". Asking for
 * anything else throws where nobody catches it, which fails the test. `hears` is told of every question, and
 * `addon` answers for the add-on: with what it returns, or by itself when that is nothing.
 */
export const ankiConnect = (answers: Record<string, Answer>, { hears, addon }: { hears?: (action: string, params: any) => void; addon?: (sent: any, res: http.ServerResponse) => object | void } = {}) => serve(async (req, res) => {
  const { action, params = {} } = JSON.parse(await body(req));
  hears?.(action, params);
  const answer = answers[action in answers ? action : "*"];
  if (answer === undefined) throw new Error(`Nothing says what Anki answers to ${action}.`);
  res.end(JSON.stringify({ result: typeof answer === "function" ? answer(params) : answer, error: null }));
}, addon && (async (req, res) => {
  const answer = addon(JSON.parse(await body(req)), res);
  if (answer) res.end(JSON.stringify(answer));
}));

/** What AnkiConnect says about the settings of decks that are none of a custom study session. */
export const plainDecks = (actions: unknown[]) => actions.map(() => ({ result: { dyn: false }, error: null }));
