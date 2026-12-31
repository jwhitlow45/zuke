/** Failures further apart than this have nothing to do with each other, if a stream has loaded in between. */
const TOGETHER_MS = 60_000;
/** Servers drop a stream that was paused for long, so a fresh one is the usual cure. */
const AT_ONCE = 2;
/** One that answers may have come back just now, so it gets a few more chances before the browser is blamed. */
const AT_MOST = 5;
/** After this nobody may be there anymore, and a film that goes on by itself would count as watched. */
const LONG_MS = 10 * 60_000;

/** Whose fault it was. `unclear` is what Safari says both of a format it does not know and of a server that refuses. */
export type Broken = "server" | "browser" | "unclear";

/** What to do about a stream that broke: whether to ask for another, and whose fault it was. One for each player. */
export function recovery(now = Date.now) {
  let failures: number[] = [], converts = false, there = false, since: number | null = null, loaded = 0;
  return {
    /** Whether this browser said it could play something and then could not, so that the server has to convert it. */
    converts: () => converts,
    /** Somebody pressed play, so the video may start by itself again. */
    here: () => { since = null; },
    /** Another stream is worth asking for, whatever became of the ones before. */
    forget: () => { failures = []; },
    /** A stream is there. True when that took so long that somebody has to start it. */
    loads(): boolean {
      const long = since !== null && now() - since > LONG_MS;
      since = null;
      there = false;
      loaded = now();
      return long;
    },
    /** An unclear one counts against the browser once the server is known to be there. True when another is worth asking for at once, and otherwise the reason comes first. */
    failed(by: Broken): boolean {
      if (by === "browser" || (by === "unclear" && there)) converts = true;
      since ??= now();
      failures = [...failures.filter((t) => t > loaded || now() - t < TOGETHER_MS), now()];
      return failures.length <= AT_ONCE;
    },
    /** What was answered when asked for the reason, if anything was. */
    heard(status: number | undefined): { again: boolean; blamed: "browser" | "server" | null } {
      const playable = status === 200;
      // Zuke is not reached, or it or the media server starts again. Whichever it is, it can be back at any moment.
      // Cloudflare says 520 to 530 while what is behind it is gone.
      if (status === undefined || status >= 502) {
        // Says nothing about the browser. Two stay, so that the reason is asked for right away the next time.
        failures = failures.slice(-AT_ONCE);
        converts = there = false;
        return { again: true, blamed: "server" };
      }
      there = playable;
      const again = playable && failures.length < AT_MOST;
      return { again, blamed: again ? null : playable ? "browser" : "server" };
    },
  };
}
