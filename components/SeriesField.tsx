"use client";

import { useEffect, useId, useRef, useState } from "react";
import type { Category } from "@/lib/categories";
import type { SeriesUsed } from "@/lib/stats";
import { api } from "./api";
import { KindIcon } from "./KindIcon";
import { Field } from "./ui";

/** Hiragana and katakana find each other, as do wide and narrow letters. */
const fold = (text: string) => text.normalize("NFKC").toLowerCase().replace(/[\u30a1-\u30f6]/g, (k) => String.fromCharCode(k.charCodeAt(0) - 0x60));

const SHOWN = 8;

/** Names that start with what was typed come first, then the same kind of immersion, then the newest. */
function matching(all: SeriesUsed[], typed: string, kind: Category): SeriesUsed[] {
  const wanted = fold(typed.trim());
  return all
    .flatMap((series, newest) => {
      const name = fold(series.name);
      const at = name.indexOf(wanted);
      if (at < 0) return [];
      const starts = at === 0 || /[\s\-・:(「]/.test(name.charAt(at - 1)) ? 0 : 1;
      return [{ series, starts, other: series.kind === kind ? 0 : 1, newest }];
    })
    .sort((a, b) => a.starts - b.starts || a.other - b.other || a.newest - b.newest)
    .slice(0, SHOWN)
    .map((m) => m.series);
}

function Name({ name, typed }: { name: string; typed: string }) {
  const wanted = fold(typed.trim());
  const at = wanted ? fold(name).indexOf(wanted) : -1;
  // Folding can change how long a name is, and then the match no longer lines up with what is shown.
  if (at < 0 || fold(name).length !== name.length) return <>{name}</>;
  return <>{name.slice(0, at)}<b>{name.slice(at, at + wanted.length)}</b>{name.slice(at + wanted.length)}</>;
}

/** Offers the series and channels already in somebody's history while they type one. */
export function SeriesField({ value, kind, onChange, onPick }: {
  value: string;
  /** What is being logged, so that kind comes first. */
  kind: Category;
  onChange: (series: string) => void;
  onPick: (series: SeriesUsed) => void;
}) {
  const id = useId();
  const [all, setAll] = useState<SeriesUsed[] | null>(null);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const asked = useRef(false);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  /** Whether a finger moved since it touched the list, which makes it a scroll and not a choice. */
  const moved = useRef(false);
  const shown = open && all ? matching(all, value, kind) : [];
  const optionId = (i: number) => `${id}-${i}`;

  useEffect(() => {
    if (!open) return;
    // Phones do not always take focus away from a field when the page around it is tapped.
    const away = (e: PointerEvent) => { if (!list.current?.contains(e.target as Node) && e.target !== input.current) setOpen(false); };
    document.addEventListener("pointerdown", away, true);
    return () => document.removeEventListener("pointerdown", away, true);
  }, [open]);

  useEffect(() => { if (active >= 0) document.getElementById(optionId(active))?.scrollIntoView({ block: "nearest" }); });

  const start = () => {
    setOpen(true);
    if (asked.current) return;
    asked.current = true;
    // Only a help. Without it the field still takes whatever is typed.
    api<SeriesUsed[]>("series").then(setAll, () => { asked.current = false; });
  };
  const pick = (series: SeriesUsed) => { setOpen(false); setActive(-1); onPick(series); };

  return (
    <Field
      label="Series or channel"
      after={shown.length > 0 && (
        <div
          ref={list} id={`${id}-list`} role="listbox" aria-label="In your history" className="suggestions"
          // Keeps the field focused, so the keyboard stays up and the list stays open.
          onMouseDown={(e) => e.preventDefault()}
          onTouchStart={() => { moved.current = false; }}
          onTouchMove={() => { moved.current = true; }}
        >
          {shown.map((series, i) => (
            <div
              key={series.name} id={optionId(i)} role="option" aria-selected={i === active}
              onClick={() => pick(series)}
              // Chosen as the finger lifts, before the phone moves focus or sends a click to whatever is under the closed list.
              onTouchEnd={(e) => { if (moved.current) return; e.preventDefault(); pick(series); }}
            >
              <KindIcon kind={series.kind} size={20} />
              <span className="one-line"><Name name={series.name} typed={value} /></span>
              {series.place && <small>{series.place}</small>}
            </div>
          ))}
        </div>
      )}
    >
      <input
        ref={input} className="field" value={value} maxLength={200} autoComplete="off"
        role="combobox" aria-autocomplete="list" aria-expanded={shown.length > 0} aria-controls={shown.length > 0 ? `${id}-list` : undefined} aria-activedescendant={active >= 0 && active < shown.length ? optionId(active) : undefined}
        onFocus={start}
        onBlur={() => setOpen(false)}
        onChange={(e) => { onChange(e.target.value); setOpen(true); setActive(-1); }}
        onKeyDown={(e) => {
          // While Japanese is being typed, these keys choose and confirm the characters. Safari says so only with the old key code.
          if (e.nativeEvent.isComposing || e.keyCode === 229) return;
          if (!shown.length) {
            if (e.key === "ArrowDown") start();
            return;
          }
          if (e.key === "ArrowDown" || e.key === "ArrowUp") {
            e.preventDefault();
            // Past either end goes back to what was typed, as -1.
            const step = e.key === "ArrowDown" ? 1 : -1;
            setActive((i) => (i + step < -1 ? shown.length - 1 : i + step >= shown.length ? -1 : i + step));
          } else if (e.key === "Enter" && shown[active]) {
            e.preventDefault();
            pick(shown[active]);
          } else if (e.key === "Escape") {
            // Only the list closes. In an edit, Escape would otherwise also cancel the whole form.
            e.stopPropagation();
            setOpen(false);
            setActive(-1);
          }
        }}
      />
    </Field>
  );
}
