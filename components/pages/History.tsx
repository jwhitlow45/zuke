"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { CATEGORY_LABELS, type Category } from "@/lib/categories";
import { dayLabel, duration, plural } from "@/lib/format";
import { languageName } from "@/lib/languages";
import { NAMED_BY_LIBRARY, placeLabel, SPOTIFY_MUSIC } from "@/lib/places";
import { C, CATEGORY_COLOR, muted, R } from "@/lib/theme";
import { wallClock } from "@/lib/time";
import { api } from "../api";
import { EntryForm, type Draft } from "../EntryForm";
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
  seconds: number;
  estimated: boolean;
  subtitle_language: string | null;
  tagged_language: string | null;
  language_reason: string | null;
  units: number | null;
  unit_name: string | null;
  notes: string | null;
  video: string | null;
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
        <span style={{ fontVariantNumeric: "tabular-nums", ...(entry.counts ? { fontWeight: 600 } : { color: C.muted }) }}>{entry.estimated && <span style={{ color: C.muted, fontWeight: 400 }}>about </span>}{duration(entry.seconds)}</span>
      </button>
      {mode === "open" && (
        <div style={{ padding: "0 0 16px 20px", display: "grid", gap: 12, fontSize: 15 }}>
          {entry.language_reason && <p style={{ color: C.muted }}>Counted as {languageName(entry.language)}. {entry.language_reason}</p>}
          {entry.notes && <p style={{ whiteSpace: "pre-wrap" }}>{entry.notes}</p>}
          {error && <Notice tone="error">{error}</Notice>}
          <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
            {entry.video && <Link className="button small" href={`/watch?v=${entry.video}`}>Open in Watch</Link>}
            {entry.url && <a className="button small" href={entry.url} target="_blank" rel="noreferrer">Open link</a>}
            <button type="button" className="button small" onClick={() => go("edit")}>Edit</button>
            <button
              type="button" className="button small danger" disabled={busy}
              onClick={() => (confirming ? run(async () => { await api(`entries/${entry.id}`, { method: "DELETE" }); router.refresh(); }) : setConfirming(true))}
            >
              {confirming ? "Really?" : "Delete"}
            </button>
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
    { id: "review", href: "/review", label: reviewCount ? `To check (${reviewCount})` : "To check" },
    { id: "skipped", href: "/review?show=skipped", label: "Skipped" },
  ];
  return (
    <nav aria-label="Entries" className="scroll-x chips" style={{ marginBottom: 12 }}>
      {tabs.map((t) => <Link key={t.id} href={t.href} className="chip" aria-current={t.id === current ? "true" : undefined}>{t.label}</Link>)}
    </nav>
  );
}

export function History({ entries, languages, places, timezone, search, page, hasMore }: { entries: HistoryEntry[]; languages: string[]; places: string[]; timezone: string; search: string; page: number; hasMore: boolean }) {
  const days = Map.groupBy(entries, (e) => e.day);
  const link = (p: number) => `/history?${new URLSearchParams({ ...(search && { q: search }), ...(p > 1 && { page: String(p) }) })}`;
  return (
    <>
      <form action="/history" style={{ display: "flex", gap: 8, marginBottom: 12 }}>
        <input className="field" type="search" name="q" defaultValue={search} placeholder="Search titles and series" aria-label="Search titles and series" />
        <button className="button">Search</button>
      </form>
      {entries.length === 0 && <Card><Quiet>{search ? `Nothing matches "${search}".` : "Nothing logged yet."}</Quiet></Card>}
      <div className="columns">
        {[...days].map(([day, list]) => (
          <Card key={day} title={dayLabel(day, { weekday: "short", month: "short", day: "numeric", year: "numeric" })} aside={<span style={{ color: C.muted, fontVariantNumeric: "tabular-nums" }}>{duration(list[0]!.day_seconds)}</span>} style={{ paddingBottom: 8 }}>
            <ul>{list.map((e) => <Row key={e.id} entry={e} languages={languages} places={places} timezone={timezone} />)}</ul>
          </Card>
        ))}
      </div>
      {(page > 1 || hasMore) && (
        <div style={{ display: "flex", justifyContent: "space-between", marginTop: 18 }}>
          {page > 1 ? <Link className="button" href={link(page - 1)}>Newer</Link> : <span />}
          {hasMore && <Link className="button" href={link(page + 1)}>Older</Link>}
        </div>
      )}
    </>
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
      <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginTop: 10 }}>
        {ordered.map((l, i) => <button type="button" key={l} className={i === 0 ? "button primary" : "button"} disabled={busy} onClick={() => answer("count", l)}>Count as {languageName(l)}</button>)}
        {!skipped && <button type="button" className="button" disabled={busy} onClick={() => answer("skip")}>Skip</button>}
      </div>
      <label style={{ display: "grid", gridTemplateColumns: "auto minmax(0, 1fr)", alignItems: "center", gap: 10, marginTop: 10, fontSize: 14 }}>
        <span>Next time</span>
        <select className="field" style={{ minHeight: 40, padding: "6px 36px 6px 12px", borderRadius: R.control }} value={remember} onChange={(e) => setRemember(e.target.value as typeof remember)}>
          <option value="series">do the same for {g.name.length > 40 ? `${g.name.slice(0, 40)}…` : g.name}</option>
          {/* One answer for all songs would count every later song as this language, even one titled in another script. */}
          {g.library && g.library !== SPOTIFY_MUSIC && <option value="library">do the same for everything {g.source === "browser" ? "on" : "in"} {g.library}</option>}
          <option value="none">ask again</option>
        </select>
      </label>
      {error && <div style={{ marginTop: 12 }}><Notice tone="error">{error}</Notice></div>}
    </Card>
  );
}
