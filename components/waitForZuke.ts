import { LOST, PATIENCE } from "@/lib/lost";

const rest = () => new Promise<null>((done) => setTimeout(done, PATIENCE, null));

/**
 * Next keeps a page that cannot be fetched waiting, and opens it once it can
 * (`useOffline` in next.config.ts). It only sees a connection that is refused.
 * To one that stays silent, as without a VPN, it listens forever, and what a
 * proxy says in place of Zuke makes it load everything again, which ends a
 * video. This turns both into what Next knows. Its own questions carry a header
 * that nothing else does.
 */
export function waitForZuke(): void {
  const ask = window.fetch;
  const isThere = () => ask("/api/health", { cache: "no-store", redirect: "manual", signal: AbortSignal.timeout(PATIENCE) }).then((r) => r.status < 500, () => false);

  /** A page that takes long is no sign of anything by itself, so this asks for something that never does. */
  async function silence(over: AbortSignal): Promise<null> {
    do await rest(); while (!over.aborted && (await isThere()));
    return null;
  }

  async function askForPage(input: RequestInfo | URL, init: RequestInit): Promise<Response> {
    const over = new AbortController();
    // Whether Zuke is back. Next gives that a fifth of a second and then takes it for a yes, so it gets a limit of its own.
    const checks = init.method === "HEAD", asked = ask(input, checks ? { ...init, signal: AbortSignal.timeout(PATIENCE) } : init);
    const answer = await (checks ? asked.catch(() => null) : Promise.race([asked, silence(over.signal)]).finally(() => over.abort()));
    if (answer && (!LOST.includes(answer.status) || (!checks && (await isThere())))) return answer;
    throw new TypeError("Zuke could not be reached.");
  }

  window.fetch = (input, init) => (init?.headers && new Headers(init.headers).has("rsc") ? askForPage(input, init) : ask(input, init));
}
