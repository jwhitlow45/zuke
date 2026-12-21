"use client";

import { useEffect, useRef, useState, type PointerEvent } from "react";
import { CATEGORIES, CATEGORY_LABELS, type Category } from "@/lib/categories";
import { dayLabel, duration, plural } from "@/lib/format";
import { C, CATEGORY_COLOR } from "@/lib/theme";

type Totals = Record<Category, number>;
type Day = { day: string } & Totals;

const totalOf = (d: Totals) => CATEGORIES.reduce((sum, c) => sum + d[c], 0);

const Swatch = ({ category }: { category: Category }) => (
  <span aria-hidden style={{ width: 10, height: 10, borderRadius: 3, background: CATEGORY_COLOR[category], flex: "none" }} />
);

export function Legend({ shown, goal }: { shown: Category[]; goal: number }) {
  return (
    <ul style={{ display: "flex", flexWrap: "wrap", gap: "4px 14px", fontSize: 13, color: C.muted }}>
      {shown.map((c) => (
        <li key={c} style={{ display: "flex", alignItems: "center", gap: 7 }}>
          <Swatch category={c} />
          {CATEGORY_LABELS[c]}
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

type Bucket = { key: string; label: string; short: string } & Totals;

/** Daily bars up to a month. Beyond that a bar per day would be thinner than a finger, so weeks. */
function buckets(days: Day[]): Bucket[] {
  if (days.length <= 31) {
    return days.map((d) => ({
      ...d, key: d.day, label: dayLabel(d.day, { weekday: "short", month: "short", day: "numeric" }),
      short: days.length <= 7 ? dayLabel(d.day, { weekday: "short" }) : dayLabel(d.day),
    }));
  }
  const out: Bucket[] = [];
  // Counted back from today, so the last bar is always a full week.
  for (let end = days.length; end > 0; end -= 7) {
    const week = days.slice(Math.max(0, end - 7), end);
    const sum = Object.fromEntries(CATEGORIES.map((c) => [c, week.reduce((s, d) => s + d[c], 0)])) as Totals;
    out.unshift({ ...sum, key: week[0]!.day, label: `Week of ${dayLabel(week[0]!.day)}`, short: dayLabel(week[0]!.day) });
  }
  return out;
}

const BARS = "M5 20v-7M12 20V5M19 20v-10";
const ROWS = "M4 6h16M4 12h16M4 18h16M10 6v12";

export function TimeChart({ title, days, goalSeconds }: { title: string; days: Day[]; goalSeconds: number }) {
  const [active, setActive] = useState<number | null>(null);
  const [table, setTable] = useState(false);
  const data = buckets(days);
  const daily = days.length <= 31;
  const goal = daily && goalSeconds > 0 ? goalSeconds : 0;
  const { top, ticks } = scale(Math.max(60, goal, ...data.map(totalOf)));
  const shown = CATEGORIES.filter((c) => data.some((d) => d[c] > 0));
  // Four or five labels are the most that fit side by side on a phone.
  const labelEvery = data.length <= 7 ? 1 : Math.ceil(data.length / 4.5);
  const picked = active === null ? null : data[active];
  const parts = picked ? shown.filter((c) => picked[c] > 0) : [];
  const HEIGHT = 190;
  const LABELS = 24;
  // Room for two lines, whatever is in them. More would push the bars down from under the finger that picked one.
  const READOUT = 44;

  // Worked out from the position, because a finger keeps talking to the bar it first landed on, however far it moves.
  const follow = (e: PointerEvent<HTMLElement>) => {
    const { left, width } = e.currentTarget.getBoundingClientRect();
    setActive(Math.min(data.length - 1, Math.max(0, Math.floor(((e.clientX - left) / width) * data.length))));
  };
  const figure = useRef<HTMLElement>(null);
  // A lifted finger leaves the numbers up to be read. Touching anything else puts the legend back.
  const isPicked = active !== null;
  useEffect(() => {
    if (!isPicked) return;
    const away = (e: Event) => { if (!figure.current?.contains(e.target as Node)) setActive(null); };
    document.addEventListener("pointerdown", away);
    return () => document.removeEventListener("pointerdown", away);
  }, [isPicked]);

  return (
    <figure ref={figure}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, marginBottom: 2 }}>
        <h2 style={{ fontSize: 17, whiteSpace: "nowrap" }}>{title}</h2>
        <span role="status" className="one-line" style={{ marginLeft: "auto", fontSize: 14 }}>{picked && !table && <><strong>{duration(totalOf(picked))}</strong> <span style={{ color: C.muted }}>{picked.label}</span></>}</span>
        <button type="button" className="round" aria-label="Show as a table" aria-pressed={table} title={table ? "Show as a graph" : "Show as a table"} onClick={() => setTable(!table)} style={{ margin: "-6px -10px -6px 0", color: C.muted }}>
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d={table ? BARS : ROWS} /></svg>
        </button>
      </div>
      {table ? (
        // Exactly as tall as the graph it stands in for, so nothing below it moves.
        <div className="scroll-table" tabIndex={0} aria-label={title} style={{ height: READOUT + 12 + HEIGHT + LABELS }}>
          <table style={{ fontVariantNumeric: "tabular-nums", fontSize: 14 }}>
            <thead>
              <tr>
                {["", "Total", ...shown].map((h, i) => (
                  <th key={i} scope="col" style={{ textAlign: i ? "right" : "left", padding: "4px 0 4px 10px", fontWeight: 600, fontSize: 13, color: C.muted, whiteSpace: "nowrap" }}>
                    {CATEGORIES.includes(h as Category) ? <span style={{ display: "inline-flex", alignItems: "center", gap: 5 }}><Swatch category={h as Category} />{CATEGORY_LABELS[h as Category]}</span> : h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {[...data].reverse().map((d) => (
                <tr key={d.key} style={{ borderTop: `1px solid ${C.line}` }}>
                  <th scope="row" style={{ textAlign: "left", fontWeight: 400, padding: "4px 0", whiteSpace: "nowrap" }}>{d.label}</th>
                  <td style={{ textAlign: "right", padding: "4px 0 4px 10px", fontWeight: 600 }}>{totalOf(d) ? duration(totalOf(d)) : "0"}</td>
                  {shown.map((c) => <td key={c} style={{ textAlign: "right", padding: "4px 0 4px 10px", color: d[c] ? undefined : C.muted }}>{d[c] ? duration(d[c]) : "0"}</td>)}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <>
        <div style={{ height: READOUT, marginBottom: 12 }}>
          {picked && parts.length > 0 ? (
            <div style={{ display: "flex", flexWrap: "wrap", gap: "4px 14px", color: C.muted, fontSize: 13 }}>
              {parts.map((c) => (
                <span key={c} style={{ display: "inline-flex", alignItems: "center", gap: 7, whiteSpace: "nowrap" }}>
                  <Swatch category={c} />
                  {/* All five names would need a third line. The colors are the same as in the legend this stands in for. */}
                  <span className={parts.length > 4 ? "sr-only" : undefined}>{CATEGORY_LABELS[c]}</span>
                  <span style={{ color: C.text }}>{duration(picked[c])}</span>
                </span>
              ))}
            </div>
          ) : (
            <Legend shown={shown.length ? shown : ["watching"]} goal={goal} />
          )}
        </div>
        <div style={{ display: "grid", gridTemplateColumns: "auto minmax(0, 1fr)", columnGap: 8 }} onPointerLeave={(e) => { if (e.pointerType === "mouse") setActive(null); }}>
          <div style={{ position: "relative", width: 32, height: HEIGHT, fontSize: 12, color: C.muted, fontVariantNumeric: "tabular-nums" }}>
            {/* The lines between hours need no label once there is an hour to read them against. */}
            {ticks.filter((t) => top < 3600 || t % 3600 === 0).map((t) => (
              <span key={t} style={{ position: "absolute", right: 0, bottom: (t / top) * HEIGHT - 8, lineHeight: "16px", whiteSpace: "nowrap" }}>{t === 0 ? "0" : duration(t)}</span>
            ))}
          </div>
          <div style={{ position: "relative", height: HEIGHT }}>
            {ticks.map((t) => (
              <div key={t} style={{ position: "absolute", inset: `auto 0 ${(t / top) * 100}%`, borderTop: `1px solid ${t === 0 ? C.lineStrong : C.line}` }} />
            ))}
            {/* Up and down still scrolls the page. Sideways belongs to the bars. */}
            <div style={{ position: "absolute", inset: 0, display: "flex", touchAction: "pan-y" }} onPointerDown={follow} onPointerMove={follow}>
              {data.map((d, i) => (
                <button
                  key={d.key}
                  type="button"
                  aria-label={`${d.label}: ${duration(totalOf(d))}`}
                  onFocus={() => setActive(i)}
                  onClick={() => setActive(i)}
                  style={{ flex: 1, minWidth: 0, border: 0, padding: 0, background: active === i ? C.sunken : "none", display: "flex", flexDirection: "column", justifyContent: "flex-end", alignItems: "center" }}
                >
                  <span className="grow-up" style={{ animationDelay: `${Math.round((i / data.length) * 260)}ms`, display: "flex", flexDirection: "column", width: "calc(100% - 2px)", maxWidth: 24, height: `${(totalOf(d) / top) * 100}%`, gap: 2, borderRadius: "4px 4px 0 0", overflow: "hidden", opacity: isPicked && active !== i ? 0.4 : 1, transition: "opacity .12s" }}>
                    {[...shown].reverse().filter((c) => d[c] > 0).map((c) => (
                      <span key={c} style={{ flex: `${d[c]} 0 0`, minHeight: 1, background: CATEGORY_COLOR[c] }} />
                    ))}
                  </span>
                </button>
              ))}
            </div>
            {goal > 0 && (
              <div aria-hidden style={{ position: "absolute", inset: `auto 0 ${(goal / top) * 100}%`, pointerEvents: "none" }}>
                <svg width="100%" height="2" style={{ display: "block" }}><line x1="0" x2="100%" y1="1" y2="1" stroke={C.muted} strokeWidth="1.5" strokeDasharray="6 4" /></svg>
              </div>
            )}
          </div>
          <div />
          <div style={{ display: "flex", height: LABELS, paddingTop: 6, fontSize: 12, color: C.muted }}>
            {data.map((d, i) => {
              // Centered under its bar, the last one would stick out. It ends where the graph does.
              const side = i === data.length - 1 && data.length > 7 ? "flex-end" : "center";
              return (
                <span key={d.key} style={{ flex: 1, minWidth: 0, display: "flex", justifyContent: side, whiteSpace: "nowrap" }}>
                  {/* Counted from the end, so the most recent bar is always labeled. */}
                  {(data.length - 1 - i) % labelEvery === 0 && (i > 0 || data.length <= 7) ? <span style={{ width: 0, display: "flex", justifyContent: side }}>{d.short}</span> : null}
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

export function YearMap({ year }: { year: { day: string; seconds: number }[] }) {
  const scroller = useRef<HTMLDivElement>(null);
  const [active, setActive] = useState<number | null>(null);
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
  const activeDays = year.filter((d) => d.seconds > 0).length;
  const picked = active === null ? null : year[active];
  const months = year.flatMap((d, i) => (d.day.endsWith("-01") ? [{ label: dayLabel(d.day, { month: "short" }), week: Math.floor((i + offset) / 7) }] : []));
  return (
    <figure>
      <div ref={scroller} className="scroll-x" tabIndex={0} aria-label="Past year, day by day" onPointerLeave={() => setActive(null)}>
        {/* Never smaller than a finger can point at. A wide card stretches it to its edges. */}
        <svg viewBox={`0 0 ${weeks * STEP - (STEP - CELL)} ${7 * STEP + 18}`} role="img" aria-label={`${plural(activeDays, "day")} with immersion in the past year.`} style={{ display: "block", width: "100%", minWidth: weeks * STEP - (STEP - CELL) }}>
          {months.map((m) => <text key={m.week} x={m.week * STEP} y={11} fontSize="12" fill={C.muted}>{m.label}</text>)}
          {year.map((d, i) => (
            <g key={d.day} onPointerEnter={() => setActive(i)} onClick={() => setActive(i)}>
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
        <span role="status">{picked ? <><strong style={{ color: C.text }}>{picked.seconds ? duration(picked.seconds) : "Nothing"}</strong> on {dayLabel(picked.day, { weekday: "short", month: "short", day: "numeric" })}</> : plural(activeDays, "active day")}</span>
        <span style={{ display: "flex", alignItems: "center", gap: 5 }}>
          Less
          {[0, 1, 2, 3, 4].map((l) => <span key={l} title={l ? HEAT[l - 1]!.label : "nothing"} style={{ width: 12, height: 12, borderRadius: 3, background: `var(--heat-${l})` }} />)}
          2h+
        </span>
      </figcaption>
    </figure>
  );
}

export function BarList({ items }: { items: { name: string; seconds: number; count: number }[] }) {
  const max = Math.max(...items.map((i) => i.seconds), 1);
  return (
    // Without a least width of 0, one long name makes the whole card wider than the phone.
    <ol style={{ display: "grid", gap: 4, gridTemplateColumns: "minmax(0,1fr)" }}>
      {items.map((i) => (
        <li key={i.name} title={plural(i.count, "entry", "entries")} style={{ position: "relative", display: "flex", justifyContent: "space-between", gap: 12, padding: "5px 10px", fontSize: 15 }}>
          {/* Behind the text rather than under it, which halves the height of the list. */}
          <span aria-hidden className="grow-across" style={{ position: "absolute", inset: 0, width: `${Math.max(1, (i.seconds / max) * 100)}%`, borderRadius: "0 6px 6px 0", background: C.bar }} />
          <span className="one-line" style={{ position: "relative" }}>{i.name}</span>
          <span style={{ position: "relative", fontVariantNumeric: "tabular-nums", fontWeight: 600 }}>{duration(i.seconds)}</span>
        </li>
      ))}
    </ol>
  );
}

/** One whole split into parts. Shares are printed in the legend because narrow parts have no room. */
export function ShareBar({ parts }: { parts: { name: string; seconds: number; color: string }[] }) {
  const total = parts.reduce((s, p) => s + p.seconds, 0);
  if (total === 0) return null;
  return (
    <figure>
      <div role="img" aria-label={parts.map((p) => `${p.name}: ${duration(p.seconds)}, ${Math.round((p.seconds / total) * 100)}%`).join(". ")} className="grow-across" style={{ display: "flex", gap: 2, height: 12 }}>
        {parts.map((p) => <span key={p.name} style={{ flex: `${p.seconds} 0 0`, minWidth: 3, borderRadius: 3, background: p.color }} />)}
      </div>
      <ul style={{ display: "grid", gap: 4, marginTop: 10 }}>
        {parts.map((p) => (
          <li key={p.name} style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 15 }}>
            <span aria-hidden style={{ width: 10, height: 10, borderRadius: 3, background: p.color }} />
            <span style={{ flex: 1 }}>{p.name}</span>
            <span style={{ color: C.muted, fontVariantNumeric: "tabular-nums" }}>{Math.round((p.seconds / total) * 100)}%</span>
            <strong style={{ fontVariantNumeric: "tabular-nums", minWidth: 58, textAlign: "right" }}>{duration(p.seconds)}</strong>
          </li>
        ))}
      </ul>
    </figure>
  );
}
