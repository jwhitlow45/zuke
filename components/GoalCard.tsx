"use client";

import { useEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent, type ReactNode } from "react";
import { dayLabel, duration, together } from "@/lib/format";
import { apart, daysBetween, goalDay, goalName, goalOn, outlook, type Goal, type Outlook, type Past } from "@/lib/goalMath";
import { addDays } from "@/lib/time";
import { C } from "@/lib/theme";
import { ICON } from "./Icon";
import { Tool } from "./Tools";
import { Card } from "./ui";
import { Unfold } from "./Unfold";

/** A goal by a date: where the hours stand, where they are heading, and what each day needs. */

const MADE = "var(--stat-1)", ASKED = "var(--stat-5)";
const PALE = `color-mix(in oklab, ${MADE} 38%, var(--sunken))`;

export const untilText = (day: string, today: string) => { const n = daysBetween(today, day); return n < 0 ? goalDay(day, today) : n === 0 ? "today" : n === 1 ? "tomorrow" : together(`in ${n.toLocaleString("en")} days`); };

/** A time in bold with what it is about after it. A line only breaks between two of these. */
const Told = ({ time, children }: { time?: string; children: ReactNode }) => <span style={{ whiteSpace: "nowrap" }}>{time && <strong style={{ color: C.text }}>{time}</strong>} {children}</span>;

/** How far it is, on one bar. What is there is solid, and what the pace of now adds until the day is pale. */
function Bar({ goal, view, today }: { goal: Goal; view: Outlook; today: string }) {
  const total = goal.hours === null ? null : goal.hours * 3600, over = view.left === 0, GAP = 10;
  const daily = goal.shows_daily && !goal.sets_daily && !over && view.daily > 0 ? view.daily : null;
  const whole = Math.max(total ?? 0, view.by, daily ?? 0, 1), at = (seconds: number) => (seconds / whole) * 100;
  // How far off it is stands above, so where room is short the year goes.
  const reach = (day: string) => together(`${duration(view.by)} by ${day}`), wide = (text: string | null) => (text ? Math.ceil(text.length * 7.6) : 0);
  const first = over ? null : duration(view.now), long = reach(goalDay(goal.day, today));
  // Past the total the end of the bar is where it is heading, and the line under the bar says what was asked for.
  const asked = total !== null && view.by <= total ? `${goal.hours!.toLocaleString("en")}h` : null;
  const then = wide(first) + wide(long) + wide(asked) > 230 ? reach(dayLabel(goal.day)) : long;
  /** About how wide each label is, to keep them apart without measuring. */
  const [a, b, c] = [first, then, asked].map(wide) as [number, number, number];
  const places = {
    "--first": `clamp(0px, ${at(view.now)}% - ${a / 2}px, 100% - ${a + b + GAP + (c && c + GAP)}px)`,
    "--then": `clamp(${first ? `var(--first) + ${a + GAP}px` : "0px"} + ${b}px, ${at(view.by)}%, 100% - ${c && c + GAP}px)`,
    "--asked": `clamp(var(--then) + ${GAP}px, ${at(total ?? 0)}% - ${c / 2}px, 100% - ${c}px)`,
  } as CSSProperties;
  return (
    <>
      <span className="goal-marks" style={places}>
        {first && <strong style={{ left: "var(--first)" }}>{first}</strong>}
        <strong style={{ left: "var(--then)", translate: "-100%" }}>{then}</strong>
        {asked && <span style={{ left: "var(--asked)" }}>{asked}</span>}
      </span>
      <span aria-hidden className="goal-track">
        <span style={{ background: PALE, width: `${at(view.by)}%` }} />
        <span style={{ background: MADE, width: `${at(view.now)}%` }} />
        {total !== null && asked === null && <i style={{ left: `${at(total)}%`, borderLeft: `2px solid ${ASKED}` }} />}
        {daily !== null && <i style={{ left: `${Math.min(99.6, at(daily))}%`, borderLeft: `2px dashed ${C.muted}` }} />}
      </span>
      <span className="goal-says">
        {over ? total !== null && (view.now >= total ? <span style={{ color: C.good }}>{asked ?? `${goal.hours!.toLocaleString("en")}h`} reached</span> : <Told time={duration(apart(view.now, goal.hours!))}>short of {asked}</Told>) : (
          <>
            {view.pace > 0 ? <Told time={duration(view.pace)}>a day now</Told> : <span>Nothing in the past 30{"\u00a0"}days</span>}
            {total === null ? daily !== null && <Told time={duration(daily)}>at daily goal</Told>
              : view.now >= total ? <span style={{ color: C.good }}>{goal.hours!.toLocaleString("en")}h reached</span>
              : view.needed! > 0 && <Told time={duration(view.needed! * 60)}>a day for {goal.hours!.toLocaleString("en")}h</Told>}
          </>
        )}
      </span>
    </>
  );
}

const HEIGHT = 150;
/** Round steps in hours, few enough to read. */
function hourScale(from: number, to: number) {
  const span = Math.max(1, to - from);
  let step = 1;
  for (let i = 0; span / step > 4; i++) step = [1, 2, 5][i % 3]! * 10 ** Math.floor(i / 3);
  const base = Math.floor(from / step) * step, top = Math.max(base + step, Math.ceil(to / step) * step);
  return { base, top, ticks: Array.from({ length: Math.round((top - base) / step) + 1 }, (_, i) => base + i * step) };
}

/** Dates along the bottom, by the number of days before each. */
function dateTicks(start: string, days: number): { at: number; label: string }[] {
  if (days <= 62) {
    const step = Math.max(1, Math.ceil(days / 5));
    return Array.from({ length: Math.ceil(days / step) }, (_, i) => i * step).map((at) => ({ at, label: dayLabel(addDays(start, at)) }));
  }
  const months: string[] = [], last = addDays(start, days - 1);
  let [year, month] = start.split("-").map(Number) as [number, number];
  for (;;) {
    if (++month > 12) { month = 1; year++; }
    const day = `${year}-${String(month).padStart(2, "0")}-01`;
    if (day > last) break;
    months.push(day);
  }
  const every = [1, 2, 3, 6, 12, 24, 60, 120].find((n) => months.length / n <= 6) ?? 240, long = days > 366;
  return months.filter((day) => { const [y, m] = day.split("-").map(Number) as [number, number]; return (y * 12 + m - 1) % every === 0; })
    .map((day) => ({ at: daysBetween(start, day), label: every >= 12 || (long && day.slice(5, 7) === "01") ? day.slice(0, 4) : dayLabel(day, { month: "short" }) }));
}

const Sample = ({ color, dash, width }: { color: string; dash?: string; width: number }) => <svg width="22" height="6" aria-hidden><path d="M1 3H21" stroke={color} strokeWidth={width} strokeDasharray={dash} strokeLinecap={dash === DASHES.daily ? undefined : "round"} /></svg>;
const DASHES = { pace: "6 5", needed: "0.5 5", daily: "6 4" };

/** The hours day by day, up to today and on from there. A finger or a mouse on it reads out any day. */
function Graph({ goal, past, view, today }: { goal: Goal; past: Past; view: Outlook; today: string }) {
  const { start, days, begun, left, now, by } = view, before = goal.hours_before * 3600, over = left === 0;
  const total = goal.hours === null || over || now >= goal.hours * 3600 ? null : goal.hours * 3600, showsDaily = goal.shows_daily && !goal.sets_daily;
  /** What there was at the end of each day so far, and what the goal of each day makes, both from before the first. */
  const [done, daily] = useMemo(() => {
    const done = [before], daily = [before];
    const offset = daysBetween(past.first, start);
    for (let i = 0; i < days; i++) {
      if (i < begun) done.push(done.at(-1)! + (past.seconds[offset + i] ?? 0));
      daily.push(daily.at(-1)! + goalOn(past.goals, i < begun ? addDays(start, i) : today) * 60);
    }
    return [done, daily];
  }, [before, past, start, days, begun, today]);
  const hours = (seconds: number) => seconds / 3600;
  const { base, top, ticks } = hourScale(hours(before), Math.max(hours(by), hours(total ?? 0), goal.hours ?? 0, showsDaily ? hours(daily.at(-1)!) : 0));
  const y = (seconds: number) => 1 - (hours(seconds) - base) / (top - base), x = (day: number) => (day / days) * 100;
  const path = (points: [number, number][]) => `M${points.map(([d, s]) => `${d} ${y(s).toFixed(4)}`).join("L")}`;
  const made = path(done.map((s, i) => [i, s])), ahead = path([[begun, now], [days, by]]);

  const [picked, setPicked] = useState<number | null>(null), figure = useRef<HTMLElement>(null), isPicked = picked !== null;
  const follow = (e: PointerEvent<HTMLElement>) => { const { left, width } = e.currentTarget.getBoundingClientRect(); setPicked(Math.min(days, Math.max(1, Math.ceil(((e.clientX - left) / width) * days)))); };
  useEffect(() => {
    if (!isPicked) return;
    const away = (e: Event) => { if (!figure.current?.contains(e.target as Node)) setPicked(null); };
    document.addEventListener("click", away);
    return () => document.removeEventListener("click", away);
  }, [isPicked]);
  const between = (to: number, day: number) => now + (to - now) * ((day - begun) / Math.max(1, days - begun));
  const at = picked === null ? null : {
    day: addDays(start, picked - 1), made: picked <= begun ? done[picked]! : null, pace: picked > begun ? between(by, picked) : null, needed: total !== null && picked > begun ? between(total, picked) : null, daily: showsDaily ? daily[picked]! : null,
  };
  const dot = (day: number, seconds: number, color: string, size = 10) => <i className="goal-dot" style={{ left: `${x(day)}%`, top: `${y(seconds) * 100}%`, width: size, height: size, background: color }} />;
  const last = goalDay(goal.day, today);
  return (
    <figure ref={figure} className="goal-graph" role="img" aria-label={[`${duration(now)} so far`, !over && `${duration(by)} by ${last} at ${duration(view.pace)} a day`, total !== null && `${goal.hours} hours take ${duration(view.needed! * 60)} a day`, showsDaily && `the daily goal makes ${duration(daily.at(-1)!)}`].filter(Boolean).join(", ")}>
      <div style={{ display: "grid", gridTemplateColumns: "auto minmax(0, 1fr)", columnGap: 8, /* For half of the dot at the end. */ paddingRight: 8 }}>
        <div style={{ position: "relative", width: ticks.at(-1)! >= 1000 ? 42 : 32, height: HEIGHT }}>
          {ticks.map((t) => <span key={t} style={{ position: "absolute", right: 0, bottom: ((t - base) / (top - base)) * HEIGHT - 8, lineHeight: "16px", whiteSpace: "nowrap" }}>{t === 0 ? "0" : `${t.toLocaleString("en")}h`}</span>)}
        </div>
        <div
          style={{ position: "relative", height: HEIGHT, touchAction: "pan-y", cursor: "crosshair" }}
          onPointerDown={follow} onPointerMove={(e) => { if (e.pointerType === "mouse" || e.buttons) follow(e); }} onPointerLeave={(e) => { if (e.pointerType === "mouse") setPicked(null); }}
        >
          {ticks.map((t) => <div key={t} style={{ position: "absolute", inset: `auto 0 ${((t - base) / (top - base)) * 100}%`, borderTop: `1px solid ${t === base ? C.lineStrong : C.line}` }} />)}
          <svg width="100%" height="100%" viewBox={`0 0 ${days} 1`} preserveAspectRatio="none" fill="none" strokeLinejoin="round">
            <path d={`${ahead}V1H${begun}Z`} fill={MADE} opacity=".1" />
            <path d={`${made}V1H0Z`} fill={MADE} opacity=".28" />
            {showsDaily && <path d={path(daily.map((s, i) => [i, s]))} stroke={C.muted} strokeWidth="1.5" strokeDasharray={DASHES.daily} />}
            {total !== null && <path d={path([[begun, now], [days, total]])} stroke={ASKED} strokeWidth="2.2" strokeDasharray={DASHES.needed} strokeLinecap="round" />}
            {!over && <path d={ahead} stroke={MADE} strokeWidth="3" strokeDasharray="7 6" strokeLinecap="round" />}
            <path d={made} stroke={MADE} strokeWidth="3" strokeLinecap="round" />
          </svg>
          {at && <div style={{ position: "absolute", top: 0, bottom: 0, left: `${x(picked!)}%`, borderLeft: `1px solid ${C.lineStrong}` }} />}
          {total !== null && <i className="goal-dot" style={{ left: "100%", top: `${y(total) * 100}%`, width: 14, height: 14, background: C.surface, boxShadow: `inset 0 0 0 2.5px ${ASKED}` }} />}
          {!over && dot(days, by, MADE)}
          {begun > 0 && dot(begun, now, MADE)}
          {at && [[at.daily, C.muted], [at.needed, ASKED], [at.made ?? at.pace, MADE]].map(([s, color], i) => typeof s === "number" && <span key={i}>{dot(picked!, s, color as string, 8)}</span>)}
          {begun > 0 && !over && !at && <strong style={{ position: "absolute", left: `max(${duration(now).length * 4}px, ${x(begun)}%)`, top: `calc(${y(now) * 100}% - 27px)`, translate: "-50%", fontSize: 13, color: C.text, pointerEvents: "none" }}>{duration(now)}</strong>}
        </div>
        <div />
        <div style={{ position: "relative", height: 22 }}>
          {dateTicks(start, days).filter(({ at }) => at / days < 0.96).map(({ at, label }) => <span key={at} style={{ position: "absolute", top: 5, left: `${x(at)}%`, translate: "-50%", whiteSpace: "nowrap" }}>{label}</span>)}
        </div>
      </div>
      <div className="goal-keys">
        <p data-hidden={at ? "" : undefined}>
          {!over && <span><Sample color={MADE} width={3} dash={DASHES.pace} />Now {duration(view.pace)} a{"\u00a0"}day</span>}
          {total !== null && <span><Sample color={ASKED} width={2.4} dash={DASHES.needed} />{goal.hours!.toLocaleString("en")}h: {duration(view.needed! * 60)} a{"\u00a0"}day</span>}
          {showsDaily && <span><Sample color={C.muted} width={1.5} dash={DASHES.daily} />Daily goal: {duration(daily.at(-1)!)}</span>}
        </p>
        {at && (
          <p>
            <strong>{goalDay(at.day, today)}</strong>
            <span><Sample color={MADE} width={3} dash={at.made === null ? DASHES.pace : undefined} />{duration(at.made ?? at.pace!)}</span>
            {at.needed !== null && <span><Sample color={ASKED} width={2.4} dash={DASHES.needed} />{duration(at.needed)}</span>}
            {at.daily !== null && <span><Sample color={C.muted} width={1.5} dash={DASHES.daily} />{duration(at.daily)}</span>}
          </p>
        )}
      </div>
    </figure>
  );
}

/** `about` tells goals of several languages apart. The graph opens under the bar with a tap, unless it is always there. */
export function GoalCard({ goal, past, today, about, onEdit }: { goal: Goal; past: Past; today: string; about?: string; onEdit: () => void }) {
  const [open, setOpen] = useState(false);
  const view = useMemo(() => outlook(goal, past, today), [goal, past, today]);
  const name = goalName(goal, today), until = untilText(goal.day, today), bar = <Bar goal={goal} view={view} today={today} />, graph = <Graph goal={goal} past={past} view={view} today={today} />;
  return (
    <Card>
      <div className="goal-head">
        <h2><span>{name}</span> <small>{about ? `${about}, ${until}` : until}</small></h2>
        <Tool name="Edit" aria-label={`Edit ${name}`} icon={ICON.edit} size={18} onClick={onEdit} />
      </div>
      {goal.shows_graph ? <><div className="goal-bar">{bar}</div><div style={{ marginTop: 14 }}>{graph}</div></> : (
        <>
          <button type="button" className="goal-bar" aria-expanded={open} onClick={() => setOpen(!open)}>{bar}</button>
          <Unfold open={open}><div style={{ paddingTop: 14 }}>{graph}</div></Unfold>
        </>
      )}
    </Card>
  );
}
