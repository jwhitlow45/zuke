import { timingOf } from "./fold";

/** Anki hides a field written as `{{hint:Field}}` until a link before it is tapped, with a script in the link that names what it shows. No script of a card runs here, so it becomes a fold like those that decks bring themselves. */
export function foldHints(read: Document): void {
  for (const link of read.querySelectorAll("a[onclick]")) {
    const id = /getElementById\(\s*["']([^"']+)["']\s*\)/.exec(link.getAttribute("onclick")!)?.[1], hidden = id ? read.getElementById(id) : null;
    if (!hidden || hidden.style.display !== "none" || hidden.contains(link)) continue;
    const fold = read.createElement("details"), label = read.createElement("summary");
    fold.className = link.className;
    fold.dataset.hint = "";
    label.append(...link.childNodes);
    fold.append(label, ...hidden.childNodes);
    hidden.remove();
    link.replaceWith(fold);
  }
}

/** Whether something is in a fold that is shut. It has a place on the page all the same. */
export const isFolded = (el: Element) => el.matches("details:not([open])") || el.closest("details:not([open]) > :not(summary)") !== null;

/** Opens or shuts a fold. What is under it slides, moved by transforms for the same reason as in `fold.ts`. */
export function turnFold(fold: HTMLDetailsElement): void {
  const below: Element[] = [], style = getComputedStyle(fold), { duration, easing } = timingOf(style), size = Number(style.getPropertyValue("--card-size")) || 1;
  for (let el: Element | null = fold; el; el = el.parentElement) for (let next = el.nextElementSibling; next; next = next.nextElementSibling) below.push(next);
  const tops = () => below.map((el) => el.getBoundingClientRect().top), before = tops();
  fold.open = !fold.open;
  const after = tops();
  below.forEach((el, i) => { if (before[i] !== after[i]) el.animate({ translate: [`0 ${(before[i]! - after[i]!) / size}px`, "0 0"] }, { duration, easing }); });
  if (fold.open) for (const el of fold.children) if (el.localName !== "summary") el.animate({ opacity: [0, 1], translate: ["0 -8px", "0 0"] }, { duration, easing });
}
