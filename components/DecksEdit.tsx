"use client";

import { useRef, type CSSProperties } from "react";
import { layoutOf, OFF, ownGroup, withDeck, within, withInner, without, withoutGroup, type Arranged, type DeckGroups, type Draft, type PlacedDeck, type ShownGroup } from "@/lib/deckGroups";
import type { StudyDeck } from "@/lib/sources/types";
import type { StudyRef } from "@/lib/study";
import { Put, slide, Spares } from "./arranging";
import { ICON } from "./Icon";
import { NameField } from "./NameField";
import { Reorder } from "./Reorder";
import { say } from "./say";
import { Action, Pick, RemoveTool } from "./Tools";
import { Card, Facts } from "./ui";

/** Puts Flashcards together: groups with their decks, what is off the page, and where new decks go. */

/** The groups and their decks are one list, so that a deck can be pulled from one group to another. Without `deck` it is the name of the group. */
type Row = { id: string; group: ShownGroup; deck?: PlacedDeck };
const STAYS_OFF = "Off the page";

export function DecksEdit({ arranged, layout, apps, decks, onChange }: { arranged: Arranged<StudyRef, StudyDeck>; layout: DeckGroups | null; apps: StudyRef[]; decks: Record<string, StudyDeck[] | undefined>; onChange: (layout: DeckGroups | null) => void }) {
  const box = useRef<HTMLDivElement>(null);
  const { groups, off } = arranged, fresh = layout?.fresh ?? {};
  const rows = groups.flatMap((group): Row[] => [{ id: group.id, group }, ...group.decks.map((deck) => ({ id: deck.ref, group, deck }))]);

  const save = (next: Draft, to = fresh) => onChange(layoutOf(layout, next, to, apps, decks));
  const change = (next: Draft, moved?: string) => slide(box, () => save(next), moved);
  const order = (all: Row[]) => {
    const next: Draft["groups"] = [];
    for (const { group, deck } of all) if (deck) next.at(-1)!.decks.push(deck); else next.push({ id: group.id, name: group.name, decks: [] });
    save({ groups: next, off });
  };
  /** A group goes between groups. A deck goes below the name of a group, and only among decks inside another one if it belongs there too. */
  const fits = ([first]: Row[], next: Row | undefined) => {
    if (!first!.deck) return !next?.deck;
    const around = next?.deck?.around, inside = around && rows.find((r) => r.id === around)?.deck;
    return next?.id !== rows[0]!.id && (!inside || within(first!.deck, inside));
  };
  const add = () => {
    const id = `made:${1 + Math.max(0, ...groups.map((g) => Number(/^made:(\d+)$/.exec(g.id)?.[1] ?? 0)))}`;
    change({ groups: [{ id, name: "New group", decks: [] }, ...groups], off }, id);
    say("Group added");
    box.current?.querySelector<HTMLInputElement>(`[data-section="${id}"] input`)?.select();
  };
  /** Not said where a group is called the same. */
  const appOf = ({ app }: PlacedDeck, group?: ShownGroup) => apps.length > 1 && app.name !== group?.name && app.name;
  return (
    <div ref={box} className="columns sections-edit">
      <Card title="On this page" aside={<span className="library-links"><Action icon={ICON.plus} onClick={add}>New group</Action>{layout && <Action onClick={() => { slide(box, () => onChange(null)); say("Reset"); }}>Reset</Action>}</span>}>
        <Reorder items={rows} idOf={(r) => r.id} nameOf={(r) => r.deck?.label ?? r.group.name} className="rows sorted deck-groups" along={({ group, deck }) => (deck ? withInner(group.decks, deck).length : group.decks.length + 1)} fits={fits} onOrder={order}>
          {({ group, deck }, handle) => (deck ? (
            <div className="sorted-row" data-section={deck.ref} style={{ "--level": deck.branch.depth } as CSSProperties}>
              <Put is="on" name={deck.label} onClick={() => { change(without(arranged, deck), deck.ref); say(`${deck.label} removed`); }} />
              <Facts name={deck.label} facts={appOf(deck, group)} />
              {handle}
            </div>
          ) : (
            <div className="sorted-row group-name" data-section={group.id}>
              <NameField label="Group name" max={60} name={group.name} onName={(name) => save({ groups: groups.map((g) => (g === group ? { ...g, name } : g)), off })} />
              {!group.app && <RemoveTool verb="Delete" of={group.name} onRemove={() => { change(withoutGroup(arranged, group, fresh)); say("Deleted"); }} />}
              {groups.length > 1 && handle}
            </div>
          ))}
        </Reorder>
      </Card>
      <Spares title="More decks" of={off.map((deck) => ({ id: deck.ref, name: deck.label, about: appOf(deck), onAdd: () => { change(withDeck(arranged, deck, fresh), deck.ref); say(`${deck.label} added`); } }))} />
      <Card title="Where new decks go">
        {apps.map((app) => {
          const wanted = fresh[app.id], to = wanted === OFF ? null : (groups.find((g) => g.id === wanted) ?? groups.find((g) => g.id === ownGroup(app.id))!);
          return (
            <Pick key={app.id} label={`From ${app.name}`} value={to?.name ?? STAYS_OFF}>
              <select aria-label={`New decks from ${app.name}`} value={to?.id ?? OFF} disabled={!decks[app.id]} onChange={(e) => save(arranged, { ...fresh, [app.id]: e.target.value })}>
                {groups.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
                <option value={OFF}>{STAYS_OFF}</option>
              </select>
            </Pick>
          );
        })}
      </Card>
    </div>
  );
}
