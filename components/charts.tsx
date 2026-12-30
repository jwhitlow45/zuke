"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent as KeyPress, type MouseEvent, type PointerEvent, type ReactNode, type RefObject } from "react";
import { bars } from "@/lib/bars";
import { CATEGORIES, CATEGORY_LABELS, type Category } from "@/lib/categories";
import { dayLabel, duration, kindTimes, plural } from "@/lib/format";
import { WAYS, type PlaceTotals, type Totals as Sum, type Way } from "@/lib/places";
import { C, CATEGORY_COLOR, muted } from "@/lib/theme";
import { calm } from "./calm";
import { Segmented } from "./Choice";
import { byKeys } from "./focus";
import { KindIcon } from "./KindIcon";
import { rove } from "./rove";
import { Chevron } from "./ui";
import { SETTLE, useBarSlide } from "./useBarSlide";

type Totals = Record<Category, number>;
/** `uncounted` is drawn on top in muted colors, and is part of no number but its own. */
type Uncounted = { uncounted?: Partial<Totals> };
type Day = { day: string } & Totals & Uncounted;

const dayNumber = (day: string) => Date.parse(day) / 86_400_000;
const totalOf = (d: Partial<Totals> = {}) => CATEGORIES.reduce((sum, c) => sum + (d[c] ?? 0), 0);

/** What was left out of the time, as large as the icons of the kinds. Banded in the paler color of each kind the bars have, in the order they are stacked, so none of them is missing from the key. */
const LeftOut = ({ kinds }: { kinds: Category[] }) => (
  <span aria-hidden style={{ display: "flex", flexDirection: "column-reverse", gap: 1, width: 18, height: 18, borderRadius: 5, overflow: "hidden", flex: "none" }}>
    {kinds.map((c) => <span key={c} style={{ flex: 1, background: muted(CATEGORY_COLOR[c]) }} />)}
  </span>
);

export function Legend({ shown, left, goal }: { shown: Category[]; left: Category[]; goal: number }) {
  return (
    <ul style={{ display: "flex", flexWrap: "wrap", gap: "4px 14px", fontSize: 13, color: C.muted }}>
      {shown.map((c) => (
        <li key={c} style={{ display: "flex", alignItems: "center", gap: 7 }}>
          <KindIcon kind={c} size={18} />
          {CATEGORY_LABELS[c]}
        </li>
      ))}
      {left.length > 0 && <li style={{ display: "flex", alignItems: "center", gap: 7, whiteSpace: "nowrap" }}><LeftOut kinds={left} />Not counted</li>}
      {goal > 0 && (
        <li style={{ display: "flex", alignItems: "center", gap: 7 }}>
          <span aria-hidden style={{ width: 16, borderTop: `2px dashed ${C.muted}` }} />
          Goal {duration(goal)}
        </li>
      )}
    </ul>
  );
}

const STEPS = [5, 10, 15, 30, 60, 120, 300, 600, 1200, 3000].map((m) => m * 60);

/** Few enough round ticks to read, with the top one just above the tallest bar. */
function scale(max: number) {
  const step = STEPS.find((s) => max / s <= 4) ?? Math.ceil(max / 4 / 3600) * 3600;
  const count = Math.max(1, Math.ceil(max / step));
  return { top: step * count, ticks: Array.from({ length: count + 1 }, (_, i) => i * step) };
}

/** A line across the days at the height of each, and none where there is no goal. */
const stepsOf = (heights: number[]) => heights.map((h, i) => (h > 0 ? `${heights[i - 1]! > 0 ? "V" : `M${i} `}${(1 - h).toFixed(4)}H${i + 1}` : "")).join("");

/** A bar of the graph: `key` is the first day under it and `last` the final one. */
export type PickedBar = { key: string; last: string; label: string };
type Bucket = PickedBar & { short: string } & Totals & Uncounted;

function buckets(days: Day[]): Bucket[] {
  if (days.length <= 31) {
    return days.map((d) => ({
      ...d, key: d.day, last: d.day, label: dayLabel(d.day, { weekday: "short", month: "short", day: "numeric" }),
      short: days.length <= 7 ? dayLabel(d.day, { weekday: "short" }) : dayLabel(d.day),
    }));
  }
  return bars(days).map((week) => {
    const sum = Object.fromEntries(CATEGORIES.map((c) => [c, week.reduce((s, d) => s + d[c], 0)])) as Totals;
    const uncounted = Object.fromEntries(CATEGORIES.map((c) => [c, week.reduce((s, d) => s + (d.uncounted?.[c] ?? 0), 0)]));
    return { ...sum, uncounted, key: week[0]!.day, last: week.at(-1)!.day, label: `Week of ${dayLabel(week[0]!.day)}`, short: dayLabel(week[0]!.day) };
  });
}

const BARS = "M5 20v-7M12 20V5M19 20v-10";
const ROWS = "M4 6h16M4 12h16M4 18h16M10 6v12";
/** An icon for a segment, named for screen readers and for a pointer resting on it. */
const ViewIcon = ({ d, name }: { d: string; name: string }) => (
  <span title={name} style={{ display: "grid", placeItems: "center" }}>
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d={d} /></svg>
    <span className="sr-only">{name}</span>
  </span>
);

/**
 * `hrefFor` is where a bar leads. A mouse resting on a bar shows its numbers,
 * and a click pins the bar, so it stays picked while the cards below are read.
 * A finger picks and pins with one tap. A second click or tap on the pinned bar,
 * or on its numbers, goes. A drag never goes. The rows of the table are picked
 * and go like the bars, except that a resting mouse picks none.
 * `onPick` hears which bar is picked, for other cards to show its days.
 */
export function TimeChart({ title, days, goals, hrefFor, onPick }: { title: string; days: Day[]; /** What each day's goal was, in seconds. */ goals: number[]; hrefFor?: (from: string, to: string) => string; onPick?: (bar: PickedBar | null) => void }) {
  const router = useRouter();
  // By its days and not its place, because the bars change under it with Back, the arrow keys, or a new day.
  const [pickedId, setPickedId] = useState<string | null>(null);
  // A pinned bar stays picked as the pointer moves on or leaves. Only an unpinned one follows a resting mouse.
  // A tap pins too, since Safari can tell a scroll after it as a mouse leaving.
  const [pinned, setPinned] = useState(false);
  const press = useRef<{ x: number; was: number | null; moved: boolean } | null>(null);
  const [table, setTable] = useState(false);
  // The same for as long as the graph shows the same days, however often a finger on it moves.
  const data = useMemo(() => buckets(days).map((b) => ({ ...b, times: kindTimes(b) })), [days]);
  const daily = days.length <= 31, steady = goals.every((g) => g === goals[0]);
  const goal = daily ? Math.max(...goals) : 0;
  const { top, ticks } = scale(Math.max(60, goal, ...data.map((d) => totalOf(d) + totalOf(d.uncounted))));
  const shown = CATEGORIES.filter((c) => data.some((d) => d[c] > 0));
  const left = CATEGORIES.filter((c) => data.some((d) => d.uncounted?.[c]));
  // Four or five labels are the most that fit side by side on a phone.
  const labelEvery = data.length <= 7 ? 1 : Math.ceil(data.length / 4.5);
  const spots = data.map((d, i) => ({
    // The last day too, because a day and the week that starts on it are different bars.
    id: `${d.key} ${d.last}`, first: dayNumber(d.key), last: dayNumber(d.last),
    left: (i / data.length) * 100, width: 100 / data.length, height: ((totalOf(d) + totalOf(d.uncounted)) / top) * 100,
  }));
  const place = spots.findIndex((s) => s.id === pickedId);
  const active = place < 0 ? null : place;
  const picked = active === null ? null : data[active];
  const parts = picked ? shown.filter((c) => picked[c] > 0) : [];
  const skipped = totalOf(picked?.uncounted);
  const HEIGHT = 190;
  const LABELS = 24;
  // A drag calls this on every move, and the cards that follow only need to hear when the bar changes.
  const told = useRef<string | null>(null);
  const setActive = (i: number | null) => {
    const bar = i === null ? null : data[i] ?? null;
    const id = bar && spots[i!]!.id;
    setPickedId(id);
    if (id === told.current) return;
    told.current = id;
    onPick?.(bar && { key: bar.key, last: bar.last, label: bar.label });
  };

  // Worked out from the position, because a finger keeps talking to the bar it first landed on, however far it moves.
  const follow = (e: PointerEvent<HTMLElement>) => {
    const { left, width } = e.currentTarget.getBoundingClientRect();
    setActive(Math.min(data.length - 1, Math.max(0, Math.floor(((e.clientX - left) / width) * data.length))));
  };
  const figure = useRef<HTMLElement>(null);
  useBarSlide(figure, spots, top, goal);
  // A lifted finger leaves the numbers up to be read, and scrolling to the cards that follow the bar keeps it.
  // A tap anywhere but those cards puts the legend back.
  const isPicked = active !== null;
  const unpick = useRef(() => {});
  unpick.current = () => { setPinned(false); setActive(null); };
  // Its bar is gone. Before the paint, so the cards never show it beside bars that do not have it.
  useLayoutEffect(() => { if (pickedId !== null && active === null) unpick.current(); }, [pickedId, active]);
  useEffect(() => {
    if (!isPicked) return;
    const away = (e: Event) => { if (!figure.current?.contains(e.target as Node) && !(e.target as Element).closest?.("[data-follows-pick]")) unpick.current(); };
    const escape = (e: KeyboardEvent) => { if (e.key === "Escape") unpick.current(); };
    document.addEventListener("click", away);
    document.addEventListener("keydown", escape);
    return () => { document.removeEventListener("click", away); document.removeEventListener("keydown", escape); };
  }, [isPicked]);

  // As with the bars: the first tap picks, the second goes to its days, and so does a key on a row that has the focus.
  const tapRow = (i: number) => (e: MouseEvent) => {
    const p = press.current;
    press.current = null;
    if (hrefFor && (e.detail === 0 || p?.was === i)) return router.push(hrefFor(data[i]!.key, data[i]!.last));
    setActive(i);
    setPinned(true);
  };
  const betweenRows = (e: KeyPress<HTMLElement>) => {
    const by = { ArrowDown: 1, ArrowUp: -1, Home: -data.length, End: data.length }[e.key], rows = [...e.currentTarget.querySelectorAll("button")];
    if (!by || e.metaKey || e.ctrlKey || e.altKey) return;
    e.preventDefault();
    rows[Math.min(rows.length - 1, Math.max(0, rows.indexOf(e.target as HTMLButtonElement) + by))]?.focus();
  };

  return (
    <figure ref={figure} className="time-chart" data-crowded={shown.length + Number(left.length > 0) + Number(goal > 0) > 6 || undefined} data-picked={picked ? true : undefined} data-pinned={(pinned && !table) || undefined}>
      {/* Clear of the key below, which would otherwise crowd the toggle. */}
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, marginBottom: 10 }}>
        <h2 style={{ fontSize: 17, whiteSpace: "nowrap" }}>{title}</h2>
        <span className="one-line chart-readout" style={{ fontSize: 14 }}>
          {picked && (hrefFor ? (
            <Link href={hrefFor(picked.key, picked.last)} className="row-link readout"><strong>{duration(totalOf(picked))}</strong> <span style={{ color: C.muted }}>{picked.label}</span><Chevron /></Link>
          ) : <><strong>{duration(totalOf(picked))}</strong> <span style={{ color: C.muted }}>{picked.label}</span></>)}
        </span>
        <Segmented
          label="Show as" value={table} onChange={(t) => { setTable(t); unpick.current(); }} style={{ flex: "none" }}
          options={[{ value: false, label: <ViewIcon d={BARS} name="Graph" /> }, { value: true, label: <ViewIcon d={ROWS} name="Table" /> }]}
        />
      </div>
      {table ? (
        // Exactly as tall as the graph it stands in for, so nothing below it moves.
        <div className="scroll-table" role="group" aria-label={title} style={{ height: `calc(var(--readout) + ${12 + HEIGHT + LABELS}px)` }}>
          <table style={{ fontVariantNumeric: "tabular-nums", fontSize: 14 }}>
            <thead>
              <tr>
                {["", "Total", ...shown, ...(left.length ? ["Not counted"] : [])].map((h, i) => (
                  <th key={i} scope="col" style={{ textAlign: i ? "right" : "left", paddingBlock: 4, fontWeight: 600, fontSize: 13, color: C.muted, whiteSpace: "nowrap" }}>
                    {CATEGORIES.includes(h as Category) ? <span style={{ display: "inline-flex", verticalAlign: "middle" }} title={CATEGORY_LABELS[h as Category]}><KindIcon kind={h as Category} size={20} /><span className="sr-only">{CATEGORY_LABELS[h as Category]}</span></span> : h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody onKeyDown={betweenRows}>
              {data.map((d, i) => (
                <tr key={spots[i]!.id} className="day-row" data-picked={active === i || undefined} style={{ borderTop: `1px solid ${C.line}` }} onPointerDown={() => { press.current = { x: 0, was: active, moved: false }; }} onClick={tapRow(i)}>
                  <th scope="row" style={{ textAlign: "left", fontWeight: 400 }}><button type="button" tabIndex={i === (active ?? data.length - 1) ? 0 : -1} aria-pressed={active === i} onFocus={() => setActive(i)}>{d.label}</button></th>
                  <td style={{ fontWeight: 600 }}>{totalOf(d) ? duration(totalOf(d)) : "0"}</td>
                  {shown.map((c) => <td key={c} style={{ color: d[c] ? undefined : C.muted }}>{d[c] ? d.times[c] : "0"}</td>)}
                  {left.length > 0 && <td style={{ color: C.muted }}>{totalOf(d.uncounted) ? duration(totalOf(d.uncounted)) : "0"}</td>}
                </tr>
              )).reverse()}
            </tbody>
          </table>
        </div>
      ) : (
        <>
        <div style={{ height: "var(--readout)", marginBottom: 12 }}>
          {picked && (parts.length > 0 || skipped > 0) ? (
            <div style={{ display: "flex", flexWrap: "wrap", gap: "4px 14px", color: C.muted, fontSize: 13 }}>
              {parts.map((c) => (
                <span key={c} style={{ display: "inline-flex", alignItems: "center", gap: 7, whiteSpace: "nowrap" }}>
                  <KindIcon kind={c} size={18} />
                  {/* The legend this stands in for has the same icons with their names. */}
                  <span className="sr-only">{CATEGORY_LABELS[c]}</span>
                  <span style={{ color: C.text }}>{picked.times[c]}</span>
                </span>
              ))}
              {skipped > 0 && <span style={{ display: "inline-flex", alignItems: "center", gap: 7, whiteSpace: "nowrap" }}><LeftOut kinds={left.filter((c) => picked.uncounted?.[c])} />Not counted {duration(skipped)}</span>}
            </div>
          ) : (
            <Legend shown={shown.length || left.length ? shown : ["watching"]} left={left} goal={daily ? goals.at(-1)! : 0} />
          )}
        </div>
        <div style={{ display: "grid", gridTemplateColumns: "auto minmax(0, 1fr)", columnGap: 8 }} onPointerLeave={(e) => { if (e.pointerType !== "mouse") return; press.current = null; if (!pinned) setActive(null); }}>
          <div style={{ position: "relative", width: 32, height: HEIGHT, fontSize: 12, color: C.muted, fontVariantNumeric: "tabular-nums" }}>
            {/* The lines between hours need no label once there is an hour to read them against. */}
            {ticks.filter((t) => top < 3600 || t % 3600 === 0).map((t) => (
              <span key={t} data-at={t} style={{ position: "absolute", right: 0, bottom: (t / top) * HEIGHT - 8, lineHeight: "16px", whiteSpace: "nowrap" }}>{t === 0 ? "0" : duration(t)}</span>
            ))}
          </div>
          <div style={{ position: "relative", height: HEIGHT }}>
            {ticks.map((t) => (
              <div key={t} data-at={t} style={{ position: "absolute", inset: `auto 0 ${(t / top) * 100}%`, borderTop: `1px solid ${t === 0 ? C.lineStrong : C.line}` }} />
            ))}
            {/* Up and down still scrolls the page. Sideways belongs to the bars. */}
            <div
              data-plot onKeyDown={rove}
              // Bars slide in and out at the left edge when the range changes. The rest leaves room for overshoot and focus rings.
              style={{ position: "absolute", inset: 0, clipPath: "inset(-40px -20px -4px -4px)", touchAction: "pan-y" }}
              // A finger may only be scrolling the page, so it picks once it moves sideways or lifts. The cards that follow would change and change back.
              onPointerDown={(e) => { press.current = { x: e.clientX, was: pinned ? active : null, moved: false }; if (!pinned && e.pointerType === "mouse") follow(e); }}
              onPointerMove={(e) => {
                // Lifted without a click: the press began on one bar and ended on the next, or opened a menu.
                if (e.pointerType === "mouse" && e.buttons === 0) press.current = null;
                const p = press.current;
                if (p && Math.abs(e.clientX - p.x) > 8) p.moved = true;
                // A drag carries the pick along, even off a pinned bar. A mouse only passing over leaves a pinned bar be.
                if (p?.moved || (!pinned && e.pointerType === "mouse")) follow(e);
              }}
              // Pinned as the pointer lifts, not on the click that follows. iOS takes a tap that changed the page as a
              // hover and sends no click, so a first tap that waited for its click would leave the bar unpinned.
              onPointerUp={(e) => {
                if (!press.current) return;
                if (!pinned) follow(e);
                setPinned(true);
                if (press.current.moved) press.current = null;
              }}
              // The page scrolled instead. A bar picked only on the way is let go.
              onPointerCancel={() => { press.current = null; if (!pinned) setActive(null); }}
            >
              {data.map((d, i) => (
                <button
                  key={spots[i]!.id}
                  data-bar={spots[i]!.id}
                  type="button"
                  tabIndex={i === (active ?? data.length - 1) ? 0 : -1}
                  aria-label={[`${d.label}: ${duration(totalOf(d))}`, ...(shown.length > 1 ? shown.filter((c) => d[c] > 0).map((c) => `${CATEGORY_LABELS[c]} ${d.times[c]}`) : []), ...(totalOf(d.uncounted) ? [`${duration(totalOf(d.uncounted))} not counted`] : [])].join(", ")}
                  onFocus={() => setActive(i)}
                  onClick={(e) => {
                    const p = press.current;
                    press.current = null;
                    // A key press has no pointer, and a click from one has a detail of 0.
                    if (hrefFor && (e.detail === 0 || (p && !p.moved && p.was === i))) return router.push(hrefFor(d.key, d.last));
                    setActive(i);
                    setPinned(true);
                  }}
                  className="time-bar"
                  data-goes={(pinned && active === i && Boolean(hrefFor)) || undefined}
                  style={{ position: "absolute", top: 0, bottom: 0, left: `${spots[i]!.left}%`, width: `${spots[i]!.width}%`, border: 0, padding: 0, background: "none", display: "flex", flexDirection: "column", justifyContent: "flex-end", alignItems: "center" }}
                >
                  <span className="grow-up time-fill" data-dim={(isPicked && active !== i) || undefined} style={{ animationDelay: `${Math.round((i / data.length) * 260)}ms`, display: "flex", flexDirection: "column", width: "calc(100% - 2px)", maxWidth: 24, height: `${spots[i]!.height}%`, gap: 2, borderRadius: "4px 4px 0 0", overflow: "hidden" }}>
                    {[...left].reverse().map((c) => d.uncounted?.[c] ? <span key={`left ${c}`} style={{ flex: `${d.uncounted[c]} 0 0`, minHeight: 1, background: muted(CATEGORY_COLOR[c]) }} /> : null)}
                    {[...shown].reverse().filter((c) => d[c] > 0).map((c) => (
                      <span key={c} style={{ flex: `${d[c]} 0 0`, minHeight: 1, background: CATEGORY_COLOR[c] }} />
                    ))}
                  </span>
                </button>
              ))}
            </div>
            {goal > 0 && (
              <div aria-hidden data-at={goal} style={{ position: "absolute", inset: `auto 0 ${steady ? (goal / top) * 100 : 0}%`, height: steady ? undefined : "100%", pointerEvents: "none" }}>
                {steady ? <svg width="100%" height="2" style={{ display: "block" }}><line x1="0" x2="100%" y1="1" y2="1" stroke={C.muted} strokeWidth="1.5" strokeDasharray="6 4" /></svg> : (
                  <svg width="100%" height="100%" viewBox={`0 0 ${goals.length} 1`} preserveAspectRatio="none" style={{ display: "block", overflow: "visible" }}><path d={stepsOf(goals.map((g) => g / top))} fill="none" stroke={C.muted} strokeWidth="1.5" strokeDasharray="6 4" vectorEffect="non-scaling-stroke" /></svg>
                )}
              </div>
            )}
          </div>
          <div />
          <div style={{ position: "relative", height: LABELS, fontSize: 12, color: C.muted }}>
            {data.map((d, i) => {
              // Counted from the end, so the most recent bar is always labeled.
              if ((data.length - 1 - i) % labelEvery !== 0 || (i === 0 && data.length > 7)) return null;
              // Centered under its bar, the last one would stick out. It ends where the graph does.
              return (
                <span key={spots[i]!.id} data-bar-label={spots[i]!.id} className="bar-label" data-few={data.length <= 7 || undefined} data-last={i === data.length - 1 || undefined} style={{ position: "absolute", top: 6, left: `${spots[i]!.left}%`, width: `${spots[i]!.width}%`, whiteSpace: "nowrap" }}>
                  <span style={{ width: 0 }}>{d.short}</span>
                </span>
              );
            })}
          </div>
        </div>
        </>
      )}
    </figure>
  );
}

/** Shades are fixed amounts rather than relative to the best day, so one long Sunday does not wash out a whole year. */
const HEAT = [{ from: 1, label: "under 30m" }, { from: 1800, label: "30m" }, { from: 3600, label: "1h" }, { from: 7200, label: "2h or more" }];
const heatLevel = (seconds: number) => HEAT.filter((h) => seconds >= h.from).length;

/** Days lead where `hrefFor` says: a click with a mouse, or a second tap with a finger. */
export function YearMap({ year, hrefFor }: { year: { day: string; seconds: number }[]; hrefFor?: (day: string) => string }) {
  const router = useRouter();
  const scroller = useRef<HTMLDivElement>(null);
  const [active, setActive] = useState<number | null>(null);
  const press = useRef<{ type: string; was: boolean } | null>(null);
  // Today is what matters, and on a phone it starts off screen to the right. Turning the screen would put it there again.
  useEffect(() => {
    const el = scroller.current!;
    const follow = new ResizeObserver(() => { el.scrollLeft = el.scrollWidth; });
    follow.observe(el);
    return () => follow.disconnect();
  }, []);
  const offset = new Date(`${year[0]!.day}T00:00:00Z`).getUTCDay();
  const CELL = 13, STEP = 16;
  const weeks = Math.ceil((year.length + offset) / 7);
  const width = weeks * STEP - (STEP - CELL);
  const activeDays = year.filter((d) => d.seconds > 0).length;
  const picked = active === null ? null : year[active];
  const now = active ?? year.length - 1;
  /** As the days lie there: a week to each side, a day up or down. */
  const move = (e: KeyPress<HTMLElement>) => {
    if (e.key === "Enter" && active !== null && hrefFor) return router.push(hrefFor(year[active]!.day));
    const by = { ArrowRight: 7, ArrowLeft: -7, ArrowDown: 1, ArrowUp: -1, Home: -year.length, End: year.length }[e.key];
    if (!by || e.metaKey || e.ctrlKey || e.altKey) return;
    e.preventDefault();
    const to = Math.min(year.length - 1, Math.max(0, now + by));
    setActive(to);
    const el = scroller.current!, at = (Math.floor((to + offset) / 7) / weeks) * el.scrollWidth;
    if (at < el.scrollLeft + STEP || at > el.scrollLeft + el.clientWidth - 2 * STEP) el.scrollLeft = at - el.clientWidth / 2;
  };
  const months = year.flatMap((d, i) => (d.day.endsWith("-01") ? [{ label: dayLabel(d.day, { month: "short" }), week: Math.floor((i + offset) / 7) }] : []));
  return (
    <figure onFocus={() => { if (byKeys() && active === null) setActive(now); }} onBlur={(e) => { if (byKeys() && !e.currentTarget.contains(e.relatedTarget)) setActive(null); }}>
      <div
        ref={scroller} className="scroll-x" tabIndex={0} role="slider" aria-label="Past year, day by day" aria-valuemin={0} aria-valuemax={year.length - 1} aria-valuenow={now} aria-valuetext={`${dayLabel(year[now]!.day, { weekday: "short", month: "short", day: "numeric" })}: ${year[now]!.seconds ? duration(year[now]!.seconds) : "nothing"}`}
        onKeyDown={move} onPointerLeave={(e) => { if (e.pointerType === "mouse") setActive(null); }}
      >
        {/* Never smaller than a finger can point at. A wide card stretches it to its edges. */}
        <svg viewBox={`0 0 ${width} ${7 * STEP + 18}`} role="img" aria-label={`${plural(activeDays, "day")} with immersion in the past year.`} style={{ display: "block", width: "100%", minWidth: width }}>
          {/* A month that has just begun is wider than its one column, so its name ends where the map does. */}
          {months.map((m) => <text key={m.week} {...(m.week === weeks - 1 ? { x: width, textAnchor: "end" } : { x: m.week * STEP })} y={11} fontSize="12" fill={C.muted}>{m.label}</text>)}
          {year.map((d, i) => (
            <g
              key={d.day} aria-hidden style={hrefFor ? { cursor: "pointer" } : undefined}
              onPointerEnter={(e) => { if (e.pointerType === "mouse") setActive(i); }}
              onPointerDown={(e) => { press.current = { type: e.pointerType, was: active === i }; }}
              onClick={() => {
                const p = press.current;
                press.current = null;
                setActive(i);
                if (hrefFor && p && (p.type === "mouse" || p.was)) router.push(hrefFor(d.day));
              }}
            >
              <rect x={Math.floor((i + offset) / 7) * STEP} y={((i + offset) % 7) * STEP + 18} width={STEP} height={STEP} fill="transparent" />
              <rect
                x={Math.floor((i + offset) / 7) * STEP} y={((i + offset) % 7) * STEP + 18} width={CELL} height={CELL} rx="3"
                fill={`var(--heat-${heatLevel(d.seconds)})`} stroke={active === i ? C.text : "none"} strokeWidth="1.5"
              />
            </g>
          ))}
        </svg>
      </div>
      <figcaption style={{ display: "flex", flexWrap: "wrap", justifyContent: "space-between", gap: "6px 16px", marginTop: 10, fontSize: 13, color: C.muted, minHeight: 20 }}>
        <span>
          {picked ? (
            hrefFor ? (
              <Link href={hrefFor(picked.day)} className="row-link readout"><strong style={{ color: C.text }}>{picked.seconds ? duration(picked.seconds) : "Nothing"}</strong> on {dayLabel(picked.day, { weekday: "short", month: "short", day: "numeric" })}<Chevron /></Link>
            ) : <><strong style={{ color: C.text }}>{picked.seconds ? duration(picked.seconds) : "Nothing"}</strong> on {dayLabel(picked.day, { weekday: "short", month: "short", day: "numeric" })}</>
          ) : plural(activeDays, "active day")}
        </span>
        <span style={{ display: "flex", alignItems: "center", gap: 5 }}>
          Less
          {[0, 1, 2, 3, 4].map((l) => <span key={l} title={l ? HEAT[l - 1]!.label : "nothing"} style={{ width: 12, height: 12, borderRadius: 3, background: `var(--heat-${l})` }} />)}
          2h+
        </span>
      </figcaption>
    </figure>
  );
}

const wholeOf = (s: Sum) => s.seconds + s.uncounted;

/**
 * Rows that change places slide there instead of jumping, as when the graph above
 * picks another day and its list replaces the last one. New rows fade in. A row
 * caught halfway by the next change starts again from where it is on screen.
 * `keep` is how many rows to leave room for, so the cards below never move.
 */
function useGlide(list: RefObject<HTMLElement | null>, keep: number) {
  const was = useRef(new Map<string, number>());
  const first = useRef(true);
  useLayoutEffect(() => {
    const el = list.current;
    if (!el) return;
    const rows = [...el.children].filter((r): r is HTMLElement => r instanceof HTMLElement && r.dataset.key !== undefined);
    const still = first.current || calm();
    // Everything is read before anything moves. A row that starts to slide would have the next one measured all over again.
    const now = new Map(rows.map((row) => [row.dataset.key!, row.offsetTop]));
    // Every row is one line, so one row's height gives the room for all of them.
    const tall = rows.find((r) => r.dataset.key)?.getBoundingClientRect().height;
    const moves = still ? [] : rows.map((row) => {
      const before = was.current.get(row.dataset.key!), old = row.getAnimations();
      if (before === undefined) return { row, old, from: null, opacity: 0 };
      // Also before the old slide is cancelled, which puts the row back where the layout has it.
      const style = getComputedStyle(row);
      return { row, old, from: before + new DOMMatrix(style.transform).m42 - now.get(row.dataset.key!)!, opacity: Number(style.opacity) };
    });
    for (const { row, old, from, opacity } of moves) {
      if (from !== null && Math.abs(from) <= 0.5) continue;
      for (const a of old) a.cancel();
      if (from === null) row.animate([{ opacity: 0, transform: "translateY(6px)" }, { opacity: 1, transform: "none" }], { duration: 260, easing: "ease-out" });
      else row.animate([{ transform: `translateY(${from}px)`, opacity }, { transform: "none", opacity: 1 }], { duration: 420, easing: SETTLE });
    }
    was.current = now;
    first.current = false;
    if (tall) el.style.minHeight = `${keep * tall + (keep - 1) * GAP}px`;
  });
}

const GAP = 4;
/**
 * Behind the text rather than under it, which halves the height of the list. What does not count is the paler end of it.
 * As wide as the row and pushed out of it to the left, because moving is cheap to animate and a new width is not.
 */
function Bar({ of, max, color = C.bar }: { of: Sum; max: number; color?: string }) {
  const whole = Math.max(1, (wholeOf(of) / max) * 100), pale = whole * (1 - of.seconds / Math.max(1, wholeOf(of)));
  const first = of.seconds ? color : muted(color);
  // The shadow is there for the moment it goes a little too far, on its way to a full row.
  return <span aria-hidden className="bar-fill"><span style={{ translate: `${whole - 100}%`, background: `linear-gradient(to right, ${color} ${100 - pale}%, ${muted(color)} ${100 - pale}%)`, boxShadow: `-24px 0 0 ${first}` }} /></span>;
}

/** Stands in for the rows when the bar picked in the graph has none. */
const NoRows = ({ children }: { children?: string }) => (children ? <li data-key="" style={{ padding: "5px 10px", color: C.muted, fontSize: 15 }}>{children}</li> : null);

const Time = ({ of }: { of: Sum }) => (
  <span style={{ position: "relative", fontVariantNumeric: "tabular-nums", ...(of.seconds ? { fontWeight: 600 } : { color: C.mutedOnBar }) }}>{duration(of.seconds || of.uncounted)}{!of.seconds && <span className="sr-only"> not counted</span>}</span>
);

/** `keep` and `empty` are for showing one bar of the graph: the rows to leave room for, and what to say when it has none. */
export function BarList({ items, keep = items.length, empty }: { items: ({ name: string; href?: string } & Sum)[]; keep?: number; empty?: string }) {
  const max = Math.max(...items.map(wholeOf), 1);
  const list = useRef<HTMLOListElement>(null);
  useGlide(list, keep);
  return (
    // Without a least width of 0, one long name makes the whole card wider than the phone.
    <ol ref={list} data-follows-pick style={{ position: "relative", display: "grid", alignContent: "start", gap: GAP, gridTemplateColumns: "minmax(0,1fr)" }}>
      {items.length === 0 && <NoRows>{empty}</NoRows>}
      {items.map((i) => {
        const row = (
          <>
            <Bar of={i} max={max} />
            <span className="one-line" style={{ position: "relative", color: i.seconds ? undefined : C.mutedOnBar }}>{i.name}</span>
            <Time of={i} />
          </>
        );
        return (
          <li key={i.name} data-key={i.name}>
            {i.href ? <Link href={i.href} className="place-row">{row}</Link> : <div className="place-row">{row}</div>}
          </li>
        );
      })}
    </ol>
  );
}

const colorOf = (w: PlaceTotals["ways"][number]) => (w.seconds ? WAYS[w.way].color : muted(WAYS[w.way].color));

/**
 * Time per place, each on one line however it got there. A click goes straight
 * to the place's entries. A card that opened on hover got in the way of the
 * rows below it, so what came which way, such as YouTube on a TV and in a
 * browser, opens on a tap where nothing can hover.
 */
export function PlaceList({ places, hrefFor, keep = places.length, empty }: { places: PlaceTotals[]; hrefFor?: (place: string, way?: Way) => string; keep?: number; empty?: string }) {
  const router = useRouter();
  const max = Math.max(...places.map(wholeOf), 1);
  const [open, setOpen] = useState<string | null>(null);
  const pointer = useRef("");
  const list = useRef<HTMLOListElement>(null);
  // A tap anywhere else closes it, as moving the mouse away would.
  useEffect(() => {
    if (!open) return;
    const away = (e: globalThis.PointerEvent) => { if (!list.current?.querySelector("[data-open]")?.contains(e.target as Node)) setOpen(null); };
    document.addEventListener("pointerdown", away);
    return () => document.removeEventListener("pointerdown", away);
  }, [open]);
  const id = useId();
  useGlide(list, keep);
  return (
    <ol ref={list} data-follows-pick style={{ position: "relative", display: "grid", alignContent: "start", gap: GAP, gridTemplateColumns: "minmax(0,1fr)" }}>
      {places.length === 0 && <NoRows>{empty}</NoRows>}
      {places.map((p, i) => {
        const only = p.ways.length === 1 && p.ways[0]!.way !== "app" ? p.ways[0]!.way : null;
        const goes = Boolean(hrefFor && !p.others);
        // Only a place used more than one way has anything to choose between on its card.
        const split = p.ways.length > 1;
        const opens = !goes || split;
        return (
          // The smallest places told as one keep a key, though their name counts them.
          <li key={p.others ? "" : p.name} data-key={p.others ? "others" : p.name} data-open={open === p.name || undefined} style={{ position: "relative" }} onKeyDown={(e) => { if (e.key === "Escape") setOpen(null); }}>
            <button
              type="button" className="place-row" aria-expanded={opens ? open === p.name : undefined} aria-controls={opens ? `${id}-${i}` : undefined}
              onPointerDown={(e) => { pointer.current = e.pointerType; }}
              // A mouse goes where the card leads, and so does any tap on a row whose card would offer one way only.
              // A finger or the keyboard on a split place opens the card, to choose a way. A row that leads nowhere opens it too.
              onClick={() => {
                if (goes && (pointer.current === "mouse" || !split)) router.push(hrefFor!(p.name));
                else setOpen((was) => (was === p.name ? null : p.name));
                pointer.current = "";
              }}
            >
              <Bar of={p} max={max} color={C.barPlace} />
              <span className="one-line" style={{ position: "relative", color: p.seconds ? undefined : C.mutedOnBar }}>{p.name}{only && <span style={{ color: C.mutedOnBar }}> ({WAYS[only].label})</span>}</span>
              <Time of={p} />
            </button>
            {open === p.name && <PlaceCard place={p} id={`${id}-${i}`} hrefFor={p.others ? undefined : hrefFor} />}
          </li>
        );
      })}
    </ol>
  );
}

function PlaceCard({ place, id, hrefFor }: { place: PlaceTotals; id: string; hrefFor?: (place: string, way?: Way) => string }) {
  const split = place.ways.length > 1;
  return (
    <div id={id} className="place-card">
      {split && (
        <>
          <span aria-hidden className="place-card-bar">{place.ways.map((w) => <span key={w.way} style={{ flex: `${wholeOf(w)} 0 0`, background: colorOf(w) }} />)}</span>
          <ul style={{ display: "grid", gap: 2 }}>
            {place.ways.map((w) => {
              const row = (
                <>
                  <span aria-hidden style={{ width: 8, height: 8, borderRadius: 3, background: colorOf(w) }} />
                  <span style={{ flex: 1 }}>{WAYS[w.way].label}</span>
                  <span style={{ fontVariantNumeric: "tabular-nums", ...(w.seconds ? { fontWeight: 600 } : { color: C.muted }) }}>{duration(w.seconds || w.uncounted)}</span>
                  {!w.seconds && <span style={{ color: C.muted }}>not{"\u00a0"}counted</span>}
                </>
              );
              return <li key={w.way}>{hrefFor ? <Link href={hrefFor(place.name, w.way)} className="way-row">{row}</Link> : <span className="way-row">{row}</span>}</li>;
            })}
          </ul>
        </>
      )}
      {hrefFor ? <Link href={hrefFor(place.name)} className="readout" style={{ fontWeight: 600, textDecoration: "none" }}>{plural(place.count, "entry", "entries")}<Chevron /></Link> : <p style={{ color: C.muted }}>{plural(place.count, "entry", "entries")}</p>}
    </div>
  );
}

/**
 * One whole split into parts. Shares are printed in the legend because narrow parts have no room.
 * A part can be 0 while the graph shows one bar, which keeps every row in place and lets the parts slide.
 */
export function ShareBar({ parts }: { parts: { name: string; seconds: number; color: string; href?: string }[] }) {
  const total = parts.reduce((s, p) => s + p.seconds, 0);
  const share = (p: { seconds: number }) => (total ? `${Math.round((p.seconds / total) * 100)}%` : "");
  return (
    <figure data-follows-pick>
      <div role="img" aria-label={total ? parts.filter((p) => p.seconds).map((p) => `${p.name}: ${duration(p.seconds)}, ${share(p)}`).join(". ") : "Nothing"} className="grow-across share-bar" data-empty={!total || undefined}>
        {parts.map((p) => <span key={p.name} style={{ flexGrow: p.seconds, minWidth: p.seconds ? 5 : 0 }}><span style={{ background: p.color }} /></span>)}
      </div>
      <ul style={{ display: "grid", gap: 4, marginTop: 10 }}>
        {parts.map((p) => {
          const row = (
            <>
              <span aria-hidden style={{ width: 10, height: 10, borderRadius: 3, background: p.color }} />
              <span style={{ flex: 1, color: p.seconds ? undefined : C.muted }}>{p.name}</span>
              <span style={{ color: C.muted, fontVariantNumeric: "tabular-nums" }}>{share(p)}</span>
              <strong style={{ fontVariantNumeric: "tabular-nums", minWidth: 58, textAlign: "right", ...(p.seconds ? {} : { fontWeight: 400, color: C.muted }) }}>{duration(p.seconds)}</strong>
            </>
          );
          const style = { display: "flex", alignItems: "center", gap: 8, fontSize: 15 } as const;
          return <li key={p.name}>{p.href ? <Link href={p.href} className="row-link tap-row" style={style}>{row}</Link> : <div style={style}>{row}</div>}</li>;
        })}
      </ul>
    </figure>
  );
}
