"use client";

import { useRef } from "react";
import type { Section } from "@/lib/sections";
import { C } from "@/lib/theme";
import { Put, slide, Spares } from "./arranging";
import { Reorder } from "./Reorder";
import { say } from "./say";
import { Action } from "./Tools";
import { Card, Facts } from "./ui";

/** Puts a page together: what is on it, in order, and under that what could be. */

type Props<Id extends string> = {
  order: Id[]; sections: Section<Id>[]; usual: readonly Id[];
  /** Said when nothing is on the page. */
  empty: string;
  /** Those people made themselves have a card of their own under this title. */
  own?: { title: string; of: string };
  /** One that is made new each time it is added. */
  make?: { name: string; about: string; onMake: () => void };
  /** Null puts back what the page starts with. */
  onOrder: (order: Id[] | null) => void;
};

export function SectionsEdit<Id extends string>({ order, sections, usual, empty, own, make, onOrder }: Props<Id>) {
  const box = useRef<HTMLDivElement>(null);
  const on = order.flatMap((id) => sections.find((s) => s.id === id) ?? []), off = sections.filter((s) => !order.includes(s.id));
  const isUsual = on.map((s) => s.id).join() === usual.filter((id) => sections.some((s) => s.id === id)).join();
  const theirs = off.filter((s) => own && s.id.startsWith(own.of)), others = off.filter((s) => !theirs.includes(s));

  const change = (next: Id[] | null, moved?: Id) => slide(box, () => onOrder(next), moved);
  const add = (s: Section<Id>) => { change([...on.map((o) => o.id), s.id], s.id); say(`${s.name} added`); };
  const remove = (s: Section<Id>) => { change(on.filter((o) => o !== s).map((o) => o.id), s.id); say(`${s.name} removed`); };
  const spare = (s: Section<Id>) => ({ ...s, onAdd: () => add(s) });
  return (
    <div ref={box} className="columns sections-edit">
      <Card title="On this page" aside={!isUsual && <Action onClick={() => { change(null); say("Reset"); }}>Reset</Action>}>
        {on.length > 0 ? (
          <Reorder items={on} idOf={(s) => s.id} nameOf={(s) => s.name} className="rows sorted" onOrder={(all) => onOrder(all.map((s) => s.id))}>
            {(s, handle) => <div className="sorted-row" data-section={s.id}><Put is="on" name={s.name} onClick={() => remove(s)} /><Facts name={s.name} facts={s.about} />{handle}</div>}
          </Reorder>
        ) : <p style={{ color: C.muted }}>{empty}</p>}
      </Card>
      <Spares title="More sections" of={[...(make ? [{ name: make.name, about: make.about, onAdd: make.onMake }] : []), ...others.map(spare)]} />
      {own && <Spares title={own.title} of={theirs.map(spare)} />}
    </div>
  );
}
