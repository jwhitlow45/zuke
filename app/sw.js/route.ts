import { IS_THERE, LOST, PATIENCE } from "@/lib/lost";

/**
 * Runs in the browser, between it and Zuke, for one thing: when a page is
 * opened and Zuke cannot be reached, the page from app/offline is shown instead
 * of the browser's own, which on a home screen has no way back. Nothing else is
 * kept, so whatever opens is always as it is on the server.
 */
const SCRIPT = `
const KEPT = "zuke", PAGE = "/offline";
const rest = () => new Promise((done) => setTimeout(done, ${PATIENCE}));
${IS_THERE}

/** Fetched again with every page that opens, since it has the person's colors and drawing. */
async function keep() {
  const page = await fetch(PAGE, { cache: "no-store" });
  if (page.ok && !page.redirected) await (await caches.open(KEPT)).put(PAGE, page);
}

addEventListener("install", (e) => {
  // Sound, video, and data never pass through here. Where a browser can be told, it does not even ask.
  try { e.addRoutes?.({ condition: { not: { requestMode: "navigate" } }, source: "network" }).catch(() => {}); } catch {}
  e.waitUntil(keep().catch(() => {}).then(() => skipWaiting()));
});
// The page is asked for while this is still starting, so it opens as fast as without.
addEventListener("activate", (e) => e.waitUntil(registration.navigationPreload?.enable()));

/** A page that takes long is no sign of anything by itself, so this asks for something that never does. */
async function silence(over) {
  do await rest(); while (!over.now && await isThere());
}

async function open(e) {
  const over = { now: false };
  const asked = Promise.resolve(e.preloadResponse).then((ahead) => ahead ?? fetch(e.request));
  const page = await Promise.race([asked.catch(() => null), silence(over)]);
  over.now = true;
  // What a proxy says in place of Zuke, unless Zuke is there and said it itself.
  if (page && !(${JSON.stringify(LOST)}.includes(page.status) && !(await isThere()))) {
    e.waitUntil(keep().catch(() => {}));
    return page;
  }
  return (await caches.match(PAGE)) ?? asked;
}

addEventListener("fetch", (e) => {
  if (e.request.mode === "navigate" && e.request.method === "GET") e.respondWith(open(e));
});
`;

export const dynamic = "force-static";
export const GET = () => new Response(SCRIPT, { headers: { "Content-Type": "text/javascript; charset=utf-8", "Cache-Control": "no-cache" } });
