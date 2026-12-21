"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useTransition } from "react";
import { CATEGORIES, CATEGORY_LABELS, RANGES, type Range } from "@/lib/categories";
import { clock, dayLabel, duration, plural, together } from "@/lib/format";
import { historyHref, type HistoryFilter } from "@/lib/historyFilter";
import { languageName } from "@/lib/languages";
import type { Dashboard as Data } from "@/lib/stats";
import { C, CATEGORY_COLOR, R } from "@/lib/theme";
import { vesselInfo } from "@/lib/vessels";
import { BarList, PlaceList, ShareBar, TimeChart, YearMap } from "../charts";
import { LivelyVessel } from "../Lively";
import { Card, Chevron, Empty } from "../ui";

const RANGE_LABELS: Record<Range, string> = { 7: "7 days", 30: "30 days", 90: "90 days", 365: "Year" };

function Stat({ label, value, note, href }: { label: string; value: string; note?: string; href?: string }) {
  return (
    <div>
      <dt style={{ fontSize: 14, color: C.muted }}>{label}</dt>
      <dd style={{ fontSize: 24, fontWeight: 650, letterSpacing: "-0.02em", lineHeight: 1.25 }}>{href ? <Link href={href} className="row-link" style={{ display: "inline" }}>{value}</Link> : value}</dd>
      {note && <dd style={{ fontSize: 13, color: C.muted }}>{note}</dd>}
    </div>
  );
}

export function Dashboard({ data, languages, language, range, isNew, vessel }: { data: Data; vessel: string; languages: string[]; language: string | null; range: Range; isNew: boolean }) {
  const router = useRouter();
  const [loading, startTransition] = useTransition();
  const live = data.nowPlaying.length > 0;

  // Keeps a dashboard left open on a tablet current, without polling a hidden tab.
  useEffect(() => {
    const timer = setInterval(() => document.visibilityState === "visible" && router.refresh(), live ? 20_000 : 90_000);
    return () => clearInterval(timer);
  }, [router, live]);

  const go = (next: { language?: string | null; range?: Range }) => {
    const params = new URLSearchParams();
    const l = next.language === undefined ? language : next.language;
    const r = next.range ?? range;
    if (l && languages.length > 1) params.set("language", l);
    if (r !== 30) params.set("range", String(r));
    startTransition(() => router.push(`/?${params}`, { scroll: false }));
  };

  const total = CATEGORIES.reduce((s, c) => s + data.today[c], 0);
  const left = data.goalSeconds - total;
  const counted = data.since ? data.days.filter((d) => d.day >= data.since!).length : range;
  const change = data.previousSeconds ? Math.round(((data.rangeSeconds - data.previousSeconds) / data.previousSeconds) * 100) : null;
  const otherSubtitles = data.subtitles.map((s) => s.name).filter((n) => n !== "none" && n !== "unknown" && !languages.includes(n)).sort();
  const subtitleColor = (name: string) =>
    name === "none" ? "var(--kyuri)" : name === "unknown" ? C.lineStrong : languages.includes(name) ? "var(--nasu)" : (["var(--takuan)", "var(--ume)", "var(--shiba)"][otherSubtitles.indexOf(name)] ?? C.muted);
  const subtitleName = (name: string) => (name === "none" ? "No subtitles" : name === "unknown" ? "Not known" : `${languageName(name)} subtitles`);
  // Everything here leads to the entries behind it, for the language picked above and the days the numbers cover.
  const today = data.days.at(-1)?.day ?? "";
  const mine: HistoryFilter = language ? { language } : {};
  const inRange: HistoryFilter = { ...mine, from: data.since ?? data.days[0]?.day, to: today };
  const days = (from: string, to = from) => historyHref({ ...mine, from, to });

  return (
    <div className="columns">
      <h1 className="sr-only">Today</h1>
      {data.reviewCount > 0 && (
        <Link href="/review" className="row-link" style={{ display: "flex", alignItems: "center", gap: 12, padding: "9px 14px 9px 16px", borderRadius: R.card, background: C.accentWash, fontWeight: 600 }}>
          <span style={{ flex: 1 }}>{plural(data.reviewCount, "item")} to check</span>
          <Chevron />
        </Link>
      )}

      {languages.length > 1 && (
        <div className="scroll-x chips" role="group" aria-label="Language">
          <button type="button" className="chip" aria-pressed={language === null} onClick={() => go({ language: null })}>All languages</button>
          {languages.map((l) => <button type="button" key={l} className="chip" aria-pressed={language === l} onClick={() => go({ language: l })}>{languageName(l)}</button>)}
        </div>
      )}

      <div className="columns" style={{ opacity: loading ? 0.55 : 1, transition: "opacity .15s" }}>
        <div className="columns lead beside">
          <Card>
            <div style={{ display: "grid", gridTemplateColumns: "minmax(104px, min(39%, 168px)) minmax(0, 1fr)", gap: 18, alignItems: "center" }}>
              <LivelyVessel id={vessel} today={data.today} goalSeconds={data.goalSeconds} day={data.days.at(-1)?.day ?? ""} />
              <div style={{ minWidth: 0 }}>
                <Link href={days(today)} className="row-link">
                  <p style={{ fontSize: 14, color: C.muted }}>Today</p>
                  <p style={{ fontSize: 48, fontWeight: 700, letterSpacing: "-0.04em", lineHeight: 1.05 }}>{duration(total)}</p>
                </Link>
                {data.goalSeconds > 0 && <p style={{ color: left > 0 ? C.muted : C.good, fontSize: 15, marginTop: 4 }}>{left > 0 ? `${duration(left)} to ${vesselInfo(vessel).toward}` : vesselInfo(vessel).done}</p>}
                <ul style={{ marginTop: 12, display: "grid", gap: 4, fontSize: 14 }}>
                  {CATEGORIES.filter((c) => data.today[c] > 0).map((c) => (
                    <li key={c}>
                      <Link href={historyHref({ ...mine, from: today, to: today, kind: c })} className="row-link tap-row" style={{ display: "flex", alignItems: "center", gap: 8 }}>
                        <span aria-hidden style={{ width: 10, height: 10, borderRadius: 3, background: CATEGORY_COLOR[c] }} />
                        <span style={{ flex: 1 }}>{CATEGORY_LABELS[c]}</span>
                        <span style={{ fontVariantNumeric: "tabular-nums" }}>{duration(data.today[c])}</span>
                      </Link>
                    </li>
                  ))}
                </ul>
              </div>
            </div>
            {data.nowPlaying.map((p, i) => (
              <div key={i} style={{ marginTop: 14, padding: "10px 14px", borderRadius: R.control, background: C.sunken, fontSize: 14 }}>
                <div style={{ display: "flex", justifyContent: "space-between", gap: 10, color: C.muted, fontSize: 13 }}>
                  <span>{p.playing ? "Playing" : "Paused"} on {p.place}</span>
                  <span style={{ fontVariantNumeric: "tabular-nums" }}>{clock(p.seconds)}</span>
                </div>
                <div style={{ fontWeight: 600, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{p.series ? `${p.series}: ${p.title}` : p.title}</div>
              </div>
            ))}
          </Card>

          {isNew ? (
            <Card title="Nothing logged yet">
              <div style={{ display: "grid", gap: 14, justifyItems: "start" }}>
                <p>Connect Plex, Jellyfin, YouTube on your TV, or Anki, and Zuke fills in the rest while you watch.</p>
                <Link href="/sources" className="button primary">Connect a source</Link>
                <p style={{ color: C.muted }}>Or <Link href="/log">log something by hand</Link>, or <Link href="/import">import your YouTube or Netflix history</Link>.</p>
              </div>
            </Card>
          ) : (
            <Card style={{ containerType: "inline-size" }}>
              <div className="scroll-x chips" style={{ marginBottom: 14 }} role="group" aria-label="Time range">
                {RANGES.map((r) => <button type="button" key={r} className="chip" aria-pressed={range === r} onClick={() => go({ range: r })}>{RANGE_LABELS[r]}</button>)}
              </div>
              <dl className="figures" style={{ marginBottom: 16 }}>
                <Stat label={data.since ? together(`Since ${dayLabel(data.since)}`) : range === 365 ? "Past year" : `Past ${range} days`} value={duration(data.rangeSeconds)} href={historyHref(inRange)} note={change === null ? undefined : `${change >= 0 ? "Up" : "Down"} ${Math.abs(change)}% from before`} />
                <Stat label="Average per day" value={duration(data.rangeSeconds / counted)} />
                <Stat label="Streak" value={plural(data.streak, "day")} note={`Longest: ${plural(data.longestStreak, "day")}`} />
                <Stat label="All time" value={duration(data.allTimeSeconds)} href={historyHref(mine)} />
              </dl>
              <TimeChart title={range <= 30 ? "Time per day" : "Time per week"} days={data.days} goalSeconds={data.goalSeconds} hrefFor={days} />
            </Card>
          )}
          {!isNew && (
            <Card title="Subtitles while watching">
              {data.subtitles.length ? <ShareBar parts={data.subtitles.map((s) => ({ name: subtitleName(s.name), seconds: s.seconds, color: subtitleColor(s.name), href: historyHref({ ...inRange, subs: s.name }) }))} /> : <Empty>Nothing watched in this period.</Empty>}
            </Card>
          )}
        </div>

        {!isNew && (
          <>
            <div className="columns two">
              <Card title="Most time with">{data.titles.length ? <BarList items={data.titles.map((t) => ({ ...t, href: historyHref({ ...inRange, title: t.name }) }))} /> : <Empty>Nothing in this period.</Empty>}</Card>
              <Card title="Where it came from" aside={<Link href="/settings/counting" className="link" style={{ fontSize: 14 }}>What counts</Link>}>{data.places.length ? <PlaceList places={data.places} hrefFor={(place, way) => historyHref({ ...inRange, place, way })} /> : <Empty>Nothing in this period.</Empty>}</Card>
            </div>
            <Card title="Past year"><YearMap year={data.year} hrefFor={days} /></Card>
          </>
        )}
      </div>
    </div>
  );
}
