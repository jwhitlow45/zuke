"use client";

import { Fragment, useEffect, useState } from "react";
import type { LookupResult } from "@/lib/dictionary";
import { heights } from "@/lib/pitch";

const TOLD = "zuke-pitch-told";

/** Which word on a card says what the line over it means. On a tap, and by itself for the first one somebody ever sees. */
export function usePitchNote(results: LookupResult[] | null): [of: number | null, toggle: (id: number) => void] {
  const [of, setOf] = useState<number | null>(null);
  const first = results?.[0];
  useEffect(() => {
    if (!first?.pitch || localStorage.getItem(TOLD)) return;
    localStorage.setItem(TOLD, "1");
    setOf(first.id);
  }, [first]);
  return [of, (id) => setOf(of === id ? null : id)];
}

/** A word in kana, or its readings, with a line over what is said high and a hook where the voice falls. */
export function Pitch({ kana, pitch, open, onToggle }: { kana: string; pitch: Record<string, number>; open: boolean; onToggle: () => void }) {
  return (
    <button type="button" className="pitch" aria-expanded={open} aria-label={`${kana}, its pitch`} onClick={onToggle}>
      {kana.split("、").map((one, i, all) => {
        const fall = pitch[one];
        const { low, high, after } = fall === undefined ? { low: one, high: "", after: "" } : heights(one, fall);
        return <span key={one}>{low}{high && <span className="high" data-falls={fall ? "" : undefined}>{high}</span>}{after}{i < all.length - 1 && "、"}</span>;
      })}
    </button>
  );
}

const means = (kana: string, fall: number) =>
  `high under the\u00a0line, ${fall === 0 ? "and it stays\u00a0high" : heights(kana, fall).after ? "then it\u00a0drops" : "what follows is\u00a0low"}`;

export function PitchNote({ pitch, language }: { pitch: Record<string, number>; language: string }) {
  const all = Object.entries(pitch).map(([kana, fall]) => ({ kana, text: means(kana, fall) }));
  const same = all.every((p) => p.text === all[0]!.text);
  return <p className="pitch-note">Tokyo{"\u00a0"}pitch: {same ? all[0]!.text : all.map((p, i) => <Fragment key={p.kana}>{i > 0 && "; "}<span lang={language}>{p.kana}</span> {p.text}</Fragment>)}.</p>;
}
