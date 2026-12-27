"use client";

import { useRef } from "react";
import { flushSync } from "react-dom";
import { USUAL, type Section, type SectionId } from "@/lib/sections";
import { C } from "@/lib/theme";
import { calm } from "../calm";
import { byKeys } from "../focus";
import { Icon, ICON } from "../Icon";
import { Reorder } from "../Reorder";
import { say } from "../say";
import { Action } from "../Tools";
import { Card, Facts } from "../ui";

/** Puts the Library page together: what is on it, in order, and under that what could be. */

const SLIDE_MS = 340;

export function LibraryEdit({ order, sections, onOrder }: { order: SectionId[]; sections: Section[]; /** Null puts back what the page starts with. */ onOrder: (order: SectionId[] | null) => void }) {
  const box = useRef<HTMLDivElement>(null);
  const on = order.flatMap((id) => sections.find((s) => s.id === id) ?? []), off = sections.filter((s) => !order.includes(s.id));
  const usual = on.map((s) => s.id).join() === USUAL.filter((id) => sections.some((s) => s.id === id)).join();
  const lists = off.filter((s) => s.id.startsWith("playlist:")), others = off.filter((s) => !lists.includes(s));

  /** Everything slides to its new place, also from one card into another. */
  const change = (next: SectionId[] | null, moved?: Section) => {
    const rows = () => new Map([...box.current!.querySelectorAll<HTMLElement>("[data-section]")].map((r) => [r.dataset.section!, r]));
    const before = new Map([...rows()].map(([id, r]) => [id, r.getBoundingClientRect().top]));
    flushSync(() => onOrder(next));
    const after = rows();
    if (moved && byKeys()) after.get(moved.id)?.querySelector<HTMLElement>("button")?.focus({ preventScroll: true });
    if (calm()) return;
    for (const [id, row] of after) {
      const by = (before.get(id) ?? Infinity) - row.getBoundingClientRect().top;
      if (!Number.isFinite(by) || Math.abs(by) < 1) continue;
      row.toggleAttribute("data-moving", id === moved?.id);
      const slide = row.animate({ transform: [`translateY(${by}px)`, "none"] }, { duration: SLIDE_MS, easing: "cubic-bezier(.3, 1.15, .5, 1)" });
      slide.onfinish = slide.oncancel = () => row.toggleAttribute("data-moving", false);
    }
  };
  const add = (s: Section) => { change([...on.map((o) => o.id), s.id], s); say(`${s.name} added`); };
  const remove = (s: Section) => { change(on.filter((o) => o !== s).map((o) => o.id), s); say(`${s.name} removed`); };

  const put = (s: Section, is: "on" | "off") => (
    <button type="button" className="put" data-is={is} aria-label={`${is === "on" ? "Remove" : "Add"} ${s.name}`} title={is === "on" ? "Remove" : "Add"} onClick={() => (is === "on" ? remove(s) : add(s))}>
      <span><Icon d={is === "on" ? ICON.minus : ICON.plus} size={14} weight={3.4} /></span>
    </button>
  );
  const rest = (title: string, of: Section[]) => of.length > 0 && (
    <Card title={title}>
      <ul className="rows sorted">
        {of.map((s) => <li key={s.id}><div className="sorted-row" data-section={s.id}>{put(s, "off")}<Facts name={s.name} facts={s.about} /></div></li>)}
      </ul>
    </Card>
  );
  return (
    <div ref={box} className="columns sections-edit">
      <Card title="On this page" aside={!usual && <Action onClick={() => { change(null); say("Reset"); }}>Reset</Action>}>
        {on.length > 0 ? (
          <Reorder items={on} idOf={(s) => s.id} nameOf={(s) => s.name} className="rows sorted" onOrder={(all) => onOrder(all.map((s) => s.id))}>
            {(s, handle) => <div className="sorted-row" data-section={s.id}>{put(s, "on")}<Facts name={s.name} facts={s.about} />{handle}</div>}
          </Reorder>
        ) : <p style={{ color: C.muted }}>Only the search</p>}
      </Card>
      {rest("More sections", others)}
      {rest("Playlists", lists)}
    </div>
  );
}
