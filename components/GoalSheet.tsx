"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { duration, together } from "@/lib/format";
import { apart, goalDay, goalName, NO_PAST, outlook, type Goal, type Outlook, type Past } from "@/lib/goalMath";
import { languageName } from "@/lib/languages";
import { addDays } from "@/lib/time";
import { C } from "@/lib/theme";
import { api } from "./api";
import { BottomSheet } from "./BottomSheet";
import { DateRow, HoursRow, SwitchRow } from "./GoalRows";
import { Icon, ICON } from "./Icon";
import { RemoveTool } from "./Tools";
import { Notice } from "./ui";
import { useAction } from "./useAction";
import { useSaver } from "./useSaver";

/** Long enough for the next digit. */
const SAVE_AFTER = 600;

/** Where the hours are heading, in one line. */
function Heading({ goal, view, today }: { goal: Goal; view: Outlook; today: string }) {
  const at = goalDay(goal.day, today), total = goal.hours === null ? null : goal.hours * 3600, off = total === null ? 0 : apart(view.by, goal.hours!);
  return <><strong style={{ color: C.text, whiteSpace: "nowrap" }}>{together(`${duration(view.by)} by ${at}`)}</strong>{total !== null && <>, <span style={{ whiteSpace: "nowrap" }}>{off < 60 ? `exactly ${goal.hours!.toLocaleString("en")}h` : `${duration(off)} ${view.by < total ? "short of" : "over"} ${goal.hours!.toLocaleString("en")}h`}</span></>}</>;
}

/** What can be set about a goal. A change to one shows on its card at once, and a new one waits for its button. */
export function GoalSheet({ goal, language, languages, others, pasts: known, today, onClose }: {
  /** None for a new one. */
  goal?: Goal; language: string; languages: string[]; others: Goal[]; pasts: Record<string, Past>; today: string; onClose: () => void;
}) {
  const router = useRouter();
  const [draft, setDraft] = useState<Goal>(goal ?? { id: "", language, name: "", day: addDays(today, 365), hours: null, since: null, hours_before: 0, sets_daily: false, shows_daily: true, shows_graph: false });
  const [pasts, setPasts] = useState(known);
  const wants = !pasts[draft.language];
  useEffect(() => { if (wants) void api<{ pasts: Record<string, Past> }>("goals").then(({ pasts }) => setPasts(pasts), () => {}); }, [wants]);
  const gone = useRef(false);
  const { save, error } = useSaver(async (next: Goal) => { if (!gone.current) await api(`goals/${next.id}`, { body: next }); }, SAVE_AFTER);
  const change = (part: Partial<Goal>) => {
    const next = { ...draft, ...part };
    if (next.hours === null) next.sets_daily = false;
    if (next.since && next.since > next.day) next.since = null;
    setDraft(next);
    if (goal) save(next);
  };
  const { busy, error: failed, run } = useAction();

  const past = pasts[draft.language], view = outlook(draft, past ?? NO_PAST(today), today), first = past?.first ?? today, over = view.left === 0;
  const needs = view.needed ? `${duration(view.needed * 60)} a\u00a0day` : null, setter = others.find((g) => g.sets_daily && g.language === draft.language && g.id !== draft.id);
  return (
    <BottomSheet modal label={goal ? "Goal" : "New goal"} onClose={onClose}>
      {(leave) => (
        <div className="filters goal-sheet">
          <div>
            <div className="filters-head" style={{ display: "flex", justifyContent: "space-between", alignItems: "center", minHeight: 40 }}>
              {/* The sheet opens with this in focus, or a phone would open the keyboard for the name. */}
              <h2 tabIndex={-1} ref={(el) => el?.setAttribute("autofocus", "")} style={{ fontSize: 19, outline: "none" }}>{goal ? "Goal" : "New goal"}</h2>
              {goal && <span className="tools"><RemoveTool verb="Delete" onRemove={() => { gone.current = true; void run(async () => { await api(`goals/${goal.id}`, { method: "DELETE" }); leave(); router.refresh(); }).finally(() => { gone.current = false; }); }} disabled={busy} /></span>}
            </div>
            <p style={{ minHeight: 24, fontSize: 15, color: C.muted }}>{past && <Heading goal={draft} view={view} today={today} />}</p>
          </div>
          <ul className="switches">
            <li><label className="switch-row"><span>Name</span><input className="field short" style={{ width: 170 }} maxLength={60} autoComplete="off" enterKeyHint="done" placeholder={goalName({ ...draft, name: "", hours: draft.hours || null }, today)} value={draft.name} onChange={(e) => change({ name: e.target.value })} /></label></li>
            {languages.length > 1 && (
              <li><label className="switch-row pick"><span>Language</span><span className="picked" aria-hidden><span>{languageName(draft.language)}</span><Icon d={ICON.pick} size={16} /></span>
                <select value={draft.language} onChange={(e) => change({ language: e.target.value })}>{languages.map((l) => <option key={l} value={l}>{languageName(l)}</option>)}</select>
              </label></li>
            )}
            <li><DateRow label="Goal date" value={draft.day} min={goal && goal.day < today ? goal.day : today} onChange={(day) => { if (day) change({ day }); }} /></li>
            <li><HoursRow label="Goal hours" note={!over && needs && past ? `Needs ${needs}` : undefined} value={draft.hours} hint="Optional" onChange={(hours) => change({ hours: hours || null })} /></li>
            <li><DateRow label="Start from" note={draft.since === null || draft.since === first ? "First day in\u00a0Zuke" : undefined} value={draft.since ?? first} max={draft.day} onChange={(day) => change({ since: day === first ? null : day })} /></li>
            <li><HoursRow label="Hours before start" note={"Added to the\u00a0total"} value={draft.hours_before || null} hint="Optional" onChange={(hours) => change({ hours_before: hours ?? 0 })} /></li>
            <li><SwitchRow label="Set daily goal" note={<>{draft.hours !== null && needs && past ? `${needs}, updated each\u00a0morning` : "Updated each\u00a0morning"}{setter && `, instead of ${goalName(setter, today)}`}</>} on={draft.sets_daily} disabled={draft.hours === null || over} onChange={(sets_daily) => change({ sets_daily })} /></li>
            {/* With the goal set by this one, both lines would be the same. */}
            {!draft.sets_daily && <li><SwitchRow label="Show daily goal" note={past ? together(`${duration(view.daily)} by ${goalDay(draft.day, today)}`) : undefined} on={draft.shows_daily} onChange={(shows_daily) => change({ shows_daily })} /></li>}
            <li><SwitchRow label="Always show graph" on={draft.shows_graph} onChange={(shows_graph) => change({ shows_graph })} /></li>
          </ul>
          {(error ?? failed) && <Notice tone="error">{error ?? failed}</Notice>}
          {!goal && (
            <div className="filters-done">
              <button type="button" className="button primary" style={{ width: "100%" }} disabled={busy} onClick={() => run(async () => { await api("goals", { body: draft }); leave(); router.refresh(); })}>Add</button>
            </div>
          )}
        </div>
      )}
    </BottomSheet>
  );
}
