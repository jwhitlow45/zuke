"use client";

import { useEffect, useState } from "react";
import { CATEGORIES, CATEGORY_LABELS, SPEAKING_PRESETS, STUDY_PRESETS, type Category } from "@/lib/categories";
import { C, CATEGORY_COLOR } from "@/lib/theme";
import { fromWallClock } from "@/lib/time";
import { LanguageSelect } from "./LanguageSelect";
import { Field, Notice } from "./ui";
import { useAction } from "./useAction";

/** The one form for logging and editing, whatever filled it in. */

export type Draft = {
  title: string;
  series: string;
  category: Category;
  language: string;
  minutes: string;
  /** Date and time in the zone from Settings, as the browser's own input wants it. Empty means now. */
  when: string;
  subtitle_language: string;
  url: string;
  notes: string;
  source?: string;
  media_ref?: Record<string, string>;
  estimated?: boolean;
};

export const emptyDraft = (language: string): Draft => ({ title: "", series: "", category: "watching", language, minutes: "", when: "", subtitle_language: "", url: "", notes: "" });

const QUICK_MINUTES = [10, 20, 25, 30, 45, 60];

export function EntryForm({ draft, languages, timezone, submitLabel, onSubmit, onChange }: {
  draft: Draft;
  languages: string[];
  timezone: string;
  submitLabel: string;
  onSubmit: (body: Record<string, unknown>, typed: Draft) => Promise<void>;
  /** Told about every change, for a page that fills in more later and must not lose what was typed. */
  onChange?: (typed: Draft) => void;
}) {
  const [d, setDraft] = useState(draft);
  useEffect(() => onChange?.(d));
  const { busy, error, run } = useAction();
  const set = (patch: Partial<Draft>) => setDraft((old) => ({ ...old, ...patch }));
  const presets = d.category === "study" ? STUDY_PRESETS : d.category === "speaking" ? SPEAKING_PRESETS : [];
  const hasSubtitles = d.category === "watching";

  return (
    <form
      style={{ display: "grid", gap: 14 }}
      // Anything typed while it saves would be lost with the form.
      inert={busy}
      onSubmit={(e) => {
        e.preventDefault();
        void run(() =>
          onSubmit({
            title: d.title, series: d.series || null, category: d.category, language: d.language, seconds: Number(d.minutes) * 60,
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
            <button type="button" key={c} aria-pressed={d.category === c} onClick={() => set({ category: c })}>
              <span aria-hidden style={{ width: 10, height: 10, borderRadius: 3, background: CATEGORY_COLOR[c] }} />
              {CATEGORY_LABELS[c]}
            </button>
          ))}
        </div>
      </fieldset>

      <Field label="Title"><input className="field" value={d.title} onChange={(e) => set({ title: e.target.value })} maxLength={300} required /></Field>
      {presets.length > 0 && (
        <div className="scroll-x" style={{ display: "flex", gap: 8, marginTop: -4 }}>
          {presets.map((p) => <button type="button" key={p} className="chip" aria-pressed={d.title === p} onClick={() => set({ title: p })}>{p}</button>)}
        </div>
      )}

      <div style={{ display: "grid", gridTemplateColumns: "92px minmax(0, 1fr)", gap: 10, alignItems: "end" }}>
        <Field label="Minutes">
          <input className="field" type="number" inputMode="decimal" min={0} max={1440} step="any" value={d.minutes} onChange={(e) => set({ minutes: e.target.value, estimated: false })} required />
        </Field>
        <div className="scroll-x" style={{ display: "flex", gap: 6, padding: "3px 0" }}>
          {QUICK_MINUTES.map((m) => <button type="button" key={m} className="chip" style={{ padding: "6px 12px" }} aria-pressed={Number(d.minutes) === m} onClick={() => set({ minutes: String(m), estimated: false })}>{m}</button>)}
        </div>
      </div>

      <div className={hasSubtitles ? "pair" : undefined}>
        <Field label="Language"><LanguageSelect mine={languages} value={d.language} onChange={(e) => set({ language: e.target.value })} /></Field>
        {hasSubtitles && (
          <Field label="Subtitles">
            <LanguageSelect mine={[...new Set([...languages, "en"])]} extra={[{ value: "", label: "Not sure" }, { value: "none", label: "None" }]} value={d.subtitle_language} onChange={(e) => set({ subtitle_language: e.target.value })} />
          </Field>
        )}
      </div>

      <details>
        <summary style={{ fontWeight: 600, color: C.accent, padding: "4px 0" }}>Date, series, link, and notes</summary>
        <div style={{ display: "grid", gap: 14, marginTop: 10 }}>
          <div className="pair">
            <Field label="When (empty for now)"><input className="field" type="datetime-local" value={d.when} onChange={(e) => set({ when: e.target.value })} /></Field>
            <Field label="Series or channel"><input className="field" value={d.series} onChange={(e) => set({ series: e.target.value })} maxLength={200} /></Field>
          </div>
          <Field label="Link"><input className="field" type="url" inputMode="url" value={d.url} onChange={(e) => set({ url: e.target.value })} /></Field>
          <Field label="Notes"><textarea className="field" rows={2} value={d.notes} onChange={(e) => set({ notes: e.target.value })} maxLength={2000} /></Field>
        </div>
      </details>

      {error && <Notice tone="error">{error}</Notice>}
      <button className="button primary" disabled={busy}>{busy ? "Saving" : submitLabel}</button>
    </form>
  );
}
