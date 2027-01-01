import { AsyncLocalStorage } from "node:async_hooks";
// Says which database to use, which the route reads as it loads.
import "./helpers.mts";

// Next's server sets this up as it starts.
Object.assign(globalThis, { AsyncLocalStorage });
const { NextRequest } = await import("next/server");
const route = await import("../app/api/[[...route]]/route");
const { workAsyncStorage } = await import("next/dist/server/app-render/work-async-storage.external.js");
const { workUnitAsyncStorage } = await import("next/dist/server/app-render/work-unit-async-storage.external.js");

/** Asks Zuke's own address without a server around it: the way a browser does, with the cookie of a session, or with a key, as a program does. Nothing runs after the answer. `origin` is the site a browser asks from. */
export async function ask(method: "GET" | "POST" | "PATCH" | "DELETE", address: string, as: string | null | { key: string }, body?: string | Buffer | object, origin = "http://zuke.test") {
  const who: Record<string, string> = !as ? {} : typeof as === "string" ? { cookie: `zuke_session=${as}` } : { authorization: `Bearer ${as.key}`, "content-type": "application/json" };
  const sent = Buffer.isBuffer(body) ? new Uint8Array(body) : typeof body === "object" ? JSON.stringify(body) : body;
  const req = new NextRequest(`http://zuke.test/api/${address}`, { method, headers: { host: "zuke.test", ...(!(as && typeof as === "object") && { origin }), ...who }, body: sent });
  const store = { type: "request", phase: "render", cookies: req.cookies, headers: req.headers };
  const params = Promise.resolve({ route: address.split("?")[0]!.split("/").map(decodeURIComponent) });
  const res = await workAsyncStorage.run({ route: "/api", afterContext: { after() {} } } as never, () => workUnitAsyncStorage.run(store as never, () => route[method](req, { params })));
  const bytes = Buffer.from(await res.arrayBuffer());
  return { status: res.status, headers: res.headers, bytes, json: res.headers.get("content-type")?.includes("json") ? JSON.parse(bytes.toString()) : null };
}
