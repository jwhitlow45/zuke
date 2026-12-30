"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import { CATEGORIES } from "@/lib/categories";
import { dayLabel, duration, plural, together } from "@/lib/format";
import { goalDay } from "@/lib/goalMath";
import { historyHref, type HistoryFilter } from "@/lib/historyFilter";
import { leftOf, milestoneName, type MilestoneKind } from "@/lib/milestones";
import { hourName, hoursName, mostlyIn } from "@/lib/timeOfDay";
import type { Coming, Dashboard, ShownDay } from "@/lib/today";
import { useVessel } from "../Lively";
import { Card, Empty } from "../ui";
import { Vessel } from "../Vessel";

/** Smaller sections of Today, which people add themselves. */

const totalOf = (d: ShownDay) => CATEGORIES.reduce((sum, c) => sum + d[c], 0);
const Aside = ({ children }: { children: string }) => <span className="aside-note">{children}</span>;

/** The last seven days, today at the end, each as full as it got. Its goal is the one it had. */
export function Week({ name, days, goals, mine }: { name: string; days: ShownDay[]; goals: number[]; mine: HistoryFilter }) {
  const vessel = useVessel(), week = days.slice(-7).map((day, i, { length }) => ({ day, goal: goals.at(i - length)!, seconds: totalOf(day) }));
  const full = week.filter((d) => d.goal > 0 && d.seconds >= d.goal).length, active = week.filter((d) => d.seconds > 0).length;
  return (
    <Card title={name} aside={<Aside>{week.some((d) => d.goal > 0) ? together(`${full} of 7 full`) : plural(active, "active day")}</Aside>} style={{ paddingBottom: 10 }}>
      <div className="shelf week">
        {week.map(({ day, goal, seconds }, i) => (
          <Link key={day.day} href={historyHref({ ...mine, from: day.day, to: day.day })} prefetch={false} data-today={i === 6 || undefined} title={seconds > 0 ? duration(seconds) : undefined} aria-label={`${dayLabel(day.day, { weekday: "long" })}: ${seconds > 0 ? duration(seconds) : "nothing"}`}>
            <span aria-hidden><Vessel id={vessel} today={day} goalSeconds={goal} label="" /></span>
            <span aria-hidden>{dayLabel(day.day, { weekday: "short" })}</span>
          </Link>
        ))}
      </div>
    </Card>
  );
}

const COLORS: Record<MilestoneKind, string> = { days: "var(--stat-3)", hours: "var(--stat-1)", words: "var(--stat-2)" };

export function NextMilestones({ name, coming, today, children }: { name: string; coming: Coming[]; today: string; children?: ReactNode }) {
  return (
    <Card title={name}>
      {children}
      {coming.length > 0 ? (
        <ul style={{ display: "grid", gap: 14 }}>
          {coming.map((c) => (
            <li key={c.kind} style={{ display: "grid", gap: 6 }}>
              <span className="told-row"><span>{milestoneName(c)}</span><span>{leftOf(c)}{c.on && <>, {together(`about ${goalDay(c.on, today)}`)}</>}</span></span>
              <span aria-hidden className="thin-bar"><span style={{ width: `${Math.max(1, c.share * 100)}%`, background: COLORS[c.kind] }} /></span>
            </li>
          ))}
        </ul>
      ) : <Empty>Nothing logged yet.</Empty>}
    </Card>
  );
}

/** Which part of the day the time is in. */
export function Hours({ name, hours }: { name: string; hours: Dashboard["hours"] }) {
  if (!hours) return <Card title={name}><Empty>Not enough logged automatically{"\u00a0"}yet.</Empty></Card>;
  const { from, seconds } = hours, most = Math.max(...seconds), whole = seconds.reduce((a, b) => a + b, 0), usual = mostlyIn(seconds);
  const share = (s: number) => Math.round((s / whole) * 100);
  const within = (i: number) => usual !== null && (i - usual.from + 24) % 24 < usual.hours;
  const said = usual && `Mostly ${hoursName((from + usual.from) % 24, (from + usual.from + usual.hours) % 24)}`;
  return (
    <Card title={name} aside={said && <Aside>{together(said)}</Aside>}>
      <div role="img" aria-label={seconds.map((s, i) => ({ s, i })).filter(({ s }) => share(s) > 0).map(({ s, i }) => `${hourName((from + i) % 24)}: ${share(s)}%`).join(", ")}>
        <div className="hour-bars">{seconds.map((s, i) => <span key={i} title={share(s) > 0 ? `${hoursName((from + i) % 24, (from + i + 1) % 24)}: ${share(s)}%` : undefined}><i data-in={within(i) || undefined} data-none={s < 60 || undefined} style={{ height: `${(s / most) * 100}%` }} /></span>)}</div>
        <div className="hour-names">{[0, 6, 12, 18].map((i) => <span key={i}>{hourName((from + i) % 24)}</span>)}</div>
      </div>
    </Card>
  );
}
