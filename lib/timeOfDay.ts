/** When in the day somebody's time is, a number of seconds for each hour. */

/** The fewest hours in a row with at least half of the time in them, by where they start in the list. Null when no part of the day stands out. */
export function mostlyIn(seconds: number[]): { from: number; hours: number } | null {
  const total = seconds.reduce((a, b) => a + b, 0), LONGEST = 6;
  if (total <= 0) return null;
  for (let hours = 1; hours <= LONGEST; hours++) {
    const sums = seconds.map((_, i) => Array.from({ length: hours }, (_, k) => seconds[(i + k) % seconds.length]!).reduce((a, b) => a + b, 0));
    const best = Math.max(...sums);
    if (best >= total / 2) return { from: sums.indexOf(best), hours };
  }
  return null;
}

const half = (hour: number) => (hour % 24 < 12 ? "am" : "pm");
/** "9 pm" */
export const hourName = (hour: number) => `${hour % 12 || 12}\u00a0${half(hour)}`;
/** "8 to 11 pm", or "11 pm to 1 am" */
export const hoursName = (from: number, to: number) => `${half(from) === half(to) ? from % 12 || 12 : hourName(from)}\u00a0to\u00a0${hourName(to)}`;
