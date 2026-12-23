import { useLayoutEffect, useRef, type RefObject } from "react";
import { spotIn, type Spot } from "@/lib/bars";

/** --settle in app/globals.css, for what moves by script. */
export const SETTLE = "cubic-bezier(.3, 1.25, .5, 1)";
const TIME = 480;
/** How long an old date takes to fade. */
const GONE = 110;

type Moves = { slide?: Animation; rise?: Animation };
type Drawn = { id: string; el: HTMLElement; label?: HTMLElement; to: Spot; from: Spot } & Moves;
/** A line across the graph or its label. `to` and `from` are heights, 1 being the top of the graph. */
type Mark = { seconds: number; box: HTMLElement; to: number; from: number; slide?: Animation };
type Drawing = { key: string; plot: HTMLElement; top: number; bars: Drawn[]; marks: Map<HTMLElement, Mark> };

/** How far along a move is as it looks, so more than 1 while it overshoots. One that has ended counts as there. */
const along = (move?: Animation) => move?.effect?.getComputedTiming().progress ?? 1;
/**
 * As lively as --spring in app/globals.css for a short way. An overshoot grows with the way, though, and bars can cross
 * the whole graph, so the farther the farthest one goes, the less it is. It passes its mark by 3.5% of the graph at most.
 */
const springFor = (way: number) => `cubic-bezier(.3, ${(1.18 + 3.9 * Math.min(0.14, 3.5 / Math.max(1, way))).toFixed(3)}, .5, 1)`;
const between = (from: number, to: number, at: number) => from + (to - from) * at;
const sides = (s: Spot) => ({ left: `${s.left}%`, width: `${s.width}%` });
const rises = (s: Spot) => ({ height: `${s.height}%` });
/** A line from another scale can be far above the graph. It fades in or out close to the top instead. */
const near = (at: number) => Math.min(1.05, at);

/** Where a bar is on screen right now, so a change that comes mid-slide carries on from there. */
const seen = ({ from, to, slide, rise }: Drawn): Spot => ({
  ...to,
  left: between(from.left, to.left, along(slide)),
  width: between(from.width, to.width, along(slide)),
  height: between(from.height, to.height, along(rise)),
});

/** A stand-in for something React has taken off the page, there only to be seen leaving. */
function leaving(el: HTMLElement, box: HTMLElement, frames: Keyframe[], timing: KeyframeAnimationOptions) {
  const copy = el.cloneNode(true) as HTMLElement;
  for (const name of ["data-bar", "data-bar-label", "data-at"]) copy.removeAttribute(name);
  for (const grown of copy.querySelectorAll(".grow-up")) grown.classList.remove("grow-up");
  copy.dataset.leaving = "";
  copy.inert = true;
  // First, so it passes behind what is staying.
  box.prepend(copy);
  copy.animate(frames, timing).finished.then(() => copy.remove(), () => copy.remove());
  return copy;
}

/**
 * Slides the graph's bars to their new places when it shows other days, as if it zoomed. Each starts from the bars that
 * had its days: a week gathers its seven days, days spread out of their week, and days from before the graph began come
 * in from the left. All of them take the same time, so the ones with farther to go move faster, and they overshoot and
 * settle as the mark of a Segmented does. The lines across the graph move to the new scale with them.
 */
export function useBarSlide(figure: RefObject<HTMLElement | null>, bars: (Spot & { id: string })[], top: number, goal: number) {
  const was = useRef<Drawing | null>(null);
  useLayoutEffect(() => {
    const root = figure.current;
    const plot = root?.querySelector<HTMLElement>("[data-plot]");
    if (!root || !plot) { was.current = null; return; }
    const before = was.current?.plot === plot ? was.current : null;
    const key = JSON.stringify([top, goal, bars]);
    if (before?.key === key) return;

    const find = (name: string) => new Map([...root.querySelectorAll<HTMLElement>(`[data-${name}]`)].map((el) => [el.getAttribute(`data-${name}`)!, el]));
    const els = find("bar"), labels = find("bar-label");
    const drawn: Drawn[] = bars.map((b) => ({ id: b.id, el: els.get(b.id)!, label: labels.get(b.id), to: b, from: b }));
    const marks = new Map([...root.querySelectorAll<HTMLElement>("[data-at]")].map((el): [HTMLElement, Mark] => {
      const seconds = Number(el.dataset.at);
      return [el, { seconds, box: el.parentElement!, to: seconds / top, from: seconds / top }];
    }));
    was.current = { key, plot, top, bars: drawn, marks };
    if (!before || matchMedia("(prefers-reduced-motion: reduce)").matches) return;

    const shown = before.bars.map(seen);
    const old = new Map(before.bars.map((b, i) => [b.id, { ...b, at: shown[i]! }]));
    for (const b of drawn) b.from = old.get(b.id)?.at ?? spotIn(shown, b.to);
    const spring = { duration: TIME, easing: springFor(Math.max(...drawn.map((b) => Math.abs(b.from.left - b.to.left)))) };
    const settle = { duration: TIME, easing: SETTLE };
    for (const el of root.querySelectorAll("[data-leaving]")) el.remove();

    for (const b of drawn) {
      const fill = b.el.firstElementChild as HTMLElement;
      const known = old.get(b.id);
      // Also stops a new bar from growing in as it does when the page opens.
      for (const move of [...b.el.getAnimations(), ...fill.getAnimations(), ...(b.label?.getAnimations() ?? [])]) move.cancel();
      if (b.from.left !== b.to.left || b.from.width !== b.to.width) {
        b.slide = b.el.animate([sides(b.from), sides(b.to)], spring);
        b.label?.animate([sides(b.from.left < 0 ? b.to : b.from), sides(b.to)], spring);
      }
      // After the old ones are gone, because two dates in one place cannot be read.
      if (!known?.label) b.label?.animate({ opacity: [0, 1] }, { duration: TIME / 2, delay: GONE, fill: "backwards" });
      if (b.from.height !== b.to.height) b.rise = fill.animate([rises(b.from), rises(b.to)], settle);
    }
    const now = drawn.map((b) => b.to), fade = { duration: GONE, easing: "ease-out" };
    const labelRow = drawn.find((b) => b.label)?.label?.parentElement;
    for (const b of old.values()) {
      const kept = drawn.find((d) => d.id === b.id);
      const over = now.filter((n) => n.first <= b.to.last && n.last >= b.to.first).length;
      const to = spotIn(now, b.to);
      // A week that splits up is already seen leaving, as its days.
      if (!kept && over < 2) {
        const copy = leaving(b.el, plot, [sides(b.at), sides(to)], spring);
        (copy.firstElementChild as HTMLElement).animate([rises(b.at), rises(to)], { ...settle, fill: "forwards" });
        // Gone by the time it is behind the bar it became part of, where its colors would show at the edges.
        copy.animate({ opacity: [1, 0] }, { duration: TIME / 2, easing: "ease-in", fill: "forwards" });
      }
      if (b.label && !kept?.label && labelRow) leaving(b.label, labelRow, [{ opacity: 1 }, { opacity: 0 }], fade);
    }

    const height = plot.clientHeight;
    const drop = (from: number, to: number) => `translateY(${(from - to) * height}px)`;
    for (const [el, m] of marks) {
      const known = before.marks.get(el);
      m.from = known ? between(known.from, known.to, along(known.slide)) : near(m.seconds / before.top);
      for (const move of el.getAnimations()) move.cancel();
      if (known && m.from === m.to) continue;
      m.slide = el.animate([{ transform: drop(m.to, m.from), opacity: known ? 1 : 0 }, { transform: "none", opacity: 1 }], settle);
    }
    for (const [el, m] of before.marks) {
      if (marks.has(el)) continue;
      leaving(el, m.box, [{ transform: "none", opacity: 1 }, { opacity: 0, offset: 0.6 }, { transform: drop(m.to, near(m.seconds / top)), opacity: 0 }], settle);
    }
  });
}
