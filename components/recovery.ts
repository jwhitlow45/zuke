/** Failures further apart than this have nothing to do with each other. */
const TOGETHER_MS = 60_000;
/** Servers drop a stream that was paused for long, so a fresh one is the usual cure. */
const AT_ONCE = 2;
/** One that answers may have come back just now, so it gets a few more chances before the browser is blamed. */
const AT_MOST = 5;
/** After this nobody may be there anymore, and a film that goes on by itself would count as watched. */
const LONG_MS = 10 * 60_000;

/** What to do about a stream that broke: whether to ask for another, and whose fault it was. One for each player. */
export function recovery(now = Date.now) {
  let failures: number[] = [], converts = false, since: number | null = null;
  return {
    /** Whether this browser said it could play something and then could not, so that the server has to convert it. */
    converts: () => converts,
    /** Another stream was asked for by hand. */
    forget: () => { failures = []; since = null; },
    /** One plays again. */
    works: () => { since = null; },
    /** `unplayable` when it was there, and the browser could not play it. True when another is worth asking for at once, and otherwise the reason comes first. */
    failed(unplayable: boolean): boolean {
      converts ||= unplayable;
      failures = [...failures.filter((t) => now() - t < TOGETHER_MS), now()];
      return failures.length <= AT_ONCE;
    },
    /** What was answered when asked for the reason, if anything was. */
    heard(status: number | undefined): { again: boolean; blamed: "browser" | "server" | null; long: boolean } {
      const playable = status === 200;
      // Zuke is not reached, or it or the media server starts again. Whichever it is, it can be back at any moment.
      // Cloudflare says 520 to 530 while what is behind it is gone.
      if (status === undefined || status >= 502) {
        since ??= now();
        // Says nothing about the browser. Two stay, so that the reason is asked for right away the next time.
        failures = failures.slice(-AT_ONCE);
        converts = false;
        return { again: true, blamed: "server", long: now() - since > LONG_MS };
      }
      since = null;
      const again = playable && failures.length < AT_MOST;
      return { again, blamed: again ? null : playable ? "browser" : "server", long: false };
    },
  };
}
