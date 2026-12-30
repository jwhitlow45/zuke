"use client";

import Link from "next/link";
import type { FocusEvent, MouseEvent, ReactNode, UIEvent } from "react";
import { calm } from "./calm";
import { Icon } from "./Icon";

/** `name` is read out in place of the label, which does not say what it is for. */
export type SwipeOption = { icon: string; label: string; name: string; href: string; onClick?: () => void };

/** The row that shows its options. There is never more than one. */
let aside: HTMLElement | null = null;
/** Rows on their way back. They scroll too, and must not pass for one that somebody pulls, or they would put that one back in turn. */
const closing = new WeakSet<HTMLElement>();

const pressed = (e: PointerEvent) => { if (aside && !aside.contains(e.target as Node)) close(aside); };
function show(row: HTMLElement | null): void {
  aside = row;
  document[row ? "addEventListener" : "removeEventListener"]("pointerdown", pressed as EventListener, true);
}

function close(row: HTMLElement): void {
  if (aside === row) show(null);
  // One that is shut already would never say that it has arrived.
  if (row.scrollLeft <= 1) return;
  closing.add(row);
  row.scrollTo({ left: 0, behavior: calm() ? "instant" : "smooth" });
}
/** Somebody has taken hold of it, on its way back or not. */
const held = (e: UIEvent<HTMLElement>) => void closing.delete(e.currentTarget);

function scrolled({ currentTarget: row }: UIEvent<HTMLElement>): void {
  if (row.scrollLeft <= 1) {
    closing.delete(row);
    if (aside === row) show(null);
  } else if (aside !== row && !closing.has(row)) {
    if (aside) close(aside);
    show(row);
  }
}

/** With its options in view, a tap on what is left of the row puts it back and opens nothing. */
function tapped(e: MouseEvent<HTMLElement>): void {
  const row = e.currentTarget.parentElement!;
  if (row.scrollLeft < 8) return;
  e.preventDefault();
  e.stopPropagation();
  close(row);
}

function left(e: FocusEvent<HTMLElement>): void {
  if (e.relatedTarget && !e.currentTarget.contains(e.relatedTarget)) close(e.currentTarget);
}

/**
 * A row in a list that is pulled to the left for what else can be done with it.
 * It scrolls sideways, so the browser does the pulling, for a finger as for a
 * trackpad, and the Tab key brings the options into view too.
 */
export function SwipeRow({ options, children }: { options: SwipeOption[]; children: ReactNode }) {
  return (
    <div className="swipe-row" onScroll={scrolled} onPointerDown={held} onWheel={held} onBlur={left}>
      <div className="swipe-face" onClickCapture={tapped}><div>{children}</div></div>
      <div className="swipe-options">
        {options.map(({ icon, label, name, href, onClick }) => <Link key={label} href={href} prefetch={false} onClick={onClick} aria-label={name}><Icon d={icon} size={20} />{label}</Link>)}
      </div>
    </div>
  );
}
