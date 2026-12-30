"use client";

import { useEffect, useState, type ReactNode } from "react";
import { dayLabel, duration, together } from "@/lib/format";
import { NO_PAST, outlook, type Goal, type Past } from "@/lib/goalMath";
import { languageName } from "@/lib/languages";
import { addDays } from "@/lib/time";
import { C } from "@/lib/theme";
import { api } from "./api";
import { Segmented } from "./Choice";
import { DateRow, HoursRow } from "./GoalRows";
import { GoalSlider } from "./GoalSlider";

/** What to do each day in one language: so many hours, or whatever a total by a date takes. */

/** The goal behind the second way. It is kept while the first one is chosen, so that going back finds it as it was. */
export type Total = Goal & { on: boolean };

/** The one that sets the day now, or else one that could, or else a new one without a total yet. One whose date has passed sets nothing any more. */
export function totalOf(language: string, goals: Goal[], today: string): Total {
  const mine = goals.filter((g) => g.language === language && g.hours !== null && g.day >= today), goal = mine.find((g) => g.sets_daily) ?? mine[0];
  return { ...(goal ?? { id: "", language, name: "", day: addDays(today, 365), hours: null, since: null, hours_before: 0, sets_daily: false, shows_daily: true, shows_graph: false }), on: goal?.sets_daily ?? false };
}

/** Not before somebody has typed a total. */
export const canSave = ({ on, id, hours }: Total) => hours !== null && (on || id !== "");
export async function saveTotal({ on, ...goal }: Total): Promise<string> {
  const { language, day, hours, since, hours_before } = goal;
  return (await api<{ id: string }>(goal.id ? `goals/${goal.id}` : "goals", { body: { language, day, hours, since, hours_before, sets_daily: on } })).id;
}

export function DailyGoal({ language, minutes, total, today, isNew, big, aside, note, onMinutes, onTotal }: {
  language: string; minutes: number; total: Total; today: string;
  /** Whether they have only just begun with Zuke. */
  isNew?: boolean;
  big?: boolean; aside?: ReactNode; note?: ReactNode;
  onMinutes: (minutes: number) => void; onTotal: (total: Total) => void;
}) {
  const [past, setPast] = useState<Past | null>(null), wants = total.on && !past;
  useEffect(() => { if (wants) void api<{ pasts: Record<string, Past> }>("goals").then(({ pasts }) => setPast(pasts[language] ?? NO_PAST(today)), () => {}); }, [wants, language, today]);
  const view = past && total.hours !== null ? outlook(total, past, today) : null, reached = view && !view.needed;
  const name = languageName(language);
  const ways = <Segmented fill label={`${name}, what sets the goal`} value={total.on} onChange={(on) => onTotal({ ...total, on })} options={[{ value: false, label: "Hours per day" }, { value: true, label: "Hours by date" }]} style={{ margin: "10px 0 6px" }} />;
  if (!total.on) return <GoalSlider big={big} label={name} note={note} minutes={minutes} onChange={onMinutes} aside={aside} between={ways} />;
  return (
    <div>
      <div className="goal-line">
        <strong>{name}</strong>
        <span style={{ whiteSpace: "nowrap", fontSize: 14, color: C.muted }}><strong style={{ fontSize: big ? 28 : 20, letterSpacing: "-0.03em", color: C.text }}>{view ? (reached ? "Reached" : duration(view.needed! * 60)) : "\u00a0"}</strong>{view && !reached && " a\u00a0day"}</span>
        {aside && <span className="tools" style={{ margin: "-6px -10px -6px -6px" }}>{aside}</span>}
      </div>
      {ways}
      <ul className="switches">
        <li><HoursRow label="Goal hours" value={total.hours} hint="600" onChange={(hours) => onTotal({ ...total, hours: hours || null })} /></li>
        <li><DateRow label="Goal date" value={total.day} min={today} onChange={(day) => { if (day) onTotal({ ...total, day }); }} /></li>
        <li><HoursRow label={isNew ? "Hours so far" : total.since ? together(`Hours before ${dayLabel(total.since)}`) : "Hours before\u00a0Zuke"} note={isNew ? "From before\u00a0Zuke" : "Added to the\u00a0total"} value={total.hours_before || null} hint="Optional" onChange={(hours) => onTotal({ ...total, hours_before: hours ?? 0 })} /></li>
      </ul>
    </div>
  );
}
