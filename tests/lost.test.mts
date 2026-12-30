import assert from "node:assert/strict";
import { afterEach, beforeEach, it, mock } from "node:test";
import { runInNewContext } from "node:vm";
import { GET as worker } from "../app/sw.js/route";
import { waitForZuke } from "../components/waitForZuke";

/** How a server and what stands between behave. `page` is about pages, `there` about everything small. */
let page: () => Promise<Response>, there: () => Promise<Response>, asked: string[] = [];
const say = (status: number, text = "") => async () => new Response(text, { status });
const refuse = async () => { throw new TypeError("refused"); };
const silent = () => new Promise<Response>(() => {});
const server = (input: string | URL | Request, init?: RequestInit) => {
  const path = String(input instanceof Request ? input.url : input);
  asked.push(`${init?.method ?? "GET"} ${path}`);
  return path === "/api/health" ? there() : path === "/offline" ? say(200, "kept")() : page();
};
/** Lets everything that waits go on, a second at a time. */
const pass = async (seconds: number) => { for (let i = 0; i < seconds; i++) { mock.timers.tick(1000); for (let j = 0; j < 20; j++) await Promise.resolve(); await new Promise((r) => setImmediate(r)); } };

beforeEach(() => {
  asked = [];
  page = say(200, "page");
  there = say(200);
  mock.timers.enable({ apis: ["setTimeout"] });
  Object.assign(globalThis, { window: { fetch: server } });
  waitForZuke();
});
afterEach(() => mock.timers.reset());

const next = (method = "GET") => window.fetch("/history", { method, headers: { rsc: "1" } }).then((r) => r.status, (e: Error) => e.name);

it("tells Next that a page cannot be fetched when a proxy has lost Zuke, or nothing answers", async () => {
  assert.equal(await next(), 200);
  page = refuse;
  assert.equal(await next(), "TypeError");
  page = say(502);
  there = say(502);
  assert.equal(await next(), "TypeError");
  page = silent;
  there = refuse;
  const waits = next();
  await pass(3);
  assert.ok(!asked.slice(-1)[0]!.includes("health"), "asked too soon");
  await pass(1);
  assert.equal(await waits, "TypeError");
});

it("leaves a page alone that only takes long, and one that Zuke itself refuses", async () => {
  let give = (_: Response) => {};
  page = () => new Promise((r) => { give = r; });
  const waits = next();
  await pass(30);
  give(new Response("page"));
  assert.equal(await waits, 200);
  page = say(503);
  assert.equal(await next(), 503);
  page = say(500);
  assert.equal(await next(), 500);
});

it("takes Zuke for back only once it answers itself", async () => {
  page = say(502);
  assert.equal(await next("HEAD"), "TypeError");
  page = refuse;
  assert.equal(await next("HEAD"), "TypeError");
  page = say(200);
  assert.equal(await next("HEAD"), 200);
  assert.ok(!asked.includes("GET /api/health"));
});

it("stays out of everything that is no page", async () => {
  page = say(502);
  assert.equal((await window.fetch("/api/words")).status, 502);
  assert.deepEqual(asked, ["GET /api/words"]);
});

it("shows the kept page in the browser only while Zuke cannot be reached", async () => {
  const heard: Record<string, (e: object) => void> = {}, kept = new Map<string, Response>();
  runInNewContext(await worker().text(), {
    addEventListener: (name: string, listen: (e: object) => void) => { heard[name] = listen; },
    fetch: server, setTimeout, AbortSignal, JSON, Promise, registration: {}, skipWaiting: async () => {},
    caches: { open: async () => ({ put: async (at: string, page: Response) => void kept.set(at, page) }), match: async (at: string) => kept.get(at)?.clone() },
  });
  const during: Promise<unknown>[] = [];
  heard.install!({ waitUntil: (p: Promise<unknown>) => during.push(p) });
  await Promise.all(during);
  const open = async (request: object, ahead?: Response) => {
    let answer: Promise<Response> | undefined;
    heard.fetch!({ request: { mode: "navigate", method: "GET", ...request }, preloadResponse: Promise.resolve(ahead), respondWith: (p: Promise<Response>) => { answer = p; }, waitUntil: () => {} });
    return answer && (await answer).text();
  };
  assert.equal(await open({}), "page");
  assert.equal(await open({}, new Response("ahead")), "ahead");
  page = refuse;
  assert.equal(await open({}), "kept");
  page = say(502, "proxy");
  assert.equal(await open({}), "proxy", "Zuke is there, so it said that itself");
  there = refuse;
  assert.equal(await open({}), "kept");
  assert.deepEqual([await open({ mode: "cors" }), await open({ method: "POST" })], [undefined, undefined]);
});
