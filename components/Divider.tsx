"use client";

import { useCallback, useLayoutEffect, useRef, useState, type RefObject } from "react";

/**
 * Between the video and its transcript, on a screen wide enough to share. Dragged, it gives one what it takes from
 * the other: width while they are side by side, and height with the video on top. The styles say how far it goes.
 */

/** In percent, of the width for the video beside the lines and of the height for the lines under it. Kept on the device, since each has a screen of its own. */
const KEPT = { beside: "zuke-video-width", under: "zuke-lines-height" };
const VARIABLE = { beside: "--split", under: "--low" };
const STEP = 4;

export function Divider({ under, hold, restore }: {
  /** The lines are under the video rather than beside it. */
  under: boolean;
  /** Called before and after the lines change their width, which breaks them in other places. */
  hold: RefObject<() => void>;
  restore: () => void;
}) {
  const way = under ? "under" : "beside";
  const [share, setShare] = useState<number | null>(null);
  const bar = useRef<HTMLDivElement>(null);
  const around = () => bar.current!.parentElement!;

  /** What the styles made of it, which stop where one of the two would get too small. */
  const measured = useCallback(() => {
    const all = around().getBoundingClientRect(), at = bar.current!.getBoundingClientRect();
    return under ? ((all.bottom - at.bottom) / all.height) * 100 : ((at.left - all.left) / all.width) * 100;
  }, [under]);
  const show = useCallback((to: number | null) => {
    hold.current();
    if (to === null) around().style.removeProperty(VARIABLE[way]);
    // A part of a height is multiplied in the styles, where percent would be of the width.
    else around().style.setProperty(VARIABLE[way], under ? String(to / 100) : `${to}%`);
    restore();
  }, [way, under, hold, restore]);
  const keep = useCallback((to: number | null) => {
    show(to);
    const now = measured();
    if (to === null) localStorage.removeItem(KEPT[way]);
    else localStorage.setItem(KEPT[way], now.toFixed(2));
    setShare(now);
  }, [show, measured, way]);

  useLayoutEffect(() => {
    const kept = Number(localStorage.getItem(KEPT[way]));
    if (kept > 0 && kept < 100) show(kept);
    setShare(measured());
  }, [way, show, measured]);

  const drag = useRef<{ from: number; share: number; frame: number; to: number } | null>(null);
  const place = (e: React.PointerEvent) => (under ? -e.clientY : e.clientX);
  const dragging = (on: boolean) => { hold.current(); around().toggleAttribute("data-dragging", on); restore(); };
  const drop = () => {
    const { frame: asked, share: before, to } = drag.current ?? {};
    if (asked === undefined) return;
    cancelAnimationFrame(asked);
    drag.current = null;
    dragging(false);
    // A press alone moves nothing, and keeps nothing.
    if (to !== before) keep(to!);
  };

  return (
    <div
      ref={bar} className="divider" role="separator" tabIndex={0} aria-label="Video size" aria-orientation={under ? "horizontal" : "vertical"}
      aria-valuenow={share === null ? undefined : Math.round(under ? 100 - share : share)}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        const now = measured();
        drag.current = { from: place(e), share: now, frame: 0, to: now };
        // A player from another site would take the pointer over once it is above it.
        dragging(true);
      }}
      onPointerMove={(e) => {
        const now = drag.current, all = around();
        if (!now) return;
        now.to = now.share + ((place(e) - now.from) / (under ? all.offsetHeight : all.offsetWidth)) * 100;
        cancelAnimationFrame(now.frame);
        now.frame = requestAnimationFrame(() => show(now.to));
      }}
      onPointerUp={drop} onPointerCancel={drop} onLostPointerCapture={drop}
      onDoubleClick={() => keep(null)}
      onKeyDown={(e) => {
        const by = (under ? { ArrowUp: STEP, ArrowDown: -STEP } : { ArrowRight: STEP, ArrowLeft: -STEP })[e.key as never] as number | undefined;
        if (by === undefined || e.metaKey || e.ctrlKey || e.altKey) return;
        e.preventDefault();
        keep(measured() + by);
      }}
    />
  );
}
