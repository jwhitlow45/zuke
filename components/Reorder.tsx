"use client";

import { useLayoutEffect, useRef, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { calm } from "./calm";
import { Icon, ICON } from "./Icon";
import { say } from "./say";

/** How close to an edge of the screen a row is pulled for the page to scroll along. The tab bar takes up some of the lower one. */
const EDGE = { top: 90, bottom: 140 };
const FASTEST = 14;
const LANDS_MS = 170;

/**
 * A list somebody puts in order, by pulling a row at its handle or with the
 * arrow keys on it. While one is pulled, only styles change: the rows are given
 * their new order once it is let go.
 */
export function Reorder<T>({ items, idOf, nameOf, onOrder, className, children }: { items: T[]; idOf: (item: T) => string; nameOf: (item: T) => string; onOrder: (items: T[]) => void; className?: string; children: (item: T, handle: ReactNode) => ReactNode }) {
  const list = useRef<HTMLUListElement>(null);
  const pulling = useRef(false);
  const latest = useRef({ items, onOrder });
  latest.current = { items, onOrder };
  const moved = (from: number, to: number) => { const all = [...latest.current.items]; all.splice(to, 0, ...all.splice(from, 1)); return all; };

  const pull = (e: PointerEvent<HTMLButtonElement>, from: number) => {
    if (e.button !== 0 || pulling.current) return;
    pulling.current = true;
    const handle = e.currentTarget, ul = list.current!, rows = [...ul.children] as HTMLElement[], row = rows[from]!;
    handle.setPointerCapture(e.pointerId);
    const spots = rows.map((r) => ({ top: r.offsetTop, height: r.offsetHeight, end: r.offsetTop + r.offsetHeight }));
    const own = spots[from]!, began = e.clientY + scrollY;
    let y = e.clientY, to = from, frame = 0;
    ul.toggleAttribute("data-sorting", true);
    row.toggleAttribute("data-pulled", true);
    const place = () => {
      const by = Math.min(Math.max(y + scrollY - began, spots[0]!.top - own.top), spots.at(-1)!.end - own.end);
      row.style.transform = `translateY(${by}px)`;
      const middle = (i: number) => spots[i]!.top + spots[i]!.height / 2;
      let at = from;
      while (at > 0 && own.top + by < middle(at - 1)) at--;
      while (at < rows.length - 1 && own.end + by > middle(at + 1)) at++;
      if (at === to) return;
      to = at;
      rows.forEach((r, i) => { if (i !== from) r.style.transform = i > from && i <= to ? `translateY(${-own.height}px)` : i < from && i >= to ? `translateY(${own.height}px)` : ""; });
    };
    const scroll = () => {
      const near = y < EDGE.top ? (y - EDGE.top) / EDGE.top : y > innerHeight - EDGE.bottom ? (y - innerHeight + EDGE.bottom) / EDGE.bottom : 0;
      if (near) { scrollBy({ top: Math.max(-1, Math.min(1, near)) * FASTEST, behavior: "instant" }); place(); }
      frame = requestAnimationFrame(scroll);
    };
    frame = requestAnimationFrame(scroll);
    const listening = new AbortController(), { signal } = listening;
    const end = (lands: boolean) => {
      listening.abort();
      cancelAnimationFrame(frame);
      const spot = !lands ? 0 : to > from ? spots[to]!.end - own.end : spots[to]!.top - own.top;
      const done = () => {
        ul.toggleAttribute("data-sorting", false);
        row.toggleAttribute("data-pulled", false);
        // In one step, or the rows would show in their old order for a moment.
        if (lands && to !== from) flushSync(() => latest.current.onOrder(moved(from, to)));
        for (const r of rows) r.style.transform = "";
        pulling.current = false;
      };
      if (!lands) for (const r of rows) if (r !== row) r.style.transform = "";
      if (calm()) return done();
      row.animate({ transform: `translateY(${spot}px)` }, { duration: LANDS_MS, easing: "ease-out", fill: "forwards" }).finished.then((a) => { done(); a.cancel(); }, done);
    };
    handle.addEventListener("pointermove", (m: globalThis.PointerEvent) => { y = m.clientY; place(); }, { signal });
    handle.addEventListener("pointerup", () => end(true), { signal });
    handle.addEventListener("pointercancel", () => end(false), { signal });
  };

  /** Moved by its key, a row takes its handle along, which loses the focus on the way. */
  const refocus = useRef<string | null>(null);
  useLayoutEffect(() => {
    if (refocus.current === null) return;
    list.current?.querySelector<HTMLElement>(`:scope > li:nth-child(${items.findIndex((i) => idOf(i) === refocus.current) + 1}) .handle`)?.focus();
    refocus.current = null;
  }, [items, idOf]);
  const press = (e: KeyboardEvent, item: T, from: number) => {
    const to = from + ({ ArrowUp: -1, ArrowDown: 1 }[e.key] ?? 0);
    if (to === from) return;
    e.preventDefault();
    if (to < 0 || to >= items.length) return;
    refocus.current = idOf(item);
    onOrder(moved(from, to));
    say(`${to + 1} of ${items.length}`);
  };

  return (
    <ul ref={list} className={className} style={{ position: "relative" }}>
      {items.map((item, i) => (
        <li key={idOf(item)}>
          {children(item, <button type="button" className="handle" aria-label={`Move ${nameOf(item)}`} title="Move" onPointerDown={(e) => pull(e, i)} onKeyDown={(e) => press(e, item, i)}><Icon d={ICON.grip} size={20} /></button>)}
        </li>
      ))}
    </ul>
  );
}
