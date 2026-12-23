"use client";

import { useEffect, useState } from "react";
import { CATEGORIES, CATEGORY_LABELS, SPEAKING_PRESETS, STUDY_PRESETS, type Category } from "@/lib/categories";
import { C, CATEGORY_COLOR } from "@/lib/theme";
import { duration } from "@/lib/format";
import { knownSite, placeNamed, siteAt } from "@/lib/places";
import { fromWallClock } from "@/lib/time";
import { KindIcon } from "./KindIcon";
import { LanguageSelect } from "./LanguageSelect";
import { PlaceSelect } from "./PlaceSelect";
import { SeriesField } from "./SeriesField";
import { Field, Notice } from "./ui";
import { useAction } from "./useAction";
import { useFocusFirst } from "./useFocusFirst";

/** The one form for logging and editing, whatever filled it in. */

export type Draft = {
  title: string;
  series: string;
  category: Category;
  /** Whether somebody pressed the kind. One that was only worked out gives way to a better guess. */
  kindChosen?: boolean;
  /** Where it was watched. */
  site: string;
  language: string;
  minutes: string;
  /** How long all of it is, in minutes, for something that may not have been watched to the end. */
  whole?: string;
  /** Date and time in the zone from Settings, as the browser's own input wants it. Empty means now. */
  when: string;
  subtitle_language: string;
  url: string;
  notes: string;
  source?: string;
  media_ref?: Record<string, string>;
  estimated?: boolean;
};

export const emptyDraft = (language: string): Draft => ({ title: "", series: "", category: "watching", site: "", language, minutes: "", when: "", subtitle_language: "", url: "", notes: "" });

const QUICK_MINUTES = [10, 20, 25, 30, 45, 60];

/** Sets the minutes to a share of the whole, for a video that was left partway. */
function Part({ whole, minutes, onChange }: { whole: number; minutes: number; onChange: (minutes: string) => void }) {
  const percent = Math.min(100, Math.round((minutes / whole) * 100));
  return (
    <label style={{ display: "grid", gap: 6, minWidth: 0 }}>
      <span style={{ display: "flex", justifyContent: "space-between", gap: 8, fontSize: 14, whiteSpace: "nowrap" }}>
        <span style={{ fontWeight: 600 }}>How much</span>
        <span style={{ color: C.muted, fontVariantNumeric: "tabular-nums" }}>{percent === 100 ? "All" : `${percent}%`} of{"\u00a0"}{duration(whole * 60)}</span>
      </span>
      <input
        type="range" min={1} max={100} value={Math.max(1, percent)} aria-valuetext={`${percent}%, ${duration(minutes * 60)}`} style={{ height: 46 }}
        onChange={(e) => onChange(String(Math.round((whole * Number(e.target.value)) / 10) / 10))}
      />
    </label>
  );
}

export function EntryForm({ draft, languages, places, timezone, submitLabel, onSubmit, onChange, onCancel }: {
  draft: Draft;
  languages: string[];
  /** Where this person has watched things before. */
  places: string[];
  timezone: string;
  submitLabel: string;
  onSubmit: (body: Record<string, unknown>, typed: Draft) => Promise<void>;
  /** Told about every change, for a page that fills in more later and must not lose what was typed. */
  onChange?: (typed: Draft) => void;
  /** For a form that opened in place of something else. Escape means the same. */
  onCancel?: () => void;
}) {
  const [d, setDraft] = useState(draft);
  useEffect(() => onChange?.(d));
  const { busy, error, run } = useAction();
  const form = useFocusFirst(Boolean(onCancel));
  const set = (patch: Partial<Draft>) => setDraft((old) => ({ ...old, ...patch }));
  /** A place says what kind of immersion it is for, until somebody says otherwise. */
  const at = (site: string, d: Draft): Partial<Draft> => {
    const kind = placeNamed(site)?.kind;
    // What is being edited already has the kind it was given.
    return { site, ...(kind && !d.kindChosen && !onCancel && { category: kind }) };
  };
  const place = (site: string, more: Partial<Draft> = {}) => setDraft((old) => ({ ...old, ...more, ...at(site, old) }));
  const presets = d.category === "study" ? STUDY_PRESETS : d.category === "speaking" ? SPEAKING_PRESETS : [];
  const hasSubtitles = d.category === "watching";

  return (
    <form
      ref={form}
      // Escape also takes back characters while Japanese is being typed. Safari says so only with the old key code.
      onKeyDown={onCancel && ((e) => { if (e.key === "Escape" && !e.nativeEvent.isComposing && e.keyCode !== 229) onCancel(); })}
      style={{ display: "grid", gap: 14 }}
      // Anything typed while it saves would be lost with the form.
      inert={busy}
      onSubmit={(e) => {
        e.preventDefault();
        void run(() =>
          onSubmit({
            title: d.title, series: d.series || null, category: d.category, site: d.site.trim() || null, language: d.language, seconds: Number(d.minutes) * 60,
            occurred_at: d.when ? fromWallClock(d.when, timezone).toISOString() : undefined, subtitle_language: hasSubtitles ? d.subtitle_language || null : null,
            url: d.url || null, notes: d.notes || null, source: d.source, media_ref: d.media_ref, estimated: d.estimated,
          }, d),
        );
      }}
    >
      <fieldset style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}>
        <legend className="sr-only">Kind</legend>
        <div className="kinds">
          {CATEGORIES.map((c) => (
            <button type="button" key={c} aria-pressed={d.category === c} onClick={() => set({ category: c, kindChosen: true })}>
              <KindIcon kind={c} size={26} />
              {CATEGORY_LABELS[c]}
            </button>
          ))}
        </div>
      </fieldset>

      <Field label="Title"><input className="field" value={d.title} onChange={(e) => set({ title: e.target.value })} maxLength={300} required /></Field>
      {presets.length > 0 && (
        <div className="scroll-x chips" style={{ marginTop: -4 }}>
          {/* In the kind's color, so they read as things to log and not as the minute presets below. */}
          {presets.map((p) => <button type="button" key={p} className="preset kinded" style={{ "--kind": CATEGORY_COLOR[d.category] } as React.CSSProperties} aria-pressed={d.title === p} onClick={() => place(placeNamed(p)?.name ?? d.site, { title: p })}>{p}</button>)}
        </div>
      )}

      <div style={{ display: "grid", gridTemplateColumns: "92px minmax(0, 1fr)", gap: 10, alignItems: "end" }}>
        <Field label="Minutes">
          <input className="field" type="number" inputMode="decimal" min={0} max={1440} step="any" value={d.minutes} onChange={(e) => set({ minutes: e.target.value, estimated: false })} required />
        </Field>
        {Number(d.whole) > 0 ? <Part whole={Number(d.whole)} minutes={Number(d.minutes)} onChange={(minutes) => set({ minutes, estimated: false })} /> : <div className="scroll-x chips" style={{ gap: 6, padding: "3px 0" }}>
          {QUICK_MINUTES.map((m) => <button type="button" key={m} className="preset" aria-pressed={Number(d.minutes) === m} onClick={() => set({ minutes: String(m), estimated: false })}>{m}</button>)}
        </div>}
      </div>

      {/* Positioned for the series suggestions, which span the row. */}
      <div className="pair" style={{ position: "relative" }}>
        <Field label="Where"><PlaceSelect value={d.site} kind={d.category} used={places} onChange={(site) => place(site)} /></Field>
        <SeriesField
          value={d.series} kind={d.category} onChange={(series) => set({ series })}
          // A place already chosen stays.
          onPick={(s) => (d.site || !s.place ? set({ series: s.name }) : place(s.place, { series: s.name }))}
        />
      </div>

      <div className={hasSubtitles ? "pair" : undefined}>
        <Field label="Language"><LanguageSelect mine={languages} value={d.language} onChange={(e) => set({ language: e.target.value })} /></Field>
        {hasSubtitles && (
          <Field label="Subtitles">
            <LanguageSelect mine={[...new Set([...languages, "en"])]} extra={[{ value: "", label: "Not sure" }, { value: "none", label: "None" }]} value={d.subtitle_language} onChange={(e) => set({ subtitle_language: e.target.value })} />
          </Field>
        )}
      </div>

      <details className="more">
        <summary>Date, link, and{"\u00a0"}notes</summary>
        <div style={{ display: "grid", gap: 14, marginTop: 10 }}>
          {/* A row of its own. Half of one cuts off the time. */}
          <Field label="When (empty for now)"><input className="field" type="datetime-local" value={d.when} onChange={(e) => set({ when: e.target.value })} /></Field>
          <Field label="Link">
            <input
              className="field" type="url" inputMode="url" value={d.url}
              onChange={(e) => {
                const url = e.target.value;
                // A place that came from the link goes with it. One that was chosen stays until the link names a better one.
                const site = knownSite(url)?.name ?? (d.site === siteAt(d.url) ? "" : d.site);
                place(site, { url });
              }}
              // Any other site goes by its address, which is only complete once somebody is done typing.
              onBlur={() => { if (!d.site) place(siteAt(d.url) ?? ""); }}
            />
          </Field>
          <Field label="Notes"><textarea className="field" rows={2} value={d.notes} onChange={(e) => set({ notes: e.target.value })} maxLength={2000} /></Field>
        </div>
      </details>

      {error && <Notice tone="error">{error}</Notice>}
      <div style={{ display: "flex", gap: 8 }}>
        <button className="button primary" disabled={busy} style={{ flex: 1 }}>{busy ? "Saving" : submitLabel}</button>
        {onCancel && <button type="button" className="button quiet" onClick={onCancel}>Cancel</button>}
      </div>
    </form>
  );
}
