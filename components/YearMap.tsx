"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type KeyboardEvent as KeyPress } from "react";
import { dayLabel, duration, plural } from "@/lib/format";
import { C } from "@/lib/theme";
import { byKeys } from "./focus";
import { Chevron } from "./ui";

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
