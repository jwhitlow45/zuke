"use client";

import { useState, type CSSProperties } from "react";
import { APPEARANCE_LABELS, APPEARANCES, barColors, THEME_IDS, themeColors, themeCss, themeName, type Appearance, type Mode, type ThemeId } from "@/lib/themes";
import { C } from "@/lib/theme";
import { api } from "./api";
import { Segmented } from "./Choice";
import { Card, Notice } from "./ui";
import { useSaver } from "./useSaver";

/** Changes the colors of the open page at once, ahead of the server, which sends the same with the next one. */
function wear(theme: ThemeId, appearance: Appearance) {
  const change = () => {
    document.getElementById("theme")!.textContent = themeCss(theme, appearance);
    const bars = barColors(theme, appearance);
    document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]').forEach((tag, i) => { tag.content = bars[i]?.color ?? tag.content; });
  };
  // The new colors fade in over the old ones.
  if (document.startViewTransition && !matchMedia("(prefers-reduced-motion: reduce)").matches) document.startViewTransition(change);
  else change();
}

/** A page of Zuke in small, in the colors of one theme. */
function Look({ theme, mode }: { theme: ThemeId; mode: Mode }) {
  const colors = Object.fromEntries(Object.entries(themeColors(theme, mode)).map(([name, value]) => [`--${name}`, value])) as CSSProperties;
  return (
    <span className="theme-page" data-mode={mode} style={colors}>
      <span className="theme-card">
        <i style={{ width: "46%", background: C.text }} />
        <i style={{ width: "24%", height: 10, background: C.accent }} />
        <i style={{ width: "92%", height: 11, background: C.bar }} />
        <i style={{ width: "68%", height: 11, background: C.barPlace }} />
        <i style={{ width: "38%", height: 4, background: C.muted }} />
      </span>
    </span>
  );
}

export function ThemePicker({ theme, appearance }: { theme: ThemeId; appearance: Appearance }) {
  const [chosen, setChosen] = useState({ theme, appearance });
  const { save, saved, error } = useSaver((body: { theme: ThemeId; appearance: Appearance }) => api("settings", { body }));
  const choose = (change: Partial<typeof chosen>) => {
    const next = { ...chosen, ...change };
    setChosen(next);
    wear(next.theme, next.appearance);
    save(next);
  };
  return (
    <Card>
      <div style={{ display: "grid", gap: 14 }}>
        <Segmented fill label="Light or dark" value={chosen.appearance} onChange={(a) => choose({ appearance: a })} options={APPEARANCES.map((a) => ({ value: a, label: APPEARANCE_LABELS[a] }))} />
        <div className="themes" role="radiogroup" aria-label="Theme">
          {THEME_IDS.map((id) => (
            <label key={id} className="theme">
              <input type="radio" name="theme" className="sr-only" checked={chosen.theme === id} onChange={() => choose({ theme: id })} />
              <span className="theme-look" aria-hidden>
                {/* Both when either can come up, the dark one over half of the light one. */}
                {(["light", "dark"] as const).map((mode) => (chosen.appearance === "auto" || chosen.appearance === mode) && <Look key={mode} theme={id} mode={mode} />)}
              </span>
              {themeName(id)}
            </label>
          ))}
        </div>
        <span role="status" style={{ fontSize: 13, color: C.good, minHeight: 20, marginTop: -6 }}>{saved && "Saved"}</span>
        {error && <Notice tone="error">{error}</Notice>}
      </div>
    </Card>
  );
}
