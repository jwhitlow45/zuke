"use client";

import { BottomSheet } from "./BottomSheet";
import { isApple } from "./useLockedSound";

/** What each key does. Left out where they do nothing are the ones that go from line to line, the one for where the transcript is, and those that need the video itself while somebody only listens, and those for text in the picture where Zuke cannot read it. */
export function KeyList({ lines, picture, reads, views, onClose }: { lines: boolean; picture: boolean; reads?: "picture" | "screenshot"; views: boolean; onClose: () => void }) {
  const rows: [string, ...string[]][] = [
    ["Play or\u00a0pause", "Space", "K"],
    ["5\u00a0seconds back or\u00a0ahead", "\u2190", "\u2192"],
    ["10\u00a0seconds back or\u00a0ahead", "J", "L"],
    ...(lines ? ([["Line before", "A"], ["Same line again", "S"], ["Next line", "D"]] satisfies [string, string][]) : []),
    ["0% to 90% of the\u00a0video", "0\u00a0to\u00a09"],
    ["Slower or\u00a0faster", "<", ">"],
    ...(picture ? ([["Sound on or\u00a0off", "M"], ["Subtitles on or\u00a0off", "C"]] satisfies [string, string][]) : []),
    ...(reads === "picture" ? ([["Read text in the\u00a0video", "R"]] satisfies [string, string][]) : []),
    ...(reads === "screenshot" ? ([["Read text from a\u00a0screenshot", isApple() ? "\u2318\u00a0V" : "Ctrl\u00a0V"]] satisfies [string, string][]) : []),
    ...(views ? ([["Transcript beside or below", "T"]] satisfies [string, string][]) : []),
    ...(picture ? ([["Full screen", "F"]] satisfies [string, string][]) : []),
    [reads ? "Close a word, then the\u00a0text, then leave full\u00a0screen" : "Close a word, then leave full\u00a0screen", "Esc"],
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
