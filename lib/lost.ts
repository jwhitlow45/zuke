/** How the browser tells that Zuke cannot be reached. Shared by an open page, the worker in app/sw.js, and the page in app/offline, which are scripts of their own. */

/** Longer than Zuke ever takes for something small. */
export const PATIENCE = 4000;
/** What a proxy answers when what is behind it does not, such as Zuke or a media server. */
export const LOST = [502, 503, 504];
/** An answer from a sign-in in front of Zuke counts too, which is a redirect that this does not follow. */
export const IS_THERE = `const isThere = () => fetch("/api/health", { cache: "no-store", redirect: "manual", signal: AbortSignal.timeout(${PATIENCE}) }).then((r) => r.status < 500, () => false);`;
