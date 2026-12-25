/** Whoever asked their phone for less motion gets none. */
export const calm = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
