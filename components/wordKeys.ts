"use client";

import { useEffect, useRef, type RefObject } from "react";
import { byKeys } from "./focus";

/** For whoever hears where they are instead of trying the keys. */
export const KEYS = "Arrow keys go through the words.";

const LINE = "[data-line]";
const IN_LINE = "button, [role=button]";

const itemsOf = (line: Element) => [...line.querySelectorAll<HTMLElement>(IN_LINE)];
const isButton = (el: Element) => el.tagName === "BUTTON";

/** Going up or down: what is in the next row of the text, or the time of the next line from the time of this one. */
function beside(lines: Element[], at: number, item: HTMLElement, by: 1 | -1): HTMLElement | undefined {
  const { left, top, height } = item.getClientRects()[0] ?? item.getBoundingClientRect();
  for (let i = isButton(item) ? at + by : at; lines[i]; i += by) {
    const further = itemsOf(lines[i]!).filter((el) => isButton(el) === isButton(item)).map((el) => ({ el, box: el.getClientRects()[0] ?? el.getBoundingClientRect() })).filter(({ box }) => (box.top - top) * by > height / 2);
    if (!further.length) continue;
    const row = Math.min(...further.map(({ box }) => Math.abs(box.top - top)));
    return further.filter(({ box }) => Math.abs(box.top - top) < row + height / 2).reduce((a, b) => (Math.abs(b.box.left - left) < Math.abs(a.box.left - left) ? b : a)).el;
  }
}

/**
 * Lines with a button for each word are one stop for the Tab key, or nobody
 * would ever get past them. The arrow keys go through the words, and only for
 * somebody who came with a key: after a click they still move the video.
 */
export function useWordKeys(list: RefObject<HTMLElement | null>, there: boolean, onMove?: () => void) {
  const moved = useRef(onMove);
  moved.current = onMove;
  useEffect(() => {
    const box = list.current;
    if (!box) return;
    let last: HTMLElement | null = null, came = false;
    const inSight = (el: Element | null | undefined) => {
      if (!el?.isConnected) return false;
      const { top, bottom } = el.getBoundingClientRect(), around = box.getBoundingClientRect();
      return top >= around.top - 1 && bottom <= around.bottom + 1;
    };
    const go = (to: HTMLElement | null | undefined) => {
      if (!to) return;
      to.focus({ preventScroll: true });
      moved.current?.();
      if (inSight(to)) return;
      const line = to.getBoundingClientRect(), around = box.getBoundingClientRect();
      box.scrollBy({ top: line.top - around.top - around.height / 3 });
    };
    const start = () => {
      const active = box.querySelector<HTMLElement>('[role=button][data-active="true"]');
      if (active) return active;
      if (inSight(last)) return last;
      const lines = [...box.querySelectorAll(LINE)], current = box.querySelector(`${LINE}[data-current]`);
      const line = inSight(current) ? current : lines.find((l) => inSight(itemsOf(l)[0]));
      return (line && itemsOf(line)[0]) ?? box.querySelector<HTMLElement>(`${LINE} :is(${IN_LINE})`);
    };
    const enter = (e: FocusEvent) => {
      came = byKeys();
      if (e.target !== box) { last = e.target as HTMLElement; box.tabIndex = -1; }
      else if (came) go(start());
    };
    const leave = (e: FocusEvent) => { if (!box.contains(e.relatedTarget as Node | null)) box.tabIndex = 0; };
    // Whatever had the focus can be gone, which nothing tells.
    const back = () => { if (!box.contains(document.activeElement)) box.tabIndex = 0; };
    const key = (e: KeyboardEvent) => {
      const item = (e.target as Element).closest<HTMLElement>(IN_LINE), line = item?.closest(LINE);
      if (!came || !item || !line || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return;
      const by = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 0;
      if (!by) return;
      // Not for the video as well.
      e.preventDefault();
      e.stopPropagation();
      const lines = [...box.querySelectorAll(LINE)], at = lines.indexOf(line);
      if (e.key === "ArrowDown" || e.key === "ArrowUp") return go(beside(lines, at, item, by));
      const here = itemsOf(line), next = here[here.indexOf(item) + by];
      if (next) return go(next);
      for (let i = at + by; lines[i]; i += by) { const there = itemsOf(lines[i]!).at(by > 0 ? 0 : -1); if (there) return go(there); }
    };
    box.addEventListener("focusin", enter);
    box.addEventListener("focusout", leave);
    box.addEventListener("keydown", key);
    document.addEventListener("keydown", back, true);
    return () => { box.removeEventListener("focusin", enter); box.removeEventListener("focusout", leave); box.removeEventListener("keydown", key); document.removeEventListener("keydown", back, true); };
  }, [list, there]);
}
