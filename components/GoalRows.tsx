"use client";

import { useState, type ReactNode } from "react";
import { dayLabel } from "@/lib/format";
import { Icon, ICON } from "./Icon";

/** The lines of a goal: what one is about at the start, and its value at the end. */

const Said = ({ label, note }: { label: string; note?: ReactNode }) => <span>{label}{note && <span className="switch-note">{note}</span>}</span>;

export function SwitchRow({ label, note, on, disabled, onChange }: { label: string; note?: ReactNode; on: boolean; disabled?: boolean; onChange: (on: boolean) => void }) {
  return <label className="switch-row"><Said label={label} note={note} /><input type="checkbox" role="switch" className="switch" checked={on} disabled={disabled} onChange={(e) => onChange(e.target.checked)} /></label>;
}

/** A whole number of hours. Empty is null. */
export function HoursRow({ label, note, value, hint, onChange }: { label: string; note?: ReactNode; value: number | null; hint?: string; onChange: (hours: number | null) => void }) {
  return (
    <label className="switch-row">
      <Said label={label} note={note} />
      <input className="field short" inputMode="numeric" autoComplete="off" maxLength={6} placeholder={hint} value={value ?? ""} onChange={(e) => { const digits = e.target.value.replace(/\D/g, ""); onChange(digits ? Math.min(100_000, Number(digits)) : null); }} />
    </label>
  );
}

/**
 * A day. The field for it is see-through and covers the line, as in `Pick`.
 * Where people type one, it shows while they do, and a year that is only half
 * typed waits until it is one that can be chosen.
 */
export function DateRow({ label, note, value, min, max, onChange }: { label: string; note?: ReactNode; value: string; min?: string; max?: string; /** Null when it was emptied. */ onChange: (day: string | null) => void }) {
  const [typed, setTyped] = useState<string | null>(null);
  const fits = (day: string) => (!min || day >= min) && (!max || day <= max);
  return (
    <label className="switch-row pick">
      <Said label={label} note={note} />
      <span className="picked" aria-hidden><span>{dayLabel(value, { month: "short", day: "numeric", year: "numeric" })}</span><Icon d={ICON.pick} size={16} /></span>
      <input
        type="date" value={typed ?? value} min={min} max={max}
        onChange={(e) => { const day = e.target.value; setTyped(day); if (!day) onChange(null); else if (fits(day)) onChange(day); }}
        onBlur={() => setTyped(null)}
        // A mouse opens a calendar only from its own small button, which cannot be seen here. A phone opens one by itself.
        onClick={(e) => { if (matchMedia("(any-hover: hover)").matches) try { e.currentTarget.showPicker(); } catch { /* Typing still works. */ } }}
      />
    </label>
  );
}
