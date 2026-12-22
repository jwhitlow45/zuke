"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState, useTransition, type ReactNode } from "react";
import { CATEGORIES, CATEGORY_LABELS, type Category } from "@/lib/categories";
import { dayLabel, duration, minutesText, plural } from "@/lib/format";
import { languageName } from "@/lib/languages";
import type { HistoryOptions, HistoryTotals } from "@/lib/history";
import { filterParts, historyHref, searchOnly, subtitleOrder, wayName, without, type HistoryFilter } from "@/lib/historyFilter";
import { NAMED_BY_LIBRARY, placeLabel, SPOTIFY_MUSIC, type Way } from "@/lib/places";
import type { Opening } from "@/lib/opening";
import { C, CATEGORY_COLOR, muted } from "@/lib/theme";
import { wallClock } from "@/lib/time";
import { api } from "../api";
import { BottomSheet } from "../BottomSheet";
import { TabStrip } from "../Choice";
import { EntryForm, type Draft } from "../EntryForm";
import { Icon, ICON } from "../Icon";
import { Quiet } from "../Lively";
import { Card, Notice } from "../ui";
import { useAction } from "../useAction";

export type HistoryEntry = {
  id: string;
  day: string;
  /** What counts of the whole day, of which this page may show only a part. */
  day_seconds: number;
  /** False for what somebody leaves out of their time. */
  counts: boolean;
  language: string | null;
  category: Category;
  title: string;
  series: string | null;
  /** The place somebody chose, the one shown, and that one with how it got here, such as "YouTube (TV)". */
  site: string | null;
  place: string | null;
  from: string;
  url: string | null;
  occurred_at: string;
  /** The time of day it started, such as "7:30 PM". */
  at: string;
  seconds: number;
  estimated: boolean;
  subtitle_language: string | null;
  tagged_language: string | null;
  language_reason: string | null;
  units: number | null;
  unit_name: string | null;
  notes: string | null;
  minutes: number;
  day_minutes: number;
  open: Opening;
};

const subtitles = (e: HistoryEntry) => (e.subtitle_language === "none" ? "no subs" : e.subtitle_language ? `${languageName(e.subtitle_language)} subs` : null);

function Row({ entry, languages, places, timezone }: { entry: HistoryEntry; languages: string[]; places: string[]; timezone: string }) {
  const router = useRouter();
  const [mode, setMode] = useState<"closed" | "open" | "edit">("closed");
  const [confirming, setConfirming] = useState(false);
  const { busy, error, run } = useAction();
  const go = (next: typeof mode) => { setMode(next); setConfirming(false); };
  const draft: Draft = {
    title: entry.title, series: entry.series ?? "", category: entry.category, site: entry.place ?? "", language: entry.language ?? languages[0] ?? "ja", minutes: String(Math.round((entry.seconds / 60) * 10) / 10),
    when: wallClock(new Date(entry.occurred_at), timezone), subtitle_language: entry.subtitle_language ?? "", url: entry.url ?? "", notes: entry.notes ?? "",
  };
  const named = entry.series && entry.series !== entry.title;
  const detail = [
    entry.counts ? null : "Not counted",
    entry.from,
    languages.length > 1 || (entry.language && !languages.includes(entry.language)) ? languageName(entry.language) : null,
    entry.category === "watching" ? subtitles(entry) : null,
    entry.units ? `${entry.units.toLocaleString("en")} ${entry.unit_name}` : null,
  ].filter(Boolean);

  return (
    <li style={{ borderTop: `1px solid ${C.line}` }}>
      <button
        type="button" className="tap-row" aria-expanded={mode !== "closed"} onClick={() => go(mode === "closed" ? "open" : "closed")}
        style={{ width: "100%", border: 0, background: "none", textAlign: "left", padding: "7px 0", display: "grid", gridTemplateColumns: "10px minmax(0,1fr) auto", gap: 10, lineHeight: 1.4, alignItems: "start" }}
      >
        <span aria-hidden style={{ width: 10, height: 10, borderRadius: 3, marginTop: 7, background: entry.counts ? CATEGORY_COLOR[entry.category] : muted(CATEGORY_COLOR[entry.category]) }} />
        <span style={{ minWidth: 0 }}>
          <span className="sr-only">{CATEGORY_LABELS[entry.category]}: </span>
          <span className={mode === "closed" ? "one-line" : undefined} style={{ display: "block", overflowWrap: "anywhere" }}><strong style={{ fontWeight: 600 }}>{named ? entry.series : entry.title}</strong>{named && ` ${entry.title}`}</span>
          <span className={mode === "closed" ? "one-line" : undefined} style={{ display: "block", color: C.muted, fontSize: 13, overflowWrap: "anywhere" }}>{detail.join(" · ")}</span>
        </span>
        {/* Two lines, level with the title and the details beside them. */}
        <span style={{ display: "grid", justifyItems: "end", fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap" }}>
          <span style={entry.counts ? { fontWeight: 600 } : { color: C.muted }}>{minutesText(entry.minutes, entry.seconds > 0)}</span>
          <span style={{ color: C.muted, fontSize: 13 }}>{entry.at}</span>
        </span>
      </button>
      {/* The top padding clears the row's hover highlight, which reaches the row's edge. */}
      {mode === "open" && (
        <div style={{ padding: "10px 0 16px 20px", display: "grid", gap: 12, fontSize: 15 }}>
          {entry.language_reason && <p style={{ color: C.muted }}>Counted as {languageName(entry.language)}. {entry.language_reason}</p>}
          {entry.notes && <p style={{ whiteSpace: "pre-wrap" }}>{entry.notes}</p>}
          {error && <Notice tone="error">{error}</Notice>}
          <div className="entry-actions">
            {entry.open.zuke && <Link className="button small" href={entry.open.zuke}><Icon d={ICON.play} size={15} /><span><span className="wide-text">Open in </span>Zuke</span></Link>}
            {entry.open.site && <a className="button small" href={entry.open.site.url} target="_blank" rel="noreferrer"><span><span className="wide-text">Open in </span>{entry.open.site.name}</span><Icon d={ICON.away} size={15} /></a>}
            {/* Changing the entry sits apart from going to what it was, at the end of the row. */}
            <span style={{ display: "flex", gap: "inherit", marginLeft: "auto" }}>
              <button type="button" className="button small bare" aria-label="Edit" title="Edit" onClick={() => go("edit")}><Icon d={ICON.edit} /></button>
              <button
                // The check takes the trash can's place at the same width, so the second tap lands where the first did.
                type="button" className={confirming ? "button small danger bare armed" : "button small danger bare"} disabled={busy}
                aria-label={confirming ? "Confirm delete" : "Delete"} title={confirming ? "Confirm delete" : "Delete"}
                onClick={() => (confirming ? run(async () => { await api(`entries/${entry.id}`, { method: "DELETE" }); router.refresh(); }) : setConfirming(true))}
              >
                <Icon d={confirming ? ICON.check : ICON.trash} weight={confirming ? 2.6 : 2.2} />
              </button>
            </span>
          </div>
        </div>
      )}
      {mode === "edit" && (
        <div style={{ padding: "4px 0 20px" }}>
          <EntryForm
            languages={languages} places={places} timezone={timezone} submitLabel="Save changes" draft={draft} onCancel={() => go("open")}
            onSubmit={async (body, typed) => {
              // The boxes show less than is stored, so what was not touched goes back exactly as it came.
              const kept = { ...(typed.minutes === draft.minutes && { seconds: entry.seconds }), ...(typed.when === draft.when && { occurred_at: entry.occurred_at }), ...(typed.site === draft.site && { site: entry.site }), units: entry.units, unit_name: entry.unit_name };
              await api(`entries/${entry.id}`, { method: "PATCH", body: { ...body, ...kept } });
              go("closed");
              router.refresh();
            }}
          />
        </div>
      )}
    </li>
  );
}

export function Tabs({ current, reviewCount }: { current: "history" | "review" | "skipped"; reviewCount: number }) {
  const tabs = [
    { id: "history", href: "/history", label: "Logged" },
    { id: "review", href: "/review", label: "To check", badge: reviewCount > 0 && <span className="count">{reviewCount > 99 ? "99+" : reviewCount}</span> },
    { id: "skipped", href: "/review?show=skipped", label: "Skipped" },
  ];
  return <TabStrip label="Entries" tabs={tabs} current={current} style={{ marginBottom: 12 }} />;
}

const FILTER = "M4 6h16M7 12h10M10 18h4";
const MAGNIFIER = "M10.5 17a6.5 6.5 0 1 0 0-13 6.5 6.5 0 0 0 0 13zM15.5 15.5L20 20";

export function History({ entries, languages, places, timezone, filter, totals, options, page, hasMore }: {
  entries: HistoryEntry[]; languages: string[]; places: string[]; timezone: string;
  filter: HistoryFilter; totals: HistoryTotals; options: HistoryOptions; page: number; hasMore: boolean;
}) {
  const [choosing, setChoosing] = useState(false);
  const opener = useRef<HTMLButtonElement>(null);
  const days = Map.groupBy(entries, (e) => e.day);
  const parts = filterParts(filter);
  // A search keeps the filter, so it goes along with the words.
  const kept = [...new URLSearchParams(historyHref({ ...filter, q: undefined }).split("?")[1])];
  return (
    <>
      <form action="/history" style={{ display: "flex", gap: 8, marginBottom: parts.length ? 8 : 12 }}>
        {/* The button sits inside the field, so the filters fit beside it on a narrow phone without cutting off the hint. */}
        <div className="search-field">
          <input className="field" type="search" name="q" defaultValue={filter.q} placeholder="Search titles and series" aria-label="Search titles and series" />
          <button className="round" aria-label="Search">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden><path d={MAGNIFIER} /></svg>
          </button>
        </div>
        {kept.map(([name, value]) => <input key={name} type="hidden" name={name} value={value} />)}
        <button ref={opener} type="button" className="button icon-button" data-on={parts.length > 0 || undefined} aria-haspopup="dialog" aria-label={parts.length ? `Filters, ${parts.length} on` : "Filters"} onClick={() => setChoosing(true)}>
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden><path d={FILTER} /></svg>
          {parts.length > 0 && <span key={parts.length} className="pop-in" aria-hidden>{parts.length}</span>}
        </button>
      </form>
      {parts.length > 0 && (
        <div className="scroll-x chips" style={{ gap: 6, marginBottom: 6 }} aria-label="Filters on">
          {parts.map((p) => (
            <Link key={p.part} href={historyHref(without(filter, p.part))} scroll={false} className="token pop-in" aria-label={`Remove filter: ${p.label}`}>
              {p.label}
              <span className="token-x"><Icon d={ICON.cross} size={12} weight={2.8} /></span>
            </Link>
          ))}
        </div>
      )}
      {(parts.length > 0 || filter.q) && totals.count > 0 && (
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, minHeight: 32, marginBottom: 8 }}>
          <p role="status" style={{ color: C.muted, fontSize: 14 }}>
            {[plural(totals.count, "entry", "entries"), totals.seconds || !totals.uncounted ? duration(totals.seconds) : null, totals.uncounted ? `${duration(totals.uncounted)}${"\u00a0"}not${"\u00a0"}counted` : null].filter(Boolean).join(" · ")}
          </p>
          {parts.length > 1 && <Link href={historyHref(searchOnly(filter))} scroll={false} style={{ fontSize: 14, fontWeight: 600, textDecoration: "none" }}>Clear filters</Link>}
        </div>
      )}
      {entries.length === 0 && (
        <Card>
          <Quiet>
            {parts.length ? <>Nothing matches these filters. <Link href={historyHref(searchOnly(filter))} scroll={false}>Clear{"\u00a0"}filters</Link></> : filter.q ? `Nothing matches "${filter.q}".` : "Nothing logged yet."}
          </Quiet>
        </Card>
      )}
      <div className="columns">
        {[...days].map(([day, list]) => (
          <Card key={day} title={dayLabel(day, { weekday: "short", month: "short", day: "numeric", year: "numeric" })} aside={<span style={{ color: C.muted, fontVariantNumeric: "tabular-nums" }}>{minutesText(list[0]!.day_minutes, list[0]!.day_seconds > 0)}</span>} style={{ paddingBottom: 8 }}>
            <ul>{list.map((e) => <Row key={e.id} entry={e} languages={languages} places={places} timezone={timezone} />)}</ul>
          </Card>
        ))}
      </div>
      {(page > 1 || hasMore) && (
        <div style={{ display: "flex", justifyContent: "space-between", marginTop: 18 }}>
          {page > 1 ? <Link className="button" href={historyHref(filter, page - 1)}><Icon d={ICON.back} />Newer</Link> : <span />}
          {hasMore && <Link className="button" href={historyHref(filter, page + 1)}>Older<Icon d={ICON.forward} /></Link>}
        </div>
      )}
      {choosing && <FilterSheet filter={filter} totals={totals} options={options} languages={languages} onClose={() => { setChoosing(false); opener.current?.focus(); }} />}
    </>
  );
}

/** A chip with a mark of its own, such as a kind's color, keeps it when chosen instead of showing a check. */
const FilterChip = ({ on, onClick, mark, children }: { on: boolean; onClick: () => void; mark?: ReactNode; children: ReactNode }) => (
  <button type="button" className={mark ? "filter-chip marked" : "filter-chip"} aria-pressed={on} onClick={onClick}>{mark ?? (on && <Icon d={ICON.check} size={16} weight={2.6} />)}{children}</button>
);

/**
 * Every change shows at once, so the count on the button below is always what
 * closing the sheet will show. One visit to the sheet is one step back.
 */
function FilterSheet({ filter, totals, options, languages, onClose }: { filter: HistoryFilter; totals: HistoryTotals; options: HistoryOptions; languages: string[]; onClose: () => void }) {
  const router = useRouter();
  const [loading, startTransition] = useTransition();
  const [draft, setDraft] = useState(filter);
  const moved = useRef(false);
  const change = (next: HistoryFilter) => {
    setDraft(next);
    const href = historyHref(next);
    const first = !moved.current;
    moved.current = true;
    startTransition(() => (first ? router.push(href, { scroll: false }) : router.replace(href, { scroll: false })));
  };
  const pick = <K extends keyof HistoryFilter>(key: K, value: HistoryFilter[K]) => change({ ...draft, [key]: draft[key] === value ? undefined : value });
  const subtitles = subtitleOrder(options.subtitles, languages);
  const watching = !draft.kind || draft.kind === "watching";
  const placeValue = (place: string, way?: Way) => JSON.stringify([place, way ?? ""]);
  const on = filterParts(draft).length > 0;
  return (
    <BottomSheet modal label="Filters" onClose={onClose}>
      {(leave) => (
        <div className="filters">
          <div className="filters-head" style={{ display: "flex", justifyContent: "space-between", alignItems: "center", minHeight: 36 }}>
            {/* The sheet opens with this in focus. The first field would be the date, and a phone would open its picker. */}
            <h2 tabIndex={-1} ref={(el) => el?.setAttribute("autofocus", "")} style={{ fontSize: 19, outline: "none" }}>Filters</h2>
            {on && <button type="button" className="button quiet small" style={{ marginRight: -14 }} onClick={() => change(searchOnly(draft))}>Clear</button>}
          </div>
          <fieldset>
            <legend>Days</legend>
            <div className="pair">
              <label><span className="hint">From</span><input className="field" type="date" value={draft.from ?? ""} max={draft.to} onChange={(e) => change({ ...draft, from: e.target.value || undefined })} /></label>
              <label><span className="hint">To</span><input className="field" type="date" value={draft.to ?? ""} min={draft.from} onChange={(e) => change({ ...draft, to: e.target.value || undefined })} /></label>
            </div>
          </fieldset>
          <fieldset>
            <legend>Kind</legend>
            {/* Any is a choice of its own, so the group always shows what it lets through. */}
            <div className="chip-wrap">
              <FilterChip on={!draft.kind} onClick={() => change({ ...draft, kind: undefined })} mark={<span aria-hidden className="kind-mark" style={{ boxShadow: `inset 0 0 0 1.5px ${C.muted}` }} />}>Any</FilterChip>
              {CATEGORIES.map((c) => (
                <FilterChip key={c} on={draft.kind === c} onClick={() => change({ ...draft, kind: draft.kind === c ? undefined : c, ...(c !== "watching" && draft.kind !== c && { subs: undefined }) })} mark={<span aria-hidden className="kind-mark" style={{ background: CATEGORY_COLOR[c] }} />}>
                  {CATEGORY_LABELS[c]}
                </FilterChip>
              ))}
            </div>
          </fieldset>
          {options.places.length > 0 && (
            <label style={{ display: "grid", gap: 6 }}>
              <span className="legend">Where</span>
              <select className="field" value={draft.place ? placeValue(draft.place, draft.way) : ""} onChange={(e) => { const [place, way] = e.target.value ? (JSON.parse(e.target.value) as [string, Way | ""]) : []; change({ ...draft, place: place || undefined, way: way || undefined }); }}>
                <option value="">Anywhere</option>
                {/* A place that was off the list, from an old link, stays chosen rather than silently switching to anywhere. */}
                {draft.place && !options.places.some((p) => p.name === draft.place) && <option value={placeValue(draft.place, draft.way)}>{filterParts({ place: draft.place, way: draft.way })[0]!.label}</option>}
                {options.places.map((p) => [
                  <option key={p.name} value={placeValue(p.name)}>{p.name}</option>,
                  ...(p.ways.length > 1 ? p.ways.map((w) => <option key={`${p.name} ${w}`} value={placeValue(p.name, w)}>{"\u2003"}{wayName(p.name, w)}</option>) : []),
                ])}
              </select>
            </label>
          )}
          {watching && subtitles.length > 0 && (
            <fieldset>
              <legend>Subtitles</legend>
              <div className="chip-wrap">
                {subtitles.map((s) => <FilterChip key={s} on={draft.subs === s} onClick={() => pick("subs", s)}>{s === "none" ? "None" : s === "unknown" ? "Not known" : languageName(s)}</FilterChip>)}
              </div>
            </fieldset>
          )}
          {options.languages.length > 1 && (
            <fieldset>
              <legend>Language</legend>
              <div className="chip-wrap">
                {options.languages.map((l) => <FilterChip key={l} on={draft.language === l} onClick={() => pick("language", l)}>{languageName(l)}</FilterChip>)}
              </div>
            </fieldset>
          )}
          {options.leavesOut && (
            <fieldset>
              <legend>Time</legend>
              <div className="chip-wrap">
                <FilterChip on={draft.counted === "yes"} onClick={() => pick("counted", "yes")}>Counted</FilterChip>
                <FilterChip on={draft.counted === "no"} onClick={() => pick("counted", "no")}>Not counted</FilterChip>
              </div>
            </fieldset>
          )}
          <div className="filters-done">
            {/* While the count catches up it fades rather than changing its words twice. */}
            <button type="button" className="button primary" aria-busy={loading} style={{ width: "100%", opacity: loading ? 0.6 : 1, transition: "opacity .15s" }} onClick={leave}>
              {totals.count ? `Show ${plural(totals.count, "entry", "entries")}` : "Nothing matches"}
            </button>
          </div>
        </div>
      )}
    </BottomSheet>
  );
}

export type Group = {
  status: string; source: string; name: string; library: string | null; connection_id: string | null; language: string | null;
  tagged_language: string | null; reason: string | null; count: number; seconds: number;
};

export function Review({ groups, languages, skipped }: { groups: Group[]; languages: string[]; skipped: boolean }) {
  return groups.length === 0 ? (
    <Card><Quiet full={!skipped}>{skipped ? "Nothing has been skipped in the past two weeks." : "All checked."}</Quiet></Card>
  ) : (
    <div className="columns">
      {groups.map((g) => <ReviewCard key={[g.source, g.name, g.library, g.language, g.tagged_language, g.connection_id].join("|")} group={g} languages={languages} skipped={skipped} />)}
    </div>
  );
}

function ReviewCard({ group: g, languages, skipped }: { group: Group; languages: string[]; skipped: boolean }) {
  const router = useRouter();
  const guess = g.language && languages.includes(g.language) ? g.language : languages[0]!;
  const [remember, setRemember] = useState<"none" | "series" | "library">("series");
  const { busy, error, run } = useAction();
  const answer = (action: "count" | "skip", language?: string) =>
    run(async () => {
      await api("review", { body: { status: g.status, source: g.source, name: g.name, library: g.library, connection_id: g.connection_id, action, language, remember: remember === "none" ? null : remember } });
      router.refresh();
    });
  // The best guess comes first and stands out. The rest are there for when it is wrong.
  const ordered = [guess, ...languages.filter((l) => l !== guess)];
  return (
    <Card>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 12 }}>
        <h2 style={{ fontSize: 17, overflowWrap: "anywhere" }}>{g.name}</h2>
        <strong style={{ fontVariantNumeric: "tabular-nums" }}>{duration(g.seconds)}</strong>
      </div>
      <p style={{ color: C.muted, fontSize: 14 }}>{[placeLabel(g), !NAMED_BY_LIBRARY.includes(g.source) && g.library, plural(g.count, "session")].filter(Boolean).join(" · ")}</p>
      {g.reason && <p style={{ marginTop: 6, fontSize: 15 }}>{g.reason}</p>}
      {/* One row of answers. Skip is quiet and sits at the end, level with the time above it. */}
      <div role="group" aria-label="Count as" style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 8, marginTop: 12 }}>
        <span aria-hidden style={{ color: C.muted, fontSize: 14, marginRight: 2, whiteSpace: "nowrap" }}>Count as</span>
        {ordered.map((l, i) => <button type="button" key={l} className={i === 0 ? "button small primary" : "button small"} disabled={busy} aria-label={`Count as ${languageName(l)}`} onClick={() => answer("count", l)}>{languageName(l)}</button>)}
        {!skipped && <button type="button" className="button small quiet" disabled={busy} style={{ marginLeft: "auto", marginRight: -10, paddingInline: 10 }} onClick={() => answer("skip")}>Skip</button>}
      </div>
      <label style={{ display: "flex", alignItems: "center", gap: 6, marginTop: 8, fontSize: 14, color: C.muted, minWidth: 0 }}>
        <span style={{ flex: "none" }}>Next time</span>
        <span className="plain-select" style={{ fontSize: 14 }}>
          <select value={remember} onChange={(e) => setRemember(e.target.value as typeof remember)}>
            <option value="series">do the same for {g.name.length > 40 ? `${g.name.slice(0, 40)}…` : g.name}</option>
            {/* One answer for all songs would count every later song as this language, even one titled in another script. */}
            {g.library && g.library !== SPOTIFY_MUSIC && <option value="library">do the same for everything {g.source === "browser" ? "on" : "in"} {g.library}</option>}
            <option value="none">ask again</option>
          </select>
        </span>
      </label>
      {error && <div style={{ marginTop: 12 }}><Notice tone="error">{error}</Notice></div>}
    </Card>
  );
}
