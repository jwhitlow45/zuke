"use client";

import { BottomSheet } from "./BottomSheet";

/** What each key does. The ones left out where they do nothing are those that go from line to line. */
export function KeyList({ lines, onClose }: { lines: boolean; onClose: () => void }) {
  const rows: [string, ...string[]][] = [
    ["Play or\u00a0pause", "Space", "K"],
    ["5\u00a0seconds back or\u00a0ahead", "\u2190", "\u2192"],
    ["10\u00a0seconds back or\u00a0ahead", "J", "L"],
    ...(lines ? ([["Line before", "A"], ["Same line again", "S"], ["Next line", "D"]] satisfies [string, string][]) : []),
    ["0% to 90% of the\u00a0video", "0\u00a0to\u00a09"],
    ["Slower or\u00a0faster", "<", ">"],
    ["Sound on or\u00a0off", "M"],
    ["Subtitles on or\u00a0off", "C"],
    ["Full screen", "F"],
    ["Previous or next\u00a0video", "Shift\u00a0P", "Shift\u00a0N"],
    ["These\u00a0keys", "?"],
  ];
  return (
    <BottomSheet label="Keys" modal onClose={onClose}>
      <h2 tabIndex={-1} ref={(el) => el?.setAttribute("autofocus", "")} className="sheet-title">Keys</h2>
      <dl className="keys">{rows.map(([what, ...keys]) => <div key={what}><dt>{what}</dt><dd>{keys.map((k) => <kbd key={k}>{k}</kbd>)}</dd></div>)}</dl>
    </BottomSheet>
  );
}
