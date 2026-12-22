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
