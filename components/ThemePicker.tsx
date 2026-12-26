"use client";

import { useState, type CSSProperties, type ReactNode } from "react";
import { CATEGORIES } from "@/lib/categories";
import { APPEARANCE_LABELS, APPEARANCES, GRAPH_IDS, graphName, THEME_IDS, themeColors, themeName, type Look as Colors, type Mode, type SharedLook } from "@/lib/themes";
import { C, CATEGORY_COLOR } from "@/lib/theme";
import { vesselInfo } from "@/lib/vessels";
import { Segmented } from "./Choice";
import { HomeScreenNote } from "./HomeScreenNote";
import { choose, sendChosen, useLook } from "./look";
import { Card, Notice } from "./ui";
import { Unfold } from "./Unfold";
import { useSaver } from "./useSaver";

/** A page of Zuke in small. Both modes when either can come up, the dark one over half of the light one. */
function Look({ theme, appearance, graph_colors, children }: Colors & { children: ReactNode }) {
  const colors = (mode: Mode) => Object.fromEntries(Object.entries(themeColors(theme, mode, graph_colors)).map(([name, value]) => [`--${name}`, value])) as CSSProperties;
  return (
    <span className="theme-look" aria-hidden>
      {(["light", "dark"] as const).map((mode) => (appearance === "auto" || appearance === mode) && (
        <span key={mode} className="theme-page" data-mode={mode} style={colors(mode)}><span className="theme-card">{children}</span></span>
      ))}
    </span>
  );
}

const LINES = (
  <>
    <i style={{ width: "46%", background: C.text }} />
    <i style={{ width: "24%", height: 10, background: C.accent }} />
    <i style={{ width: "92%", height: 11, background: C.bar }} />
    <i style={{ width: "68%", height: 11, background: C.barPlace }} />
    <i style={{ width: "38%", height: 4, background: C.muted }} />
  </>
);

/** Minutes of each kind, so every color is there, mostly the ones of watching and study. */
const DAYS = [[26, 0, 0, 12, 0], [16, 12, 0, 0, 6], [30, 0, 8, 10, 0], [20, 8, 6, 8, 5], [32, 0, 0, 14, 0], [14, 9, 0, 7, 0]];
const BARS = <span className="theme-bars">{DAYS.map((day, i) => <span key={i}>{CATEGORIES.map((c, k) => day[k]! > 0 && <b key={c} style={{ height: day[k], background: CATEGORY_COLOR[c] }} />)}</span>)}</span>;

export function ThemePicker({ vessel, first }: { vessel: string; first: SharedLook }) {
  const chosen = useLook(first);
  const { save, saved, error } = useSaver(sendChosen);
  const [recolored, setRecolored] = useState(false);
  const change = (to: Partial<SharedLook>) => { choose(to, first); save(undefined); };
  const choice = (group: string, id: string, on: boolean, to: Partial<Colors>, name: string, inside: ReactNode) => (
    <label key={id} className="theme">
      <input type="radio" name={group} className="sr-only" checked={on} onChange={() => { setRecolored(true); change(to); }} />
      <Look {...chosen} {...to}>{inside}</Look>
      {name}
    </label>
  );
  return (
    <div className="settings-stack">
      <Card style={{ padding: "6px 16px" }}>
        <label className="switch-row">
          <span>Sync across{"\u00a0"}devices</span>
          <input type="checkbox" role="switch" className="switch" checked={chosen.same_theme} onChange={(e) => change({ same_theme: e.target.checked })} />
        </label>
        <Unfold open={!chosen.same_theme}><p style={{ fontSize: 13, color: C.muted, paddingBottom: 8 }}>Turning sync on applies this theme to all{"\u00a0"}devices.</p></Unfold>
      </Card>
      <Card title="App colors">
        <div style={{ display: "grid", gap: 14 }}>
          <Segmented fill label="Light or dark" value={chosen.appearance} onChange={(a) => change({ appearance: a })} options={APPEARANCES.map((a) => ({ value: a, label: APPEARANCE_LABELS[a] }))} />
          <div className="themes" role="radiogroup" aria-label="App colors">{THEME_IDS.map((id) => choice("theme", id, chosen.theme === id, { theme: id }, themeName(id), LINES))}</div>
        </div>
      </Card>
      <Card title="Graph colors">
        <p style={{ fontSize: 14, color: C.muted, margin: "-6px 0 10px" }}>Also colors the {vesselInfo(vessel).label.toLowerCase()} and{"\u00a0"}icons.</p>
        <div className="themes" role="radiogroup" aria-label="Graph colors">{GRAPH_IDS.map((id) => choice("graph", id, chosen.graph_colors === id, { graph_colors: id }, graphName(id), BARS))}</div>
      </Card>
      {saved && recolored && <HomeScreenNote />}
      {error && <Notice tone="error">{error}</Notice>}
    </div>
  );
}
