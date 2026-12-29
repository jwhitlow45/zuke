"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { CATEGORIES, CATEGORY_LABELS, RANGE_LABELS, RANGES, type Range } from "@/lib/categories";
import { clock, dayLabel, duration, minutesBetween, minutesText, plural, together } from "@/lib/format";
import { historyHref, type HistoryFilter } from "@/lib/historyFilter";
import { languageName } from "@/lib/languages";
import { milestoneName, type News } from "@/lib/milestones";
import { recapHref, shortName } from "@/lib/periods";
import type { Dashboard as Data, Slice } from "@/lib/stats";
import { C, R } from "@/lib/theme";
import { vesselInfo } from "@/lib/vessels";
import { Badge } from "../Badge";
import { BarList, PlaceList, ShareBar, TimeChart, YearMap, type PickedBar } from "../charts";
import { Segmented } from "../Choice";
import { ICON } from "../Icon";
import { KindIcon } from "../KindIcon";
import { Cheer, LivelyVessel, Tiny } from "../Lively";
import { isOutdated, isUp } from "../NewVersion";
import { Action } from "../Tools";
import { Card, Chevron, Empty, Stat } from "../ui";
import { Unfold } from "../Unfold";

const NOTHING: Slice = { places: [], titles: [], subtitles: [] };

/** The one line on Today about more than today: a number just reached, or the month that has just ended. It leads to the page of that month. */
function NewsLine({ news, today, language, plays }: { news: News | null; today: string; language: string | null; /** Whether a month that has ended is told rather than shown. */ plays: boolean }) {
  const reached = news && "milestone" in news ? milestoneName(news.milestone) : null;
  return (
    <div style={{ position: "relative", marginBottom: 12 }}>
      {/* It is there from the start, or slides open when it comes up while the page is being looked at. */}
      <Unfold open={news !== null}>
        {/* Drawn closer than the area to tap it is tall. */}
        <div style={{ marginBottom: -8 }}>
          {news && (
            <Action after={ICON.forward} href={"ended" in news ? recapHref(news.ended, language, plays) : recapHref(today.slice(0, 7), language)}>
              {"ended" in news ? <span style={{ display: "flex", alignItems: "center" }}>{plays && <Tiny />}{together(plays ? `${shortName(news.ended)} recap` : `${shortName(news.ended)} in review`)}</span> : <span style={{ display: "flex", alignItems: "center", gap: 6 }}><span className="hop" style={{ flex: "none" }}><Badge kind={news.milestone.kind} count={news.milestone.count} size={28} bare /></span>{reached}</span>}
            </Action>
          )}
        </div>
      </Unfold>
      {reached && <Cheer what={`${today} ${reached}`} />}
    </div>
  );
}

export function Dashboard({ data, languages, language, range, usual, isNew, vessel, recaps }: { data: Data; vessel: string; recaps: boolean; languages: string[]; language: string | null; range: Range; usual: Range; isNew: boolean }) {
  const router = useRouter();
  const [loading, startTransition] = useTransition();
  // Hovering a bar of the graph, or tapping one, narrows the cards under it to that bar's days.
  const [bar, setBar] = useState<PickedBar | null>(null);
  const live = data.nowPlaying.length > 0;

  // Keeps a dashboard left open on a tablet current, without polling a hidden tab. One that comes back is brought up to date at once.
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let gone = false;
    const wait = (ms: number) => { clearTimeout(timer); timer = setTimeout(look, ms); };
    async function look() {
      clearTimeout(timer);
      if (document.visibilityState !== "visible") return;
      // Next loads the whole page again when a refresh fails. While the server restarts, that would leave the browser's error page here for good.
      const up = await isUp();
      if (gone) return;
      if (up && !isOutdated()) router.refresh();
      wait(up ? (live ? 20_000 : 90_000) : 10_000);
    }
    wait(live ? 20_000 : 90_000);
    document.addEventListener("visibilitychange", look);
    return () => { gone = true; clearTimeout(timer); document.removeEventListener("visibilitychange", look); };
  }, [router, live]);

  // Ahead of what is shown while a choice loads, so a second one made meanwhile adds to the first.
  const asked = useRef({ language, range });
  useEffect(() => { if (!loading) asked.current = { language, range }; }, [loading, language, range]);
  const go = (next: { language?: string | null; range?: Range }) => {
    asked.current = { ...asked.current, ...next };
    const { language: l, range: r } = asked.current;
    const params = new URLSearchParams();
    if (l && languages.length > 1) params.set("language", l);
    // The range chosen in Settings needs no address of its own.
    if (r !== usual) params.set("range", String(r));
    startTransition(() => router.push(`/today?${params}`, { scroll: false }));
  };

  const total = CATEGORIES.reduce((s, c) => s + data.today[c], 0);
  const left = data.goalSeconds - total;
  const counted = data.since ? data.days.filter((d) => d.day >= data.since!).length : range;
  const change = data.previousSeconds ? Math.round(((data.rangeSeconds - data.previousSeconds) / data.previousSeconds) * 100) : null;
  const otherSubtitles = data.subtitles.map((s) => s.name).filter((n) => n !== "none" && n !== "unknown" && !languages.includes(n)).sort();
  const subtitleColor = (name: string) =>
    name === "none" ? "var(--stat-5)" : name === "unknown" ? C.lineStrong : languages.includes(name) ? "var(--stat-1)" : (["var(--stat-2)", "var(--stat-3)", "var(--stat-4)"][otherSubtitles.indexOf(name)] ?? C.muted);
  const subtitleName = (name: string) => (name === "none" ? "No subtitles" : name === "unknown" ? "Not known" : `${languageName(name)} subtitles`);
  // Everything here leads to the entries behind it, for the language picked above and the days the numbers cover.
  const today = data.days.at(-1)?.day ?? "";
  // Months opens on the last month with anything in it, which on the 1st is not this one yet.
  const newest = data.year.findLast((d) => d.seconds > 0);
  const mine: HistoryFilter = language ? { language } : {};
  const inRange: HistoryFilter = { ...mine, from: data.since ?? data.days[0]?.day, to: today };
  const days = (from: string, to = from) => historyHref({ ...mine, from, to });
  const slice = bar ? (data.slices[bar.key] ?? NOTHING) : data;
  const scope: HistoryFilter = bar ? { ...mine, from: bar.key, to: bar.last } : inRange;
  const nothing = bar && (bar.key === bar.last ? "Nothing on this day." : "Nothing this week.");
  const note = bar && <span className="pick-note">{bar.label}</span>;
  // Its 365 days stay the same while a finger moves along the graph above, which picks another bar many times a second.
  const pastYear = useMemo(() => <YearMap year={data.year} hrefFor={(day) => historyHref({ ...(language && { language }), from: day, to: day })} />, [data.year, language]);

  return (
    <div className="columns">
      <h1 className="sr-only">Today</h1>
      {data.reviewCount > 0 && (
        <Link href="/review" className="row-link" style={{ display: "flex", alignItems: "center", gap: 12, padding: "9px 14px 9px 16px", borderRadius: R.card, background: C.accentWash, fontWeight: 600 }}>
          <span style={{ flex: 1 }}>{plural(data.reviewCount, "item")} to review</span>
          <Chevron />
        </Link>
      )}

      {languages.length > 1 && (
        <Segmented fill label="Language" value={language} onChange={(l) => go({ language: l })} options={[{ value: null, label: "All languages" }, ...languages.map((l) => ({ value: l, label: languageName(l) }))]} />
      )}

      <div className="columns waits" data-waiting={loading || undefined}>
        <div className="columns lead beside">
          <Card>
            <div style={{ display: "grid", gridTemplateColumns: "minmax(104px, min(39%, 168px)) minmax(0, 1fr)", gap: 18, alignItems: "center" }}>
              <LivelyVessel id={vessel} today={data.today} goalSeconds={data.goalSeconds} day={data.days.at(-1)?.day ?? ""} />
              <div style={{ minWidth: 0 }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 8, fontSize: 14, color: C.muted }}>
                  <p>Today</p>
                  {/* Taller to tap than the line it is on. */}
                  {newest && <Action after={ICON.forward} href={recapHref(null, language)} style={{ margin: "-20px -4px -20px 0" }}>{shortName(newest.day.slice(0, 7))}</Action>}
                </div>
                <Link href={days(today)} className="row-link">
                  <p className="big-time">{duration(total).replace("\u00a0", " ")}</p>
                </Link>
                {data.goalSeconds > 0 && <p style={{ color: left > 0 ? C.muted : C.good, fontSize: 15, marginTop: 4 }}>{left > 0 ? `${minutesText(minutesBetween(total, left), true)} to ${vesselInfo(vessel).toward}` : vesselInfo(vessel).done}</p>}
                <ul style={{ marginTop: 8, display: "flex", flexWrap: "wrap", columnGap: 18, fontSize: 15 }}>
                  {CATEGORIES.filter((c) => data.today[c] > 0).map((c, i, kinds) => (
                    <li key={c}>
                      <Link href={historyHref({ ...mine, from: today, to: today, kind: c })} className="row-link tap-row" title={CATEGORY_LABELS[c]} style={{ display: "flex", alignItems: "center", gap: 7, padding: "6px 0" }}>
                        <KindIcon kind={c} />
                        <span className="sr-only">{CATEGORY_LABELS[c]}</span>
                        <span style={{ fontVariantNumeric: "tabular-nums" }}>{minutesText(minutesBetween(kinds.slice(0, i).reduce((s, k) => s + data.today[k], 0), data.today[c]), true)}</span>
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
                <p>Connect Plex, Jellyfin, YouTube, or Anki to log time{"\u00a0"}automatically.</p>
                <Link href="/sources" className="button primary">Connect a source</Link>
                <p style={{ color: C.muted }}>Or <Link href="/log">log something by hand</Link>, or <Link href="/import">import your YouTube, Netflix, or Spotify history</Link>.</p>
              </div>
            </Card>
          ) : (
            <Card style={{ containerType: "inline-size" }}>
              <Segmented fill label="Time range" value={range} onChange={(r) => go({ range: r })} options={RANGES.map((r) => ({ value: r, label: RANGE_LABELS[r] }))} style={{ marginBottom: 14 }} />
              <dl className="figures" style={{ marginBottom: 4 }}>
                <Stat label={data.since ? together(`Since ${dayLabel(data.since)}`) : range === 365 ? "Past year" : `Past ${range} days`} value={duration(data.rangeSeconds)} href={historyHref(inRange)} change={change} />
                <Stat label="Average per day" value={duration(data.rangeSeconds / counted)} />
                <Stat label="Streak" value={plural(data.streak, "day")} note={`Longest: ${plural(data.longestStreak, "day")}`} />
                <Stat label="All time" value={duration(data.allTimeSeconds)} href={historyHref(mine)} />
              </dl>
              <NewsLine news={data.news} today={today} language={language} plays={recaps} />
              <TimeChart title={range <= 30 ? "Time per day" : "Time per week"} days={data.days} goalSeconds={data.goalSeconds} hrefFor={days} onPick={setBar} />
            </Card>
          )}
          {!isNew && (
            <Card title="Subtitles while watching" aside={note}>
              {/* Every row of the whole range stays, at 0 when the picked bar has none, so nothing jumps. */}
              {data.subtitles.length ? <ShareBar parts={data.subtitles.map((s) => ({ name: subtitleName(s.name), seconds: slice.subtitles.find((p) => p.name === s.name)?.seconds ?? 0, color: subtitleColor(s.name), href: historyHref({ ...scope, subs: s.name }) }))} /> : <Empty>Nothing watched in this period.</Empty>}
            </Card>
          )}
        </div>

        {!isNew && (
          <>
            <div className="columns two">
              {/* A bar's days are some of the range's, so its rows are never more than the range's and fit in their room. */}
              <Card title="Most time with" aside={note}>{data.titles.length ? <BarList items={slice.titles.map((t) => ({ ...t, href: historyHref({ ...scope, title: t.name }) }))} keep={data.titles.length} empty={nothing ?? undefined} /> : <Empty>Nothing in this period.</Empty>}</Card>
              <Card title="Where it came from" aside={
                // The day takes the link's place without changing the size of the heading.
                <span className="aside-swap">
                  <Action after={ICON.forward} href="/settings/counting" inert={Boolean(bar)} style={bar ? { visibility: "hidden" } : undefined}>What counts</Action>
                  {note}
                </span>
              }>{data.places.length ? <PlaceList places={slice.places} hrefFor={(place, way) => historyHref({ ...scope, place, way })} keep={data.places.length} empty={nothing ?? undefined} /> : <Empty>Nothing in this period.</Empty>}</Card>
            </div>
            <Card title="Past year">{pastYear}</Card>
          </>
        )}
      </div>
    </div>
  );
}
