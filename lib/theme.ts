import type { Category } from "./categories";

/**
 * Design tokens. The actual colors are CSS variables from lib/themes.ts, because
 * the theme and light and dark mode swap them.
 *
 * Zuke means pickled, so the first palette is a plate of them: rice for the
 * ground, and one pickle for each kind of immersion. The order below was checked
 * with a color blindness validator in both modes. Changing a color or the order
 * means checking again.
 */
export const C = {
  ground: "var(--ground)",
  surface: "var(--surface)",
  sunken: "var(--sunken)",
  line: "var(--line)",
  lineStrong: "var(--line-strong)",
  text: "var(--text)",
  muted: "var(--muted)",
  accent: "var(--accent)",
  onAccent: "var(--on-accent)",
  accentWash: "var(--accent-wash)",
  bar: "var(--bar)",
  barPlace: "var(--bar-place)",
  /** Quiet text that a bar can pass behind. */
  mutedOnBar: "color-mix(in oklab, var(--muted) 74%, var(--text))",
  danger: "var(--danger)",
  good: "var(--good)",
} as const;

/** For what is shown but left out of the time. */
export const muted = (color: string) => `color-mix(in oklab, ${color} 35%, var(--surface))`;

export const CATEGORY_COLOR: Record<Category, string> = {
  watching: "var(--stat-1)",
  listening: "var(--stat-2)",
  reading: "var(--stat-3)",
  study: "var(--stat-4)",
  speaking: "var(--stat-5)",
};

/** What is drawn on top of those. */
export const ON_CATEGORY: Record<Category, string> = {
  watching: "var(--on-stat-1)",
  listening: "var(--on-stat-2)",
  reading: "var(--on-stat-3)",
  study: "var(--on-stat-4)",
  speaking: "var(--on-stat-5)",
};

export const R = { card: 18, control: 12, pill: 999 } as const;
