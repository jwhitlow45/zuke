"use client";

import { useRef, type ReactNode } from "react";
import { BAR_KINDS, hasOption, isOn, MARKS, PLACES, placeOf, STARTS, TAB_IDS, TAB_NAMES, withTab, type Bar, type BarKind, type BarMark, type BarPlace, type BarSwitch, type ChosenBar } from "@/lib/bar";
import { api } from "../api";
import { Segmented } from "../Choice";
import { Icon, ICON } from "../Icon";
import { barLook, barStyle, TabFace, tabLook, useTabIcons } from "../Nav";
import { Reorder } from "../Reorder";
import { useBar, useSwaps } from "../TabBar";
import { Card, Notice } from "../ui";
import { useSaver } from "../useSaver";
import { countAgain, useToday } from "../waiting";

/** What Zuke opens with, and under it the bar of a phone, whose tabs are pulled to their places in a small copy of it. */

/** The last is what a picture and one word leave out, for those who hear it. */
const LOOKS: [BarSwitch, string, string, string][] = [
  ["labels", ICON.named, "Labels", "Show labels"], ["round", ICON.rounded, "Round", "Round start page"], ["highlight", ICON.sparkle, "Highlight", "Highlight start page"],
  ["colored", ICON.color, "Colored", "Colored"], ["hides", ICON.sink, "Auto-hide", "Auto-hide while scrolling"], ["level", ICON.level, "Fill level", "Fill level of Today"],
  ["due", ICON.tally, "Due count", "Due count on Cards"], ["menus", ICON.hold, "Hold menu", "Menu of a tab that is held"],
];

const small = (drawn: ReactNode) => <svg width="30" height="20" viewBox="0 0 30 20" fill="currentColor" aria-hidden>{drawn}</svg>;
const MARK_LOOKS: Record<BarMark, ReactNode> = {
  filled: small(<path fillRule="evenodd" d="M8 3h14a7 7 0 0 1 0 14H8A7 7 0 0 1 8 3zM15 7.2a2.8 2.8 0 1 0 0 5.6 2.8 2.8 0 0 0 0-5.6z" />),
  tinted: small(<><rect x="1" y="3" width="28" height="14" rx="7" opacity=".3" /><circle cx="15" cy="10" r="2.8" /></>),
  line: small(<><rect x="6" y="1" width="18" height="3" rx="1.5" /><circle cx="15" cy="11.5" r="2.8" /></>),
};
const at = (x: number, width: number) => small(<><rect x="1" y="1" width="28" height="18" rx="4" fill="none" stroke="currentColor" strokeWidth="1.6" opacity=".45" /><rect x={x} y="11" width={width} height="5" rx="2.5" /></>);
const PLACE_LOOKS: Record<BarPlace, ReactNode> = { wide: at(4, 22), left: at(4, 11), middle: at(9.5, 11), right: at(15, 11) };
const from = <T extends string>(names: Record<T, string>, looks: Record<T, ReactNode>) => (Object.keys(names) as T[]).map((value) => ({ value, label: <>{looks[value]}<span className="sr-only">{names[value]}</span></> }));

const Drawing = ({ kind, bar }: { kind: BarKind; bar: Bar }) => (
  <span className="theme-look bar-look" data-kind={kind} data-round={isOn({ ...bar, kind }, "round") || undefined} data-colored={bar.colored || undefined} aria-hidden>
    <i /><i /><i />
    <span>{[0, 1, 2, 3, 4].map((n) => <b key={n} />)}</span>
  </span>
);

export function StartAndBar() {
  const { bar, show } = useBar(), today = useToday(), icons = useTabIcons(isOn(bar, "level") ? today : null);
  // Everything chosen since the last answer goes along, as only the newest request is sent.
  const unsent = useRef<ChosenBar>({});
  const { save, error } = useSaver(async () => {
    const sent = unsent.current;
    await api("settings", { body: { bar: sent } });
    if (unsent.current === sent) unsent.current = {};
    if (sent.order || sent.level || sent.due) countAgain();
  }, 250);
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
        <Segmented fill label="Opens with" value={bar.start} onChange={(start) => change({ start })} options={STARTS.map((id) => ({ value: id, disabled: !bar.order.includes(id), label: <span className="with-icon">{icons[id]}{TAB_NAMES[id]}</span> }))} />
      </Card>
      <Card style={{ paddingBottom: 10 }}>
        <h2 className="named">Bottom bar<span className="on-wide"> on phones</span><span>Drag to{"\u00a0"}reorder</span></h2>
        <Reorder
          box={sample} items={bar.order} idOf={(id) => id} nameOf={(id) => TAB_NAMES[id]} className="tabbar sample" look={barLook(bar)} lookStyle={barStyle(bar)}
          onOrder={(order) => { placed.current = true; change({ order }); }}
          across={(id) => ({
            className: "nav-link tab", "data-on": id === "settings" || undefined, ...tabLook(bar, id), children: <TabFace icon={icons[id]} name={TAB_NAMES[id]} />,
          } as object)}
        />
        <div className="looks" role="group" aria-label="Tabs">
          {TAB_IDS.map((id) => {
            const order = withTab(bar, id);
            return (
              <label key={id} className="vessel">
                <input type="checkbox" className="sr-only" checked={bar.order.includes(id)} disabled={!order} onChange={() => order && change({ order })} />
                {icons[id]}
                {TAB_NAMES[id]}
              </label>
            );
          })}
        </div>
      </Card>
      <Card style={{ paddingBottom: 10 }}>
        <h2 className="named">Look</h2>
        <div className="themes bars" role="radiogroup" aria-label="Kind of bar">
          {(Object.keys(BAR_KINDS) as BarKind[]).map((kind) => (
            <label key={kind} className="theme">
              <input type="radio" name="bar-kind" className="sr-only" checked={bar.kind === kind} onChange={() => change({ kind })} />
              <Drawing kind={kind} bar={bar} />
              {BAR_KINDS[kind]}
            </label>
          ))}
        </div>
        <div className="looks">
          {LOOKS.map(([option, icon, label, said]) => (
            <label key={option} className="vessel">
              <input type="checkbox" role="switch" className="sr-only" aria-label={said} checked={isOn(bar, option)} disabled={!hasOption(bar, option)} onChange={(e) => change({ [option]: e.target.checked })} />
              <Icon d={icon} size={24} />
              {label}
            </label>
          ))}
        </div>
        <div className="switch-row look-row">
          <Icon d={ICON.here} size={20} />
          Open{"\u00a0"}page
          <Segmented label="Open page" value={bar.mark} onChange={(mark: BarMark) => change({ mark })} options={from(MARKS, MARK_LOOKS)} />
        </div>
        <div className="switch-row look-row" inert={!hasOption(bar, "place")}>
          <Icon d={ICON.sideways} size={20} />
          Position
          <Segmented label="Position" value={placeOf(bar)} onChange={(place: BarPlace) => change({ place })} options={from(PLACES, PLACE_LOOKS)} />
        </div>
        <label className="switch-row look-row">
          <Icon d={ICON.clear} size={20} />
          Transparency
          <input type="range" min={0} max={100} step={5} value={bar.clear} aria-valuetext={`${bar.clear}%`} onChange={(e) => change({ clear: Number(e.target.value) })} />
        </label>
      </Card>
      {error && <Notice tone="error">{error}</Notice>}
    </div>
  );
}
