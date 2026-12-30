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
 * `along` says how many rows go wherever one goes, itself included. `fits` says
 * whether those can go before `next`, and then they land at the closest place
 * where they do.
 */
export function Reorder<T>({ items, idOf, nameOf, onOrder, className, look, lookStyle, box, across, along = () => 1, fits = () => true, children }: {
  items: T[]; idOf: (item: T) => string; nameOf: (item: T) => string; onOrder: (items: T[]) => void; className?: string; look?: Record<`data-${string}`, string | boolean | undefined>; lookStyle?: CSSProperties;
  box?: RefObject<HTMLUListElement | null>;
  across?: (item: T) => ComponentProps<"button">;
  along?: (item: T) => number;
  fits?: (moving: T[], next: T | undefined) => boolean;
  children?: (item: T, handle: ReactNode) => ReactNode;
}) {
  const own = useRef<HTMLUListElement>(null), list = box ?? own;
  const move = (by: number) => (across ? `translateX(${by}px)` : `translateY(${by}px)`);
  const pulling = useRef(false);
  const latest = useRef({ items, onOrder });
  latest.current = { items, onOrder };
  /** Places are counted without the rows that move. */
  const moved = (from: number, to: number) => { const all = [...latest.current.items], going = all.splice(from, along(all[from]!)); all.splice(to, 0, ...going); return all; };
  /** Every place where the row and those that go along can be. */
  const placesOf = (from: number) => {
    const rest = [...items], going = rest.splice(from, along(items[from]!));
    return Array.from({ length: rest.length + 1 }, (_, i) => i).filter((i) => i === from || fits(going, rest[i]));
  };

  const pull = (e: PointerEvent<HTMLButtonElement>, from: number) => {
    if (e.button !== 0 || pulling.current) return;
    pulling.current = true;
    const handle = e.currentTarget, ul = list.current!, rows = [...ul.children] as HTMLElement[], places = placesOf(from);
    const count = along(items[from]!), going = rows.slice(from, from + count), rest = rows.filter((r) => !going.includes(r));
    handle.setPointerCapture(e.pointerId);
    const spotOf = (first: HTMLElement, last = first) => { const [top, end] = across ? [first.offsetLeft, last.offsetLeft + last.offsetWidth] : [first.offsetTop, last.offsetTop + last.offsetHeight]; return { top, end, height: end - top }; };
    const spots = rest.map((r) => spotOf(r)), whole = spotOf(rows[0]!, rows.at(-1)!);
    const at = (p: { clientX: number; clientY: number }) => (across ? p.clientX : p.clientY), scrolled = () => (across ? 0 : scrollY);
    const own = spotOf(going[0]!, going.at(-1)), began = at(e) + scrolled();
    let y = at(e), to = from, frame = 0;
    ul.toggleAttribute("data-sorting", true);
    going.forEach((r, i) => r.setAttribute("data-pulled", i === 0 ? "first" : ""));
    going[0]!.style.setProperty("--pulled", `${own.height}px`);
    const place = () => {
      const by = Math.min(Math.max(y + scrolled() - began, whole.top - own.top), whole.end - own.end);
      for (const r of going) r.style.transform = move(by);
      const middle = (i: number) => spots[i]!.top + spots[i]!.height / 2;
      let over = from;
      if (by < 0) while (over > 0 && own.top + by < middle(over - 1)) over--;
      else while (over < rest.length && own.end + by > middle(over)) over++;
      const place = places.reduce((best, p) => (Math.abs(p - over) < Math.abs(best - over) ? p : best), from);
      if (place === to) return;
      to = place;
      rest.forEach((r, i) => { r.style.transform = i >= from && i < to ? move(-own.height) : i < from && i >= to ? move(own.height) : ""; });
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
      const spot = !lands || to === from ? 0 : to > from ? spots[to - 1]!.end - own.end : spots[to]!.top - own.top;
      const done = () => {
        ul.toggleAttribute("data-sorting", false);
        for (const r of going) r.removeAttribute("data-pulled");
        // In one step, or the rows would show in their old order for a moment.
        if (lands && to !== from) flushSync(() => latest.current.onOrder(moved(from, to)));
        for (const r of rows) r.removeAttribute("style");
        pulling.current = false;
      };
      if (!lands) for (const r of rest) r.style.transform = "";
      if (calm()) return done();
      const landing = going.map((r) => r.animate({ transform: move(spot) }, { duration: LANDS_MS, easing: "ease-out", fill: "forwards" }));
      Promise.all(landing.map((a) => a.finished)).then(() => { done(); for (const a of landing) a.cancel(); }, done);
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
    const by = { [across ? "ArrowLeft" : "ArrowUp"]: -1, [across ? "ArrowRight" : "ArrowDown"]: 1 }[e.key];
    if (!by) return;
    e.preventDefault();
    const places = placesOf(from), at = places.indexOf(from) + by, to = places[at];
    if (to === undefined) return;
    refocus.current = idOf(item);
    onOrder(moved(from, to));
    say(`${at + 1} of ${places.length}`);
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
