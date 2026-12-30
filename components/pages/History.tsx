"use client";

import Form from "next/form";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { memo, useEffect, useRef, useState, useTransition } from "react";
import { CATEGORY_LABELS, type Category } from "@/lib/categories";
import { dayLabel, duration, minutesText, plural } from "@/lib/format";
import type { DeckQuestion } from "@/lib/deckQuestions";
import { deckLabel } from "@/lib/deckTree";
import { languageName } from "@/lib/languages";
import type { HistoryOptions, HistoryTotals } from "@/lib/history";
import { filterParts, historyHref, searchOnly, subtitleOrder, wayName, without, type HistoryFilter } from "@/lib/historyFilter";
import { NAMED_BY_LIBRARY, placeLabel, SPOTIFY_MUSIC, type Way } from "@/lib/places";
import type { Opening } from "@/lib/opening";
import { C } from "@/lib/theme";
import { wallClock } from "@/lib/time";
import { Aloud } from "../Aloud";
import { api } from "../api";
import { BottomSheet } from "../BottomSheet";
import { TabStrip } from "../Choice";
import { EntryForm, type Draft } from "../EntryForm";
import { Icon, ICON } from "../Icon";
import { KindIcon, KindTiles } from "../KindIcon";
import { Quiet } from "../Lively";
import { say } from "../say";
import { Action, Actions, OpenRow, Pick, RemoveTool, Tool } from "../Tools";
import { Card, Notice } from "../ui";
import { Unfold } from "../Unfold";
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
  const { busy, error, run } = useAction();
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

  const opens = entry.open.zuke || entry.open.site;
  const reason = entry.language_reason && <p style={{ color: C.muted }}>Counted as {languageName(entry.language)}. {entry.language_reason}</p>;
  return (
    <OpenRow
      open={mode !== "closed"} onToggle={() => setMode(mode === "closed" ? "open" : "closed")} columns="22px minmax(0,1fr) auto"
      head={<>
        <KindIcon kind={entry.category} faint={!entry.counts} />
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
      </>}
    >
      {mode === "edit" ? (
        <div style={{ paddingBottom: 10 }}>
          <EntryForm
            languages={languages} places={places} timezone={timezone} submitLabel="Save changes" draft={draft} onCancel={() => setMode("open")}
            onSubmit={async (body, typed) => {
              // The boxes show less than is stored, so what was not touched goes back exactly as it came.
              const kept = { ...(typed.minutes === draft.minutes && { seconds: entry.seconds, keep_seconds: true }), ...(typed.when === draft.when && { occurred_at: entry.occurred_at }), ...(typed.site === draft.site && { site: entry.site }), units: entry.units, unit_name: entry.unit_name };
              await api(`entries/${entry.id}`, { method: "PATCH", body: { ...body, ...kept } });
              say("Saved");
              setMode("closed");
              router.refresh();
            }}
          />
        </div>
      ) : (
        <div style={{ paddingLeft: 32, display: "grid", gap: 8, fontSize: 15 }}>
          {opens && reason}
          {entry.notes && <p style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{entry.notes}</p>}
          {error && <Notice tone="error">{error}</Notice>}
          <Actions
            tools={<>
              {/* Reviews of cards happen once. */}
              {!(entry.category === "study" && entry.units) && <Tool name="Log again" icon={ICON.again} disabled={busy} onClick={() => void run(async () => { await api(`entries/${entry.id}/again`, { body: {} }); say("Logged again"); router.refresh(); })} />}
              <Tool name="Edit" icon={ICON.edit} onClick={() => setMode("edit")} />
              <RemoveTool verb="Delete" disabled={busy} onRemove={() => void run(async () => { await api(`entries/${entry.id}`, { method: "DELETE" }); say("Deleted"); router.refresh(); })} />
            </>}
          >
            {entry.open.zuke && <Action icon={ICON.play} href={entry.open.zuke}><span className="wide-text">Open in </span>Zuke</Action>}
            {entry.open.site && <Action after={ICON.away} href={entry.open.site.url} target="_blank" rel="noreferrer"><span className="wide-text">Open in </span>{entry.open.site.name}</Action>}
            {/* With nowhere to go, the reason shares the line rather than leaving it empty. */}
            {!opens && reason}
          </Actions>
        </div>
      )}
    </OpenRow>
  );
}

export function Tabs({ current, reviewCount }: { current: "history" | "review" | "skipped"; reviewCount: number }) {
  const tabs = [
    { id: "history", href: "/history", label: "Logged" },
    { id: "review", href: "/review", label: "Review", badge: reviewCount > 0 && <span className="count">{reviewCount > 99 ? "99+" : reviewCount}</span> },
    { id: "skipped", href: "/review?show=skipped", label: "Skipped" },
  ];
  return <TabStrip label="Entries" tabs={tabs} current={current} style={{ marginBottom: 12, paddingLeft: "calc(var(--title-edge) - 2px)" }} />;
}

/** Sixty entries, which the filters opening over them do not change. */
const Days = memo(function Days({ entries, ...same }: { entries: HistoryEntry[]; languages: string[]; places: string[]; timezone: string }) {
  return [...Map.groupBy(entries, (e) => e.day)].map(([day, list]) => (
    <Card key={day} title={dayLabel(day, { weekday: "short", month: "short", day: "numeric", year: "numeric" })} aside={<span style={{ color: C.muted, fontVariantNumeric: "tabular-nums" }}>{minutesText(list[0]!.day_minutes, list[0]!.day_seconds > 0)}</span>} style={{ paddingBottom: 8 }}>
      <ul className="rows">{list.map((e) => <Row key={e.id} entry={e} {...same} />)}</ul>
    </Card>
  ));
});

export function History({ entries, languages, places, timezone, filter, totals, options, page, hasMore }: {
  entries: HistoryEntry[]; languages: string[]; places: string[]; timezone: string;
  filter: HistoryFilter; totals: HistoryTotals; options: HistoryOptions; page: number; hasMore: boolean;
}) {
  const [choosing, setChoosing] = useState(false);
  const parts = filterParts(filter);
  const asked = historyHref(filter), nothing = entries.length === 0 && Boolean(parts.length || filter.q);
  useEffect(() => { if (nothing) say("Nothing matches"); }, [nothing, asked]);
  // A search keeps the filter, so it goes along with the words.
  const kept = [...new URLSearchParams(historyHref({ ...filter, q: undefined }).split("?")[1])];
  return (
    <>
      {/* Without loading the site again, which would stop a video playing in the corner. */}
      <Form action="/history" onSubmit={() => { if (matchMedia("(pointer: coarse)").matches) (document.activeElement as HTMLElement | null)?.blur(); }} style={{ display: "flex", gap: 8, marginBottom: parts.length ? 8 : 12 }}>
        {/* The button sits inside the field, so the filters fit beside it on a narrow phone without cutting off the hint. */}
        <div className="search-field">
          <input key={filter.q ?? ""} className="field" type="search" name="q" defaultValue={filter.q} placeholder="Search titles and series" aria-label="Search titles and series" />
          <button className="round" aria-label="Search">
            <Icon d={ICON.search} size={20} />
          </button>
        </div>
        {kept.map(([name, value]) => <input key={name} type="hidden" name={name} value={value} />)}
        <button type="button" className="button icon-button" data-on={parts.length > 0 || undefined} aria-haspopup="dialog" aria-label={parts.length ? `Filters, ${parts.length} on` : "Filters"} onClick={() => setChoosing(true)}>
          <Icon d={ICON.filter} size={20} />
          {parts.length > 0 && <span key={parts.length} className="pop-in" aria-hidden>{parts.length}</span>}
        </button>
      </Form>
      {parts.length > 0 && (
        <div className="scroll-x chips" role="group" style={{ gap: 6, marginBottom: 3 }} aria-label="Filters on">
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
          <Aloud style={{ color: C.muted, fontSize: 14 }}>
            {[plural(totals.count, "entry", "entries"), totals.seconds || !totals.uncounted ? duration(totals.seconds) : null, totals.uncounted ? `${duration(totals.uncounted)}${"\u00a0"}not${"\u00a0"}counted` : null].filter(Boolean).join(" · ")}
          </Aloud>
          {parts.length > 1 && <Action href={historyHref(searchOnly(filter))} scroll={false}>Clear filters</Action>}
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
        <Days entries={entries} languages={languages} places={places} timezone={timezone} />
      </div>
      {(page > 1 || hasMore) && (
        <div style={{ display: "flex", justifyContent: "space-between", marginTop: 18 }}>
          {page > 1 ? <Action icon={ICON.back} href={historyHref(filter, page - 1)}>Newer</Action> : <span />}
          {hasMore && <Action after={ICON.forward} href={historyHref(filter, page + 1)}>Older</Action>}
        </div>
      )}
      {choosing && <FilterSheet filter={filter} totals={totals} options={options} languages={languages} onClose={() => setChoosing(false)} />}
    </>
  );
}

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
  const subtitles = subtitleOrder(options.subtitles, languages);
  const watching = !draft.kind || draft.kind === "watching";
  // Only what tells entries apart is worth asking about.
  const lines = ([
    { key: "subs", name: "Subtitles", options: watching ? subtitles.map((v) => ({ value: v, label: v === "none" ? "None" : v === "unknown" ? "Not known" : languageName(v) })) : [] },
    { key: "language", name: "Language", options: options.languages.length > 1 ? options.languages.map((v) => ({ value: v, label: languageName(v) })) : [] },
    { key: "counted", name: "Time", options: options.leavesOut ? [{ value: "yes", label: "Counted" }, { value: "no", label: "Not counted" }] : [] },
  ] as const).filter((l) => l.options.length > 0);
  const placeValue = (place: string, way?: Way) => JSON.stringify([place, way ?? ""]);
  const on = filterParts(draft).length > 0;
  return (
    <BottomSheet modal label="Filters" onClose={onClose}>
      {(leave) => (
        <div className="filters">
          <div className="filters-head" style={{ display: "flex", justifyContent: "space-between", alignItems: "center", minHeight: 36 }}>
            {/* The sheet opens with this in focus. The first field would be the date, and a phone would open its picker. */}
            <h2 tabIndex={-1} ref={(el) => el?.setAttribute("autofocus", "")} style={{ fontSize: 19, outline: "none" }}>Filters</h2>
            {on && <Action onClick={() => change(searchOnly(draft))}>Clear</Action>}
          </div>
          <fieldset>
            <legend>Days</legend>
            <div className="pair">
              <label><span className="hint">From</span><input className="field" type="date" value={draft.from ?? ""} max={draft.to} onChange={(e) => change({ ...draft, from: e.target.value || undefined })} /></label>
              <label><span className="hint">To</span><input className="field" type="date" value={draft.to ?? ""} min={draft.from} onChange={(e) => change({ ...draft, to: e.target.value || undefined })} /></label>
            </div>
          </fieldset>
          <KindTiles value={draft.kind} onPick={(c) => change({ ...draft, kind: draft.kind === c ? undefined : c, ...(c !== "watching" && draft.kind !== c && { subs: undefined }) })} />
          {(options.places.length > 0 || lines.length > 0) && (
            <div className="panel roomy">
              {options.places.length > 0 && (
                <Pick label="Where" idle={!draft.place} value={draft.place ? filterParts({ place: draft.place, way: draft.way })[0]!.label : "Anywhere"}>
                  <select value={draft.place ? placeValue(draft.place, draft.way) : ""} onChange={(e) => { const [place, way] = e.target.value ? (JSON.parse(e.target.value) as [string, Way | ""]) : []; change({ ...draft, place: place || undefined, way: way || undefined }); }}>
                    <option value="">Anywhere</option>
                    {/* A place that was off the list, from an old link, stays chosen rather than silently switching to anywhere. */}
                    {draft.place && !options.places.some((p) => p.name === draft.place) && <option value={placeValue(draft.place, draft.way)}>{filterParts({ place: draft.place, way: draft.way })[0]!.label}</option>}
                    {options.places.map((p) => [
                      <option key={p.name} value={placeValue(p.name)}>{p.name}</option>,
                      ...(p.ways.length > 1 ? p.ways.map((w) => <option key={`${p.name} ${w}`} value={placeValue(p.name, w)}>{"\u2003"}{wayName(p.name, w)}</option>) : []),
                    ])}
                  </select>
                </Pick>
              )}
              {lines.map((l) => (
                <Pick key={l.key} label={l.name} idle={!draft[l.key]} value={l.options.find((o) => o.value === draft[l.key])?.label ?? "Any"}>
                  <select value={draft[l.key] ?? ""} onChange={(e) => change({ ...draft, [l.key]: e.target.value || undefined })}>
                    <option value="">Any</option>
                    {l.options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                  </select>
                </Pick>
              ))}
            </div>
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
  status: string; source: string; name: string; title: string | null; library: string | null; connection_id: string | null; language: string | null;
  tagged_language: string | null; reason: string | null; count: number; seconds: number;
};

export function Review({ groups, decks = [], languages, skipped }: { groups: Group[]; decks?: DeckQuestion[]; languages: string[]; skipped: boolean }) {
  return groups.length + decks.length === 0 ? (
    <Card><Quiet full={!skipped}>{skipped ? "Nothing has been skipped in the past two weeks." : "Nothing to review."}</Quiet></Card>
  ) : (
    <div className="columns">
      {decks.map((d) => <DeckCard key={`${d.connection_id} ${d.deck}`} deck={d} languages={languages} />)}
      {groups.map((g) => <ReviewCard key={[g.status, g.source, g.name, g.library, g.language, g.tagged_language, g.connection_id].join("|")} group={g} languages={languages} skipped={skipped} />)}
    </div>
  );
}

const reasonFor = ({ language, by }: DeckQuestion) =>
  !language ? "Its language is not\u00a0known." : by === "cards" ? `The cards are in\u00a0${languageName(language)}.` : `The name says\u00a0${languageName(language)}.`;

/** The language of a deck in a flash card app. */
function DeckCard({ deck: d, languages }: { deck: DeckQuestion; languages: string[] }) {
  const router = useRouter();
  const { busy, error, run } = useAction();
  const answer = (choice: { action: "count"; language: string } | { action: "skip" }) => run(async () => { await api("review", { body: { connection_id: d.connection_id, deck: d.deck, ...choice } }); router.refresh(); });
  // None stands out where it would be no more than a coin toss.
  const guess = languages.find((l) => l === d.language), ordered = guess ? [guess, ...languages.filter((l) => l !== guess)] : languages;
  return (
    <Card>
      <Head name={deckLabel(d.deck)} seconds={d.seconds} />
      <p style={{ color: C.muted, fontSize: 14 }}>{d.decks > 1 ? `${d.decks}\u00a0${placeLabel(d)}\u00a0decks` : `${placeLabel(d)}\u00a0deck`} · {d.reviews ? plural(d.reviews, "review") : plural(d.cards, "card")}</p>
      <p style={{ marginTop: 6, fontSize: 15 }}>{reasonFor(d)}</p>
      <CountAs languages={ordered} guess={guess} busy={busy} onPick={(language) => answer({ action: "count", language })} onSkip={() => answer({ action: "skip" })} />
      {error && <div style={{ marginTop: 12 }}><Notice tone="error">{error}</Notice></div>}
    </Card>
  );
}

const Head = ({ name, seconds }: { name: string; seconds: number }) => (
  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 12 }}>
    <h2 style={{ fontSize: 17, overflowWrap: "anywhere" }}>{name}</h2>
    {seconds > 0 && <strong style={{ fontVariantNumeric: "tabular-nums" }}>{duration(seconds)}</strong>}
  </div>
);

const CountAs = ({ languages, guess, busy, onPick, onSkip }: { languages: string[]; guess?: string; busy: boolean; onPick: (language: string) => void; onSkip?: () => void }) => (
  <div role="group" aria-label="Count as" className="answers">
    <span aria-hidden style={{ color: C.muted, fontSize: 14, whiteSpace: "nowrap" }}>Count as</span>
    {languages.map((l) => <button type="button" key={l} className={l === guess ? "button small primary" : "button small"} disabled={busy} aria-label={`Count as ${languageName(l)}`} onClick={() => onPick(l)}>{languageName(l)}</button>)}
    {onSkip && <Action disabled={busy} style={{ marginLeft: "auto" }} onClick={onSkip}>Skip</Action>}
  </div>
);

function ReviewCard({ group: g, languages, skipped }: { group: Group; languages: string[]; skipped: boolean }) {
  const router = useRouter();
  // The language is known, and the time counts already.
  const asksSubtitles = g.status === "logged";
  const guess = g.language && languages.includes(g.language) ? g.language : languages[0]!;
  const [remember, setRemember] = useState<"none" | "series" | "library">(asksSubtitles ? "none" : "series");
  const { busy, error, run } = useAction();
  const answer = (choice: { action: "count" | "skip" | "dismiss"; language?: string } | { subtitles: string }) =>
    run(async () => {
      await api("review", { body: { status: g.status, source: g.source, name: g.name, library: g.library, connection_id: g.connection_id, ...choice, remember: remember === "none" ? null : remember } });
      router.refresh();
    });
  // The best guess comes first and stands out. The rest are there for when it is wrong.
  const ordered = [guess, ...languages.filter((l) => l !== guess)];
  return (
    <Card>
      <Head name={g.name} seconds={g.seconds} />
      <p style={{ color: C.muted, fontSize: 14 }}>{[placeLabel(g), !NAMED_BY_LIBRARY.includes(g.source) && g.library, plural(g.count, "session")].filter(Boolean).join(" · ")}</p>
      {asksSubtitles ? (
        <>
          {g.title && g.title !== g.name && <p style={{ marginTop: 6, fontSize: 15, overflowWrap: "anywhere" }}>{g.title}</p>}
          <div role="group" aria-label="Which subtitles were on" className="answers">
            <span aria-hidden style={{ color: C.muted, fontSize: 14, whiteSpace: "nowrap" }}>Subtitles</span>
            {["none", ...new Set([...languages, "en"])].map((l) => <button type="button" key={l} className="button small" disabled={busy} onClick={() => answer({ subtitles: l })}>{l === "none" ? "None" : languageName(l)}</button>)}
          </div>
        </>
      ) : (
        <>
          {g.reason && <p style={{ marginTop: 6, fontSize: 15 }}>{g.reason}</p>}
          <CountAs languages={ordered} guess={guess} busy={busy} onPick={(language) => answer({ action: "count", language })} onSkip={skipped ? undefined : () => answer({ action: "skip" })} />
        </>
      )}
      <div style={{ display: "flex", alignItems: "center", gap: 12, margin: "4px 0 -10px" }}>
        <label style={{ display: "flex", flex: 1, alignItems: "center", gap: 6, fontSize: 14, color: C.muted, minWidth: 0 }}>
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
        {!skipped && <Action disabled={busy} onClick={() => answer({ action: "dismiss" })}>Dismiss</Action>}
      </div>
      <Unfold open={!skipped && remember === "library"}><Aloud style={{ paddingTop: 10, fontSize: 14, color: C.muted }}>This also answers the same question for everything else from{"\u00a0"}{g.library}.</Aloud></Unfold>
      {error && <div style={{ marginTop: 12 }}><Notice tone="error">{error}</Notice></div>}
    </Card>
  );
}
