"use client";

import Link from "next/link";
import type { FocusEvent, MouseEvent, ReactNode, UIEvent } from "react";
import { calm } from "./calm";
import { Icon } from "./Icon";

/** `name` is read out in place of the label, which does not say what it is for. */
export type SwipeOption = { icon: string; label: string; name: string; href: string; onClick?: () => void };

/** The row that shows its options. There is never more than one. */
let aside: HTMLElement | null = null;

function close(row: HTMLElement): void {
  row.scrollTo({ left: 0, behavior: calm() ? "instant" : "smooth" });
}
const pressed = (e: PointerEvent) => { if (aside && !aside.contains(e.target as Node)) close(aside); };

function scrolled({ currentTarget: row }: UIEvent<HTMLElement>): void {
  if (row.scrollLeft > 1) {
    if (aside === row) return;
    if (aside) close(aside);
    aside = row;
    document.addEventListener("pointerdown", pressed, true);
  } else if (aside === row) {
    aside = null;
    document.removeEventListener("pointerdown", pressed, true);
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
    <div className="swipe-row" onScroll={scrolled} onBlur={left}>
      <div className="swipe-face" onClickCapture={tapped}><div>{children}</div></div>
      <div className="swipe-options">
        {options.map(({ icon, label, name, href, onClick }) => <Link key={label} href={href} prefetch={false} onClick={onClick} aria-label={name}><Icon d={icon} size={20} />{label}</Link>)}
      </div>
    </div>
  );
}
