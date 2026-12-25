"use client";

import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { calm } from "./calm";
import { fold, type Fold } from "./fold";
import { ICON } from "./Icon";
import { RowMark } from "./ui";

/**
 * What opens under something. It slides both ways, together with the mark that
 * turns beside it, so it stays on the page until it has closed, as it last was:
 * a form that is done does not turn into something else on its way out.
 */
export function Unfold({ open, className, children }: { open: boolean; className?: string; children: ReactNode }) {
  const [kept, setKept] = useState(open);
  if (open && !kept) setKept(true);
  const shown = useRef(children);
  if (open) shown.current = children;
  const box = useRef<HTMLDivElement>(null), moving = useRef<Fold | null>(null);
  // Only what somebody opens moves. What was open from the start is just there.
  const was = useRef(open);
  // Before the page is painted, or it would show open for a moment.
  useLayoutEffect(() => {
    if (was.current === open || !box.current) return;
    was.current = open;
    if (moving.current) return moving.current.turn();
    if (calm()) { if (!open) setKept(false); return; }
    const now = moving.current = fold(box.current, open);
    now.done.then(() => {
      moving.current = null;
      // Taken off the page and let go at once, so that nothing jumps in between.
      if (!was.current) flushSync(() => setKept(false));
      now.stop();
    }, () => {});
  }, [open]);
  useEffect(() => () => { moving.current?.stop(); moving.current = null; }, []);
  if (!open && !kept) return null;
  return <div ref={box} className={className ? `unfold ${className}` : "unfold"} inert={!open}><div><div>{open ? children : shown.current}</div></div></div>;
}

/** Something few people need, behind a line that says what it is. */
export function More({ label, style, children }: { label: ReactNode; style?: CSSProperties; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <div style={style}>
      <button type="button" className="more" aria-expanded={open} onClick={() => setOpen(!open)}>{label}<RowMark d={ICON.more} /></button>
      <Unfold open={open}>{children}</Unfold>
    </div>
  );
}
