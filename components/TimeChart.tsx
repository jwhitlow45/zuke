"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent as KeyPress, type MouseEvent, type PointerEvent } from "react";
import { bars } from "@/lib/bars";
import { CATEGORIES, CATEGORY_LABELS, dayTotal, type Category } from "@/lib/categories";
import { dayLabel, duration, kindTimes } from "@/lib/format";
import { C, CATEGORY_COLOR, muted } from "@/lib/theme";
import { Segmented } from "./Choice";
import { Icon, ICON } from "./Icon";
import { KindIcon } from "./KindIcon";
import { rove } from "./rove";
import { Chevron } from "./ui";
import { useBarSlide } from "./useBarSlide";

type Totals = Record<Category, number>;
/** `uncounted` is drawn on top in muted colors, and is part of no number but its own. */
type Uncounted = { uncounted?: Partial<Totals> };
type Day = { day: string } & Totals & Uncounted;

const dayNumber = (day: string) => Date.parse(day) / 86_400_000;

const nameOf = (kind: Category, leftOut?: boolean) => `${CATEGORY_LABELS[kind]}${leftOut ? " not counted" : ""}`;

/** Where the name of a kind is not in view. */
const Kind = ({ kind, size, leftOut }: { kind: Category; size: number; leftOut?: boolean }) => (
  <span title={nameOf(kind, leftOut)} style={{ display: "inline-flex" }}><KindIcon kind={kind} size={size} leftOut={leftOut} /><span className="sr-only">{nameOf(kind, leftOut)}</span></span>
);

/** Each kind once, also where only some of its time counts. */
function Legend({ shown, left, goal }: { shown: Category[]; left: Category[]; goal: number }) {
  return (
    <ul style={{ display: "flex", flexWrap: "wrap", gap: "4px 14px", fontSize: 13, color: C.muted }}>
      {CATEGORIES.filter((c) => shown.includes(c) || left.includes(c)).map((c) => (
        <li key={c} style={{ display: "flex", alignItems: "center", gap: 7 }}>
          {shown.includes(c) && <KindIcon kind={c} size={18} />}
          {left.includes(c) && <span title="Not counted"><KindIcon kind={c} size={18} leftOut /></span>}
          {CATEGORY_LABELS[c]}
          {left.includes(c) && <span className="sr-only">{shown.includes(c) ? ", partly not counted" : ", not counted"}</span>}
        </li>
      ))}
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

/** An icon for a segment, named for screen readers and for a pointer resting on it. */
const ViewIcon = ({ d, name }: { d: string; name: string }) => (
  <span title={name} style={{ display: "grid", placeItems: "center" }}>
    <Icon d={d} />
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
  const data = useMemo(() => buckets(days).map((b) => ({ ...b, times: kindTimes(b), leftTimes: kindTimes(b.uncounted ?? {}) })), [days]);
  const daily = days.length <= 31, steady = goals.every((g) => g === goals[0]);
  const goal = daily ? Math.max(...goals) : 0;
  const { top, ticks } = scale(Math.max(60, goal, ...data.map((d) => dayTotal(d) + dayTotal(d.uncounted))));
  const shown = CATEGORIES.filter((c) => data.some((d) => d[c] > 0));
  const left = CATEGORIES.filter((c) => data.some((d) => d.uncounted?.[c]));
  // Each has a time of its own above the graph once a bar with all of them is picked.
  const icons = shown.length + left.length;
  // Four or five labels are the most that fit side by side on a phone.
  const labelEvery = data.length <= 7 ? 1 : Math.ceil(data.length / 4.5);
  const spots = data.map((d, i) => ({
    // The last day too, because a day and the week that starts on it are different bars.
    id: `${d.key} ${d.last}`, first: dayNumber(d.key), last: dayNumber(d.last),
    left: (i / data.length) * 100, width: 100 / data.length, height: ((dayTotal(d) + dayTotal(d.uncounted)) / top) * 100,
  }));
  const place = spots.findIndex((s) => s.id === pickedId);
  const active = place < 0 ? null : place;
  const picked = active === null ? null : data[active];
  const parts = picked ? shown.filter((c) => picked[c] > 0) : [], leftParts = left.filter((c) => picked?.uncounted?.[c]);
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
    <figure ref={figure} className="time-chart" data-crowded={icons > 7 ? "more" : icons > 6 ? "" : undefined} data-picked={picked ? true : undefined} data-pinned={(pinned && !table) || undefined}>
      {/* Clear of the key below, which would otherwise crowd the toggle. */}
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, marginBottom: 10 }}>
        <h2 style={{ fontSize: 17, whiteSpace: "nowrap" }}>{title}</h2>
        <span className="one-line chart-readout" style={{ fontSize: 14 }}>
          {picked && (hrefFor ? (
            <Link href={hrefFor(picked.key, picked.last)} className="row-link readout"><strong>{duration(dayTotal(picked))}</strong> <span style={{ color: C.muted }}>{picked.label}</span><Chevron /></Link>
          ) : <><strong>{duration(dayTotal(picked))}</strong> <span style={{ color: C.muted }}>{picked.label}</span></>)}
        </span>
        <Segmented
          label="Show as" value={table} onChange={(t) => { setTable(t); unpick.current(); }} style={{ flex: "none" }}
          options={[{ value: false, label: <ViewIcon d={ICON.graph} name="Graph" /> }, { value: true, label: <ViewIcon d={ICON.table} name="Table" /> }]}
        />
      </div>
      {table ? (
        // Exactly as tall as the graph it stands in for, so nothing below it moves.
        <div className="scroll-table" role="group" aria-label={title} style={{ height: `calc(var(--readout) + ${12 + HEIGHT + LABELS}px)` }}>
          <table style={{ fontVariantNumeric: "tabular-nums", fontSize: 14 }}>
            <thead>
              <tr>
                {["", "Total", ...shown.map((c) => <Kind key={c} kind={c} size={20} />), ...left.map((c) => <Kind key={c} kind={c} size={20} leftOut />)].map((h, i) => (
                  <th key={i} scope="col" style={{ textAlign: i ? "right" : "left", paddingBlock: 4, fontWeight: 600, fontSize: 13, color: C.muted, whiteSpace: "nowrap" }}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody onKeyDown={betweenRows}>
              {data.map((d, i) => (
                <tr key={spots[i]!.id} className="day-row" data-picked={active === i || undefined} style={{ borderTop: `1px solid ${C.line}` }} onPointerDown={() => { press.current = { x: 0, was: active, moved: false }; }} onClick={tapRow(i)}>
                  <th scope="row" style={{ textAlign: "left", fontWeight: 400 }}><button type="button" tabIndex={i === (active ?? data.length - 1) ? 0 : -1} aria-pressed={active === i} onFocus={() => setActive(i)}>{d.label}</button></th>
                  <td style={{ fontWeight: 600 }}>{dayTotal(d) ? duration(dayTotal(d)) : "0"}</td>
                  {shown.map((c) => <td key={c} style={{ color: d[c] ? undefined : C.muted }}>{d[c] ? d.times[c] : "0"}</td>)}
                  {left.map((c) => <td key={`left ${c}`} style={{ color: C.muted }}>{d.uncounted?.[c] ? d.leftTimes[c] : "0"}</td>)}
                </tr>
              )).reverse()}
            </tbody>
          </table>
        </div>
      ) : (
        <>
        <div style={{ height: "var(--readout)", marginBottom: 12 }}>
          {picked && parts.length + leftParts.length > 0 ? (
            <div style={{ display: "flex", flexWrap: "wrap", gap: "4px 14px", color: C.muted, fontSize: 13 }}>
              {parts.map((c) => (
                <span key={c} style={{ display: "inline-flex", alignItems: "center", gap: 7, whiteSpace: "nowrap" }}>
                  {/* The legend this stands in for has the same icons with their names. */}
                  <Kind kind={c} size={18} />
                  <span style={{ color: C.text }}>{picked.times[c]}</span>
                </span>
              ))}
              {leftParts.map((c) => <span key={`left ${c}`} style={{ display: "inline-flex", alignItems: "center", gap: 7, whiteSpace: "nowrap" }}><Kind kind={c} size={18} leftOut />{picked.leftTimes[c]}</span>)}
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
                  aria-label={[`${d.label}: ${duration(dayTotal(d))}`, ...(shown.length > 1 ? shown.filter((c) => d[c] > 0).map((c) => `${CATEGORY_LABELS[c]} ${d.times[c]}`) : []), ...left.filter((c) => d.uncounted?.[c]).map((c) => `${nameOf(c, true)} ${d.leftTimes[c]}`)].join(", ")}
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
