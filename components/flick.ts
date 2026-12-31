/** How a finger lets go of what it pulls down: a menu at the bottom, or the page of a video. */

/** Let go this far down, or this fast, in pixels and pixels per millisecond, and it leaves. */
export const FAR_ENOUGH = 80, FAST_ENOUGH = 0.35;
export const leaves = (at: number, pulled: number, speed: number) => at > FAR_ENOUGH || (pulled > 24 && speed > FAST_ENOUGH);

/** The speed is that of the last moment before letting go. One touch event alone is too jumpy to judge by. */
const LAST_MOMENT = 100;

/** Follows a finger for as long as it is down. */
export function trail() {
  let path: { to: number; at: number }[] = [];
  return {
    clear: () => { path = []; },
    add: (to: number, at: number) => { path = [...path.filter((p) => at - p.at < LAST_MOMENT), { to, at }]; },
    /** Measured up to the release, so holding still first does not count as a flick. */
    speed: (at: number) => {
      const recent = path.filter((p) => at - p.at < LAST_MOMENT);
      return recent.length > 1 ? (recent.at(-1)!.to - recent[0]!.to) / Math.max(1, at - recent[0]!.at) : 0;
    },
  };
}
