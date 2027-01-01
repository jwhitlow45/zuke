"use client";

import Link from "next/link";
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type MouseEvent, type ReactNode, type RefObject } from "react";

/**
 * Two ways of choosing one thing, each with its own look: a segmented control
 * for how a page is shown, and tabs for which part of it is shown. Both move a
 * mark to the choice at once, before the page catches up.
 */

/** Where the mark goes: over whichever child says it is chosen, measured, since labels differ in width. */
export function useMark(box: RefObject<HTMLElement | null>, chosen: unknown) {
  const [mark, setMark] = useState<{ x: number; width: number } | null>(null);
  const [ready, setReady] = useState(false);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const measure = () => {
      const on = el.querySelector<HTMLElement>(":scope > [data-on]");
      setMark(on ? { x: on.offsetLeft, width: on.offsetWidth } : null);
      // A row that scrolls brings the choice into view, without moving the page.
      if (on && (on.offsetLeft < el.scrollLeft || on.offsetLeft + on.offsetWidth > el.scrollLeft + el.clientWidth)) el.scrollTo({ left: on.offsetLeft - 24 });
    };
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(el);
    // The choices too: a count that goes away makes one narrower while the row stays as wide.
    for (const choice of el.querySelectorAll(":scope > :not(.mark)")) watch.observe(choice);
    return () => watch.disconnect();
  }, [box, chosen]);
  // Slides only once it has been placed, so it never flies in from the edge on the first paint.
  useEffect(() => {
    if (!mark || ready) return;
    const frame = requestAnimationFrame(() => setReady(true));
    return () => cancelAnimationFrame(frame);
  }, [mark, ready]);
  return { mark, ready };
}

export const Mark = ({ mark }: { mark: { x: number; width: number } | null }) => (mark ? <span className="mark" aria-hidden style={{ translate: `${mark.x}px 0`, width: mark.width }} /> : null);

/** Follows `value` from the page, but moves as soon as it is tapped. */
function useShown<T>(value: T) {
  const [shown, setShown] = useState(value);
  useEffect(() => setShown(value), [value]);
  return [shown, setShown] as const;
}

/** For one setting with a few answers, such as a time range. `fill` spreads it across the row. */
export function Segmented<T extends string | number | boolean | null>({ label, options, value, onChange, fill = false, style }: {
  label: string;
  /** `name` says what one is that shows only a picture. */
  options: { value: T; label: ReactNode; name?: string; disabled?: boolean }[];
  value: T;
  onChange: (value: T) => void;
  fill?: boolean;
  style?: CSSProperties;
}) {
  const [shown, setShown] = useShown(value);
  const box = useRef<HTMLDivElement>(null);
  const { mark, ready } = useMark(box, shown);
  const choose = (next: T) => {
    setShown(next);
    // Compared with the last tap, not with `value`: that stays behind while a page loads, and going back to it is a choice too.
    if (next !== shown) onChange(next);
  };
  // Arrow keys move the choice, as in any group of radio buttons.
  const move = (e: KeyboardEvent, i: number) => {
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
    if (!step) return;
    e.preventDefault();
    let next = i;
    do next = (next + step + options.length) % options.length; while (options[next]!.disabled);
    choose(options[next]!.value);
    box.current?.querySelectorAll<HTMLElement>(":scope > button")[next]?.focus();
  };
  return (
    <div ref={box} role="radiogroup" aria-label={label} className={fill ? "segmented fill" : "segmented"} data-ready={ready || undefined} style={style}>
      <Mark mark={mark} />
      {options.map((o, i) => {
        const on = o.value === shown;
        return (
          <button key={String(o.value)} type="button" role="radio" disabled={o.disabled} aria-checked={on} aria-label={o.name} title={o.name} data-on={on || undefined} tabIndex={on ? 0 : -1} onClick={() => choose(o.value)} onKeyDown={(e) => move(e, i)}>
            {o.label}
          </button>
        );
      })}
    </div>
  );
}

/** The same look for several of a few things at once. One that is `fixed` is on and stays on. `grade` colors it as the answer of a flashcard. */
export function Several({ label, options, onTurn }: { label: string; options: { value: string; on: boolean; fixed: boolean; grade: string }[]; onTurn: (value: string, on: boolean) => void }) {
  return (
    <div role="group" aria-label={label} className="segmented fill several">
      {options.map(({ value, on, fixed, grade }) => <button key={value} type="button" data-grade={grade} aria-pressed={on} disabled={fixed} onClick={() => onTurn(value, !on)}>{value}</button>)}
    </div>
  );
}

/** A click that opens a link in another tab or window leaves this page as it is. */
export const opensElsewhere = (e: MouseEvent) => e.metaKey || e.ctrlKey || e.shiftKey || e.altKey;

export type Tab = { id: string; label: ReactNode; href?: string; badge?: ReactNode };

/** Parts of a page, or pages of one place. With `href`s they are links, otherwise buttons that call `onSelect`. */
export function TabStrip({ label, tabs, current, onSelect, style }: { label: string; tabs: Tab[]; current: string; onSelect?: (id: string) => void; style?: CSSProperties }) {
  const [shown, setShown] = useShown(current);
  const box = useRef<HTMLElement>(null);
  const { mark, ready } = useMark(box, shown);
  const links = tabs.some((t) => t.href);
  const inside = (t: Tab) => <>{t.label}{t.badge}</>;
  const row = tabs.map((t) => {
    const on = t.id === shown;
    return t.href ? (
      <Link key={t.id} href={t.href} aria-current={on ? "page" : undefined} data-on={on || undefined} onClick={(e) => { if (!opensElsewhere(e)) setShown(t.id); }}>{inside(t)}</Link>
    ) : (
      <button key={t.id} type="button" aria-pressed={on} data-on={on || undefined} onClick={() => { setShown(t.id); onSelect?.(t.id); }}>{inside(t)}</button>
    );
  });
  const props = { className: "tabs", "data-ready": ready || undefined, style };
  return links ? (
    <nav ref={box} aria-label={label} {...props}><Mark mark={mark} />{row}</nav>
  ) : (
    <div ref={box as RefObject<HTMLDivElement>} role="group" aria-label={label} {...props}><Mark mark={mark} />{row}</div>
  );
}
