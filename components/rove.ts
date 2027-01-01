import type { KeyboardEvent } from "react";

/** A row or a grid of buttons as one stop for the Tab key. The arrow keys go from one to the next, and the caller says which one Tab comes to. */
export function rove(e: KeyboardEvent<HTMLElement>) {
  const all = [...e.currentTarget.querySelectorAll<HTMLElement>("button:not(:disabled), a[role=menuitem]")], at = all.indexOf(e.target as HTMLElement), here = all[at];
  if (!here || e.metaKey || e.ctrlKey || e.altKey) return;
  const row = (by: 1 | -1) => {
    const far = (b: HTMLElement) => (b.offsetTop - here.offsetTop) * by;
    const next = Math.min(...all.map(far).filter((f) => f > 0)), aside = (b: HTMLElement) => Math.abs(b.offsetLeft - here.offsetLeft);
    return all.filter((b) => far(b) === next).sort((a, b) => aside(a) - aside(b))[0];
  };
  const to = ({ ArrowRight: () => all[at + 1], ArrowLeft: () => all[at - 1], ArrowDown: () => row(1), ArrowUp: () => row(-1), Home: () => all[0], End: () => all.at(-1) } as Record<string, () => HTMLElement | undefined>)[e.key]?.();
  if (!to) return;
  e.preventDefault();
  to.focus();
}
