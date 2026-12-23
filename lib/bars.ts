/**
 * The days under each bar of the dashboard's graph, oldest first. A bar is a day up to a month. Beyond that a bar
 * per day would be thinner than a finger, so a week, counted back from the last day so the last bar is a full one.
 * The graph and the cards that follow a picked bar both group days this way, so they agree on what a bar covers.
 */
export function bars<T>(days: T[]): T[][] {
  if (days.length <= 31) return days.map((d) => [d]);
  const out: T[][] = [];
  for (let end = days.length; end > 0; end -= 7) out.unshift(days.slice(Math.max(0, end - 7), end));
  return out;
}

/** A bar as the graph draws it: the days it covers, counted from 1970, and its edges in percent of the graph. */
export type Spot = { first: number; last: number; left: number; width: number; height: number };

/** How far off the side of the graph a bar can wait or leave, in percent. Any farther and it would only be a blur. */
const OUTSIDE = 40;

/**
 * Where a graph drawn as `shown` has the days of `bar`: a day sits on its week, and a week in the middle of its seven
 * days, at its own width. As wide as all seven, it would shrink so far that overshooting left nothing of it. Days the graph does not go back to are off its left side, where they would be
 * if it did.
 */
export function spotIn(shown: Spot[], bar: Spot): Spot {
  const start = shown[0], end = shown.at(-1);
  if (!start || !end) return bar;
  const same = shown.filter((s) => s.first <= bar.last && s.last >= bar.first);
  const one = same[0], last = same.at(-1);
  if (one && last) {
    const width = same.length > 1 ? bar.width : one.width;
    return { ...bar, left: (one.left + last.left + last.width - width) / 2, width, height: Math.max(...same.map((s) => s.height)) };
  }
  const day = (end.left + end.width - start.left) / (end.last - start.first + 1);
  const left = start.left + (bar.first - start.first) * day;
  return { ...bar, left: Math.min(100 + OUTSIDE, Math.max(-OUTSIDE - bar.width, left)) };
}
