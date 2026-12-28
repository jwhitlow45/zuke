"use client";

import { useRef } from "react";
import { BAR_KINDS, hasOption, isOn, STARTS, TAB_NAMES, type Bar, type BarKind, type BarOption, type ChosenBar } from "@/lib/bar";
import { api } from "../api";
import { Segmented } from "../Choice";
import { barLook, TabFace, tabLook, useTabIcons } from "../Nav";
import { Reorder } from "../Reorder";
import { useBar, useSwaps } from "../TabBar";
import { Card, Notice } from "../ui";
import { useSaver } from "../useSaver";

/** What Zuke opens with, and under it the bar of a phone, whose tabs are pulled to their places in a small copy of it. */

const OPTIONS: [BarOption, string][] = [["labels", "Show\u00a0labels"], ["round", "Round start\u00a0page"], ["highlight", "Highlight start\u00a0page"]];

const Drawing = ({ kind, round }: { kind: BarKind; round: boolean }) => (
  <span className="theme-look bar-look" data-kind={kind} data-round={round || undefined} aria-hidden>
    <i /><i /><i />
    <span>{[0, 1, 2, 3, 4].map((n) => <b key={n} />)}</span>
  </span>
);

export function StartAndBar() {
  const { bar, show } = useBar(), icons = useTabIcons();
  // Everything chosen since the last answer goes along, as only the newest request is sent.
  const unsent = useRef<ChosenBar>({});
  const { save, error } = useSaver(async () => {
    const sent = unsent.current;
    await api("settings", { body: { bar: sent } });
    if (unsent.current === sent) unsent.current = {};
  });
  const change = (to: Partial<Bar>) => {
    show({ ...bar, ...to });
    unsent.current = { ...unsent.current, ...to };
    save(undefined);
  };
  const sample = useRef<HTMLUListElement>(null), placed = useRef(false);
  useSwaps(sample, bar.order, placed);
  return (
    <div className="settings-stack">
      <Card>
        <h2 className="named">Opens with</h2>
        <Segmented fill label="Opens with" value={bar.start} onChange={(start) => change({ start })} options={STARTS.map((id) => ({ value: id, label: TAB_NAMES[id] }))} />
      </Card>
      <Card style={{ paddingBottom: 10 }}>
        <h2 className="named">Bottom bar<span className="on-wide"> on phones</span><span>Drag to{"\u00a0"}reorder</span></h2>
        <Reorder
          box={sample} items={bar.order} idOf={(id) => id} nameOf={(id) => TAB_NAMES[id]} className="tabbar sample" look={barLook(bar)}
          onOrder={(order) => { placed.current = true; change({ order }); }}
          across={(id) => ({
            className: "nav-link tab", "data-on": id === "settings" || undefined, ...tabLook(bar, id), children: <TabFace icon={icons[id]} name={TAB_NAMES[id]} />,
          } as object)}
        />
        <div className="themes bars" role="radiogroup" aria-label="Kind of bar">
          {(Object.keys(BAR_KINDS) as BarKind[]).map((kind) => (
            <label key={kind} className="theme">
              <input type="radio" name="bar-kind" className="sr-only" checked={bar.kind === kind} onChange={() => change({ kind })} />
              <Drawing kind={kind} round={isOn({ ...bar, kind }, "round")} />
              {BAR_KINDS[kind]}
            </label>
          ))}
        </div>
        {OPTIONS.map(([option, label]) => (
          <label key={option} className="switch-row">
            {label}
            <input type="checkbox" role="switch" className="switch" checked={isOn(bar, option)} disabled={!hasOption(bar.kind, option)} onChange={(e) => change({ [option]: e.target.checked })} />
          </label>
        ))}
      </Card>
      {error && <Notice tone="error">{error}</Notice>}
    </div>
  );
}
