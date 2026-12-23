"use client";

import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { ICON } from "./Icon";
import { RowMark } from "./ui";

/** A little longer than `--fold` in the styles, so nothing goes while it can still be seen. */
const CLOSED_AFTER = 400;

/**
 * What opens under something. It slides both ways, together with the mark that
 * turns beside it, so it stays on the page until it has closed, as it last was:
 * a form that is done does not turn into something else on its way out.
 */
export function Unfold({ open, className, children }: { open: boolean; className?: string; children: ReactNode }) {
  const [kept, setKept] = useState(open);
  const shown = useRef(children);
  if (open) shown.current = children;
  // Only what somebody opens moves. What was open from the start is just there.
  const still = useRef(open);
  useEffect(() => {
    if (open) return setKept(true);
    still.current = false;
    const gone = setTimeout(() => setKept(false), CLOSED_AFTER);
    return () => clearTimeout(gone);
  }, [open]);
  if (!open && !kept) return null;
  return <div className={className ? `unfold ${className}` : "unfold"} data-open={open} data-still={still.current || undefined} inert={!open}><div><div>{open ? children : shown.current}</div></div></div>;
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
