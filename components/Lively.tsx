"use client";

import { createContext, useContext, useEffect, useId, useRef, useState, type ReactNode } from "react";
import { CATEGORIES } from "@/lib/categories";
import { C } from "@/lib/theme";
import { vesselInfo } from "@/lib/vessels";
import { wordmark } from "@/lib/wordmark";
import { DRAWINGS, line, Vessel } from "./Vessel";

/** The playful parts. All of it stops for people who ask their device for less motion. */

const Chosen = createContext("jar");
/** Lets anything on the page draw what this person fills, without every page passing it down. */
export function VesselProvider({ value, children }: { value: string; children: ReactNode }) {
  return <Chosen value={value}>{children}</Chosen>;
}

export const useVessel = () => useContext(Chosen);

const FULL = { watching: 26, listening: 14, reading: 0, study: 10, speaking: 0 };
const NOTHING = { watching: 0, listening: 0, reading: 0, study: 0, speaking: 0 };

/** A small one, to go with good news. Full, or as full as `share` says. */
export const Tiny = ({ size = 22, share = 1 }: { size?: number; share?: number }) => (
  <span aria-hidden className="hop" style={{ display: "inline-block", flex: "none", width: size, verticalAlign: "-0.35em", marginRight: 8 }}><Vessel id={useContext(Chosen)} today={FULL} goalSeconds={50 / share} label="" lively={1} /></span>
);

/*
 * Measured from Mochiy Pop One, in ems: its letters reach 0.082 below the
 * baseline, and the Z is 0.888 tall from top to bottom.
 */
const INK_BELOW = 0.082;
const Z_TALL = 0.888;

/**
 * The name beside a full jar, set as on the store's tile: the letters stand on
 * the top edge of the jar's bottom outline, are as tall as its bottom layer,
 * and keep a sixth of its width from it. Always the jar, which is the mark of
 * the app itself. What each person fills shows in the tab bar and the icon.
 * `width` is the jar's.
 */
export function Logo({ width }: { width: number }) {
  const jar = DRAWINGS.jar;
  const scale = width / 160;
  // The bottom layer runs from its top to the outline: the first of FULL's three, out of 50.
  const size = (((jar.bottom - jar.top) * 26) / 50 - line.strokeWidth / 2) * scale / Z_TALL;
  const outlineAboveBottom = (208 - (jar.bottom - line.strokeWidth / 2)) * scale;
  return (
    // Lined up by baseline, which for the jar is its bottom edge, and then the word raised from there.
    <span style={{ display: "inline-flex", alignItems: "baseline" }}>
      <span aria-hidden className="hop logo-jar" style={{ width, flex: "none" }}><Vessel id="jar" today={FULL} goalSeconds={50} label="" lively={1} /></span>
      <span className={wordmark.className} style={{ position: "relative", top: -(outlineAboveBottom + INK_BELOW * size), marginLeft: width * 0.03, fontSize: size, fontWeight: 400, lineHeight: 1 }}>Zuke</span>
    </span>
  );
}

const WAVES = "q20 -10 40 0t40 0".repeat(6);
/** Twice as wide as the drawing, so it can slide by one full wave and start over unseen. */
const wave = (y: number, color: string) => <path key={color} d={`M-160 ${y}${WAVES}V460H-160Z`} fill={color} />;

/** The chosen drawing with what fills it, which the styles around it move. */
export function Pouring({ size }: { size: number }) {
  const clip = useId();
  const { body, top, bottom, view = [0, 208], inside, over } = DRAWINGS[vesselInfo(useContext(Chosen)).id];
  const height = bottom - top;
  return (
    <svg viewBox={`0 ${view[0]} 160 ${view[1]}`} width={size} height={(size * view[1]) / 160} aria-hidden className="filling-drawing" style={{ "--empty": `${height + 14}px` } as React.CSSProperties}>
      <clipPath id={clip}><path d={body} /></clipPath>
      <g clipPath={`url(#${clip})`}>
        <rect width="160" height="208" fill={C.sunken} />
        <g className="filling-liquid"><g className="filling-waves">
          {wave(top - 2, "var(--stat-3)")}{wave(top + height * 0.3, "var(--stat-2)")}{wave(top + height * 0.62, "var(--stat-1)")}
        </g></g>
        {inside}
      </g>
      <path d={body} {...line} />
      {over?.(false)}
    </svg>
  );
}

/** The same filling up, swelling a little, and starting over. For anything worth waiting for. */
export const Filling = ({ label, size = 84 }: { label?: ReactNode; size?: number }) => (
  <div role="status" className="filling">
    <Pouring size={size} />
    {label && <span style={{ fontSize: 15, color: C.muted }}>{label}</span>}
  </div>
);

const SPARKS = Array.from({ length: 12 }, (_, i) => {
  const angle = (i / 12) * Math.PI * 2 + 0.2;
  const far = 62 + (i % 3) * 16;
  return { x: Math.round(Math.cos(angle) * far), y: Math.round(Math.sin(angle) * far * 0.9), color: ["var(--stat-1)", "var(--stat-2)", "var(--stat-3)", "var(--stat-5)", "var(--stat-4)"][i % 5]!, size: 6 + (i % 3) * 2 };
});

export function Burst() {
  return (
    <span aria-hidden className="burst">
      {SPARKS.map((s, i) => <i key={i} style={{ "--x": `${s.x}px`, "--y": `${s.y}px`, width: s.size, height: s.size, background: s.color } as React.CSSProperties} />)}
    </span>
  );
}

const CELEBRATED = "zuke-celebrated";
/** Celebrates once on each device, a moment after there is something to. It counts as seen only then. `what` tells it from the last one, and is null while there is nothing. */
function useFirstSight(name: string, what: string | null, celebrate: () => void) {
  const then = useRef(celebrate);
  then.current = celebrate;
  useEffect(() => {
    if (what === null || localStorage.getItem(name) === what) return;
    // After the pour.
    const wait = setTimeout(() => { localStorage.setItem(name, what); then.current(); }, 750);
    return () => clearTimeout(wait);
  }, [name, what]);
}

/** Celebrates a line that begins with a Tiny, the first time it is seen. Goes beside it, in the same positioned box. */
export function Cheer({ what, name = "zuke-cheered" }: { what: string; /** Tells it from the lines on other pages. */ name?: string }) {
  const [bursts, setBursts] = useState(0);
  useFirstSight(name, what, () => setBursts((n) => n + 1));
  return bursts > 0 && <span className="small-burst"><Burst /></span>;
}

/** Reading the width between the two makes the browser notice the class was gone, so every poke starts the wobble over. */
export function wobble(el: Element) {
  el.classList.remove("wobble");
  void el.clientWidth;
  el.classList.add("wobble");
}

/** Today's drawing. It pours in on arrival, wobbles when poked, and celebrates once on the day the goal is met. */
export function LivelyVessel({ day, ...props }: Omit<Parameters<typeof Vessel>[0], "lively"> & { day: string }) {
  const total = CATEGORIES.reduce((sum, c) => sum + props.today[c], 0);
  const full = props.goalSeconds > 0 && total >= props.goalSeconds;
  const [pokes, setPokes] = useState(0);
  const [bursts, setBursts] = useState(0);
  const box = useRef<HTMLSpanElement>(null);
  useFirstSight(CELEBRATED, full ? day : null, () => setBursts((n) => n + 1));
  const poke = () => {
    if (box.current) wobble(box.current);
    setPokes((n) => n + 1);
    if (full) setBursts((n) => n + 1);
  };
  return (
    <span className="poke" onClick={poke}>
      <span ref={box} style={{ display: "block" }}><Vessel {...props} lively={pokes + 1} /></span>
      {bursts > 0 && <Burst key={bursts} />}
    </span>
  );
}

/** For a page with nothing on it yet: the chosen drawing, empty or full, beside the words. */
export function Quiet({ full, children }: { full?: boolean; children: ReactNode }) {
  const id = useContext(Chosen);
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 14, padding: "4px 0" }}>
      <span aria-hidden className={full ? "hop" : "sway"} style={{ flex: "none", width: 46 }}>
        <Vessel id={id} today={full ? FULL : NOTHING} goalSeconds={50} label="" />
      </span>
      <p style={{ color: C.muted, minWidth: 0 }}>{children}</p>
    </div>
  );
}

/** Waits a moment before showing anything, because something that flashes by is worse than nothing. */
export function Soon({ after = 250, children }: { after?: number; children: ReactNode }) {
  const [due, setDue] = useState(false);
  useEffect(() => { const t = setTimeout(() => setDue(true), after); return () => clearTimeout(t); }, [after]);
  return due ? children : null;
}
