"use client";

import { useLayoutEffect, useRef, type ComponentProps, type CSSProperties, type KeyboardEvent, type PointerEvent, type ReactNode, type RefObject } from "react";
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
 * their new order once it is let go. `across` is for a list from left to right.
 * What it draws for an item goes on the handle itself, which is all of it.
 */
export function Reorder<T>({ items, idOf, nameOf, onOrder, className, look, lookStyle, box, across, children }: {
  items: T[]; idOf: (item: T) => string; nameOf: (item: T) => string; onOrder: (items: T[]) => void; className?: string; look?: Record<`data-${string}`, string | boolean | undefined>; lookStyle?: CSSProperties;
  box?: RefObject<HTMLUListElement | null>;
  across?: (item: T) => ComponentProps<"button">;
  children?: (item: T, handle: ReactNode) => ReactNode;
}) {
  const own = useRef<HTMLUListElement>(null), list = box ?? own;
  const move = (by: number) => (across ? `translateX(${by}px)` : `translateY(${by}px)`);
  const pulling = useRef(false);
  const latest = useRef({ items, onOrder });
  latest.current = { items, onOrder };
  const moved = (from: number, to: number) => { const all = [...latest.current.items]; all.splice(to, 0, ...all.splice(from, 1)); return all; };

  const pull = (e: PointerEvent<HTMLButtonElement>, from: number) => {
    if (e.button !== 0 || pulling.current) return;
    pulling.current = true;
    const handle = e.currentTarget, ul = list.current!, rows = [...ul.children] as HTMLElement[], row = rows[from]!;
    handle.setPointerCapture(e.pointerId);
    const spots = rows.map((r) => { const [top, height] = across ? [r.offsetLeft, r.offsetWidth] : [r.offsetTop, r.offsetHeight]; return { top, height, end: top + height }; });
    const at = (p: { clientX: number; clientY: number }) => (across ? p.clientX : p.clientY), scrolled = () => (across ? 0 : scrollY);
    const own = spots[from]!, began = at(e) + scrolled();
    let y = at(e), to = from, frame = 0;
    ul.toggleAttribute("data-sorting", true);
    row.toggleAttribute("data-pulled", true);
    const place = () => {
      const by = Math.min(Math.max(y + scrolled() - began, spots[0]!.top - own.top), spots.at(-1)!.end - own.end);
      row.style.transform = move(by);
      const middle = (i: number) => spots[i]!.top + spots[i]!.height / 2;
      let place = from;
      while (place > 0 && own.top + by < middle(place - 1)) place--;
      while (place < rows.length - 1 && own.end + by > middle(place + 1)) place++;
      if (place === to) return;
      to = place;
      rows.forEach((r, i) => { if (i !== from) r.style.transform = i > from && i <= to ? move(-own.height) : i < from && i >= to ? move(own.height) : ""; });
    };
    const scroll = () => {
      const near = y < EDGE.top ? (y - EDGE.top) / EDGE.top : y > innerHeight - EDGE.bottom ? (y - innerHeight + EDGE.bottom) / EDGE.bottom : 0;
      if (near) { scrollBy({ top: Math.max(-1, Math.min(1, near)) * FASTEST, behavior: "instant" }); place(); }
      frame = requestAnimationFrame(scroll);
    };
    if (!across) frame = requestAnimationFrame(scroll);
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
      row.animate({ transform: move(spot) }, { duration: LANDS_MS, easing: "ease-out", fill: "forwards" }).finished.then((a) => { done(); a.cancel(); }, done);
    };
    handle.addEventListener("pointermove", (m: globalThis.PointerEvent) => { y = at(m); place(); }, { signal });
    handle.addEventListener("pointerup", () => end(true), { signal });
    handle.addEventListener("pointercancel", () => end(false), { signal });
  };

  /** Moved by its key, a row takes its handle along, which loses the focus on the way. */
  const refocus = useRef<string | null>(null);
  useLayoutEffect(() => {
    if (refocus.current === null) return;
    list.current?.querySelector<HTMLElement>(`:scope > li:nth-child(${items.findIndex((i) => idOf(i) === refocus.current) + 1}) .handle`)?.focus();
    refocus.current = null;
  }, [items, idOf, list]);
  const press = (e: KeyboardEvent, item: T, from: number) => {
    const to = from + ({ [across ? "ArrowLeft" : "ArrowUp"]: -1, [across ? "ArrowRight" : "ArrowDown"]: 1 }[e.key] ?? 0);
    if (to === from) return;
    e.preventDefault();
    if (to < 0 || to >= items.length) return;
    refocus.current = idOf(item);
    onOrder(moved(from, to));
    say(`${to + 1} of ${items.length}`);
  };

  return (
    <ul ref={list} className={className} {...look} style={{ position: "relative", ...lookStyle }}>
      {items.map((item, i) => {
        const { className: more, children: drawn = <Icon d={ICON.grip} size={20} />, ...rest } = across?.(item) ?? {};
        const handle = <button type="button" className={more ? `handle ${more}` : "handle"} aria-label={`Move ${nameOf(item)}`} title="Move" onPointerDown={(e) => pull(e, i)} onKeyDown={(e) => press(e, item, i)} {...rest}>{drawn}</button>;
        return <li key={idOf(item)} data-tab={across && idOf(item)}>{children ? children(item, handle) : handle}</li>;
      })}
    </ul>
  );
}
