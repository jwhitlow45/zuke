"use client";

import { useRef } from "react";
import { BAR_KINDS, inMiddle, STARTS, TAB_NAMES, type Bar, type BarKind, type ChosenBar } from "@/lib/bar";
import { api } from "../api";
import { Segmented } from "../Choice";
import { hasRound, useTabIcons } from "../Nav";
import { Reorder } from "../Reorder";
import { useBar, useSwaps } from "../TabBar";
import { Card, Notice } from "../ui";
import { useSaver } from "../useSaver";

/** What Zuke opens with, and under it the bar of a phone, whose tabs are pulled to their places in a small copy of it. */

const Drawing = ({ kind }: { kind: BarKind }) => (
  <span className="theme-look bar-look" data-kind={kind} aria-hidden>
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
        <Segmented fill label="Opens with" value={bar.start} onChange={(start) => change({ start, order: inMiddle(bar.order, start) })} options={STARTS.map((id) => ({ value: id, label: TAB_NAMES[id] }))} />
      </Card>
      <Card style={{ paddingBottom: 10 }}>
        <h2 className="named">Bottom bar<span className="on-wide"> on phones</span><span>Drag to{"\u00a0"}reorder</span></h2>
        <Reorder
          box={sample} items={bar.order} idOf={(id) => id} nameOf={(id) => TAB_NAMES[id]} className="tabbar sample" kind={bar.kind}
          onOrder={(order) => { placed.current = true; change({ order }); }}
          across={(id) => ({
            className: "nav-link tab", "data-on": id === bar.start || undefined, "data-primary": (id === bar.start && hasRound(bar.kind)) || undefined,
            children: <><span className="tab-icon">{icons[id]}</span><span className="tab-name">{TAB_NAMES[id]}</span></>,
          } as object)}
        />
        <div className="themes bars" role="radiogroup" aria-label="Kind of bar">
          {(Object.keys(BAR_KINDS) as BarKind[]).map((kind) => (
            <label key={kind} className="theme">
              <input type="radio" name="bar-kind" className="sr-only" checked={bar.kind === kind} onChange={() => change({ kind })} />
              <Drawing kind={kind} />
              {BAR_KINDS[kind]}
            </label>
          ))}
        </div>
      </Card>
      {error && <Notice tone="error">{error}</Notice>}
    </div>
  );
}
