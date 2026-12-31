"use client";

import type { ReactNode, RefObject } from "react";
import { flushSync } from "react-dom";
import { calm } from "./calm";
import { byKeys } from "./focus";
import { Icon, ICON } from "./Icon";
import { say } from "./say";
import { RemoveTool, Tool } from "./Tools";
import { Card, Facts } from "./ui";

/** What the editors of pages are made of: rows that are on a page or could be, and slide from one card into another. Each has `data-section` with its id. */

const SLIDE_MS = 340;

/** Makes a change and has everything in `box` slide to its new place. The one at `moved` goes over the others. */
export function slide(box: RefObject<HTMLElement | null>, change: () => void, moved?: string): void {
  const rows = () => new Map([...box.current!.querySelectorAll<HTMLElement>("[data-section]")].map((r) => [r.dataset.section!, r]));
  const before = new Map([...rows()].map(([id, r]) => [id, r.getBoundingClientRect().top]));
  flushSync(change);
  const after = rows();
  if (moved && byKeys()) after.get(moved)?.querySelector<HTMLElement>("button")?.focus({ preventScroll: true });
  if (calm()) return;
  for (const [id, row] of after) {
    const by = (before.get(id) ?? Infinity) - row.getBoundingClientRect().top;
    if (!Number.isFinite(by) || Math.abs(by) < 1) continue;
    row.toggleAttribute("data-moving", id === moved);
    const sliding = row.animate({ transform: [`translateY(${by}px)`, "none"] }, { duration: SLIDE_MS, easing: "cubic-bezier(.3, 1.15, .5, 1)" });
    sliding.onfinish = sliding.oncancel = () => row.toggleAttribute("data-moving", false);
  }
}

let tapped = -Infinity;
/** Takes something off the page, or puts it on. A second tap while the rows slide would land on whatever came under the finger, and undo the first or take the next one along. */
export const Put = ({ is, name, onClick }: { is: "on" | "off"; name: string; onClick: () => void }) => (
  <button type="button" className="put" data-is={is} aria-label={`${is === "on" ? "Remove" : "Add"} ${name}`} title={is === "on" ? "Remove" : "Add"} onClick={(e) => { if (e.timeStamp - tapped < SLIDE_MS) return; tapped = e.timeStamp; onClick(); }}>
    <span><Icon d={is === "on" ? ICON.minus : ICON.plus} size={14} weight={3.4} /></span>
  </button>
);

/** Beside the title of a page that can be arranged. */
export const EditTool = ({ what, editing, onChange }: { what: "sections" | "groups"; editing: boolean; onChange: (editing: boolean) => void }) => (
  <span className="tools title-tools"><Tool name={editing ? "Done" : `Edit ${what}`} icon={editing ? ICON.check : ICON.edit} aria-pressed={editing} onClick={() => onChange(!editing)} /></span>
);

/** Puts back what a page starts with. */
export const Reset = ({ onReset }: { onReset: () => void }) => <RemoveTool verb="Reset" icon={ICON.again} onRemove={() => { onReset(); say("Reset"); }} />;

export type Spare = { id: string; name: string; about: ReactNode; onAdd: () => void };

/** What could be on the page. Without an id, one is made new each time it is added. */
export const Spares = ({ title, of }: { title: string; of: (Omit<Spare, "id"> & { id?: string })[] }) => of.length > 0 && (
  <Card title={title}>
    <ul className="rows sorted">
      {of.map(({ id, name, about, onAdd }) => <li key={id ?? "new"}><div className="sorted-row" data-section={id}><Put is="off" name={name} onClick={onAdd} /><Facts name={name} facts={about} /></div></li>)}
    </ul>
  </Card>
);
