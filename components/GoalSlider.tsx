"use client";

import { duration } from "@/lib/format";
import { C } from "@/lib/theme";
import type { ReactNode } from "react";

/** Close together where people start, further apart where a few minutes stop mattering. A finger can hit each one. */
const STEPS = [0, 5, 10, 15, 20, 25, 30, 40, 50, 60, 75, 90, 105, 120, 150, 180, 210, 240, 300, 360, 420, 480];

export function GoalSlider({ label, note, minutes, onChange, big, aside }: { label: string; note?: ReactNode; minutes: number; onChange: (minutes: number) => void; big?: boolean; aside?: ReactNode }) {
  // A goal set some other way keeps its exact value until the slider moves.
  const steps = STEPS.includes(minutes) ? STEPS : [...STEPS, minutes].sort((a, b) => a - b);
  const text = minutes ? duration(minutes * 60) : "No goal";
  return (
    <div>
      <div style={{ display: "flex", alignItems: "center", gap: 12, lineHeight: 1.5 }}>
        <span style={{ marginRight: "auto", minWidth: 0 }}><strong>{label}</strong> {note && <span style={{ fontSize: 14, color: C.muted }}>{note}</span>}</span>
        <strong style={{ fontSize: big ? 28 : 20, letterSpacing: "-0.03em", whiteSpace: "nowrap" }}>{text}</strong>
        {aside && <span className="tools" style={{ margin: "-6px -10px -6px -6px" }}>{aside}</span>}
      </div>
      <input type="range" aria-label={`${label}, goal for each day`} aria-valuetext={minutes ? `${text} a day` : text} min={0} max={steps.length - 1} step={1} value={steps.indexOf(minutes)} onChange={(e) => onChange(steps[Number(e.target.value)]!)} style={{ display: "block" }} />
    </div>
  );
}
