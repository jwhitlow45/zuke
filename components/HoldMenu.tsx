"use client";

import { useRouter } from "next/navigation";
import { useEffect, useImperativeHandle, useRef, useState, type KeyboardEvent, type Ref } from "react";
import { duration, plural } from "@/lib/format";
import { canBeWatched, optionsFor, WIDTH, type Holdable, type Option } from "@/lib/holdMenu";
import { addressOf, partsOf, showItem } from "@/lib/items";
import type { About, Logged, Marked, Undone } from "@/lib/marks";
import { api } from "./api";
import { Icon, ICON } from "./Icon";
import { libraryChanged } from "./libraryTurn";
import { forgetPlaces, placeIn, placeKey, putPlacesBack } from "./places";
import { rove } from "./rove";
import { tellThat } from "./Told";

/** What can be done with a video without opening it. It comes up while the video is held, and a finger can slide on to an option and let go, or tap it after. */

/** Whether a mark on a server is about the person here, by connection, as it said the last time. */
const theirs = new Map<string, boolean>();
function mayMark(item: string, about: About | null): boolean {
  const { connection } = partsOf(item);
  if (!connection) return true;
  if (about) theirs.set(connection, about.watched !== null);
  return theirs.get(connection) ?? false;
}

const isSeries = (of: Holdable) => of.item.startsWith("show:");

const failed = (err: unknown) => tellThat({ text: (err as Error).message, failed: true });

/** After this a tap would look as if it did nothing. A long series takes a while. */
const SLOW = 1000;
async function saying<T>(text: string, answer: Promise<T>): Promise<T> {
  const slow = setTimeout(() => tellThat({ text, waits: true }), SLOW);
  try { return await answer; } finally { clearTimeout(slow); }
}

/** Tells the server, and then whoever looks. */
function useChoices(of: Holdable, href: string) {
  const router = useRouter();
  const changed = () => { libraryChanged(); router.refresh(); };
  const mark = async (watched: boolean, earlier = false) => {
    try {
      const { undo, items, server, failed: missed, why } = await saying("Marking\u2026", api<Marked>("library/watched", { body: { item: of.item, watched, earlier } }));
      const places = forgetPlaces(items.map(placeKey)), many = items.length > 1 || earlier || isSeries(of);
      const text = `${many ? `${plural(items.length, "episode")} marked` : "Marked"} as ${watched ? "watched" : "not\u00a0watched"}${server ? ` in\u00a0${server}` : ""}.${missed ? ` ${missed} could not be marked. ${why}` : ""}`;
      const takeBack = async () => {
        try {
          const { items: back, lost, since, failed: left, why } = await saying("Undoing\u2026", api<Undone>("library/watched", { body: { undo } }));
          putPlacesBack(places, back.map(placeKey));
          tellThat(
            left ? { text: `${left} could not be changed back. ${why}${lost ? ` ${lost} lost the place where you\u00a0stopped.` : ""}`, failed: true, undo: takeBack }
            : lost ? { text: "Undone, but not where you\u00a0stopped.", failed: true }
            : back.length && !since ? null
            : { text: why ?? (back.length ? `Undone. ${since} changed since and stayed as they\u00a0are.` : "Not undone. It changed\u00a0since."), failed: true },
          );
        } catch (err) { tellThat({ text: (err as Error).message, failed: true, undo: takeBack }); }
        changed();
      };
      tellThat({ text, failed: missed > 0, undo: undo === null ? undefined : takeBack });
    } catch (err) { failed(err); }
    // Also after a failure, since an answer that got lost says nothing about what was done.
    changed();
  };
  const log = async () => {
    try {
      const { id, seconds, reason, waits } = await api<Logged>("library/log", { body: { item: of.item } });
      if (!id) return tellThat({ text: `Not logged. ${reason ?? ""}`, failed: true });
      tellThat({
        text: waits ? "Logged. Choose its language in\u00a0Review." : `Logged ${duration(seconds)}.`,
        undo: () => api(`entries/${id}`, { method: "DELETE" }).then(() => { tellThat(null); changed(); }, failed),
      });
      changed();
    } catch (err) { failed(err); }
  };
  const remove = () => api("library/remove", { body: { item: of.item } }).then(() => { tellThat({ text: "Removed from Continue\u00a0watching." }); changed(); }, failed);
  const save = (on: boolean) => (on ? api("saved", { body: { item: of.item, title: of.title, by: of.by, seconds: of.seconds } }) : api(`saved/${encodeURIComponent(of.item)}`, { method: "DELETE" }))
    .then(() => { tellThat({ text: on ? "Saved." : "Removed from\u00a0Saved." }); changed(); }, failed);
  return { mark, log, remove, save, startOver: () => { of.onOpen?.(); router.push(`${href}&t=0`); }, open: (to: string) => router.push(to) };
}

export function HoldMenu({ ref, of, about, href, byKey, onPlaylist, onClose }: {
  /** For whoever places it. It cannot be seen until then. */
  ref: Ref<HTMLDivElement>;
  of: Holdable; about: About | null; href: string; byKey: boolean; onPlaylist: () => void; onClose: () => void;
}) {
  const box = useRef<HTMLDivElement>(null), choices = useChoices(of, href);
  useImperativeHandle(ref, () => box.current!);
  // As it was when it came up. What the server says later only lights a button.
  const [options] = useState(() => optionsFor(of, about, placeIn(placeKey(of.item))?.position ?? 0)), [withWatched] = useState(canBeWatched(of.item) && mayMark(of.item, about));
  const watched = about ? about.watched === true : !isSeries(of) && of.watched === true, saved = about?.saved ?? false;
  useEffect(() => { (byKey ? box.current!.querySelector<HTMLElement>("button:not(:disabled)") : box.current)?.focus({ preventScroll: true }); }, [byKey]);
  const key = (e: KeyboardEvent<HTMLElement>) => {
    if (e.key === "Escape" || e.key === "Tab") { e.preventDefault(); e.stopPropagation(); return onClose(); }
    // Nothing is chosen yet after a finger opened it.
    if (e.target === box.current && e.key.startsWith("Arrow")) { e.preventDefault(); return box.current.querySelector<HTMLElement>("button:not(:disabled)")?.focus(); }
    rove(e);
  };
  const pick = (work: () => unknown) => () => { onClose(); void work(); };
  const main = (name: string, icon: string, on: boolean | null, work: () => unknown, waits = false) => (
    <button type="button" role={on === null ? "menuitem" : "menuitemcheckbox"} aria-checked={on ?? undefined} tabIndex={-1} disabled={waits} onClick={pick(work)}><Icon d={icon} size={22} weight={1.9} />{name}</button>
  );
  const { site } = about ?? {}, { connection } = partsOf(of.item), show = about?.show ?? of.show;
  /** One that leaves Zuke has an address, and every other one does something. */
  const rows: Record<Option, { icon: string; label: string; small?: string } & ({ work: () => unknown } | { href?: string })> = {
    earlier: { icon: ICON.upTo, label: "Mark earlier episodes too", small: `${about?.before} not watched\u00a0yet`, work: () => choices.mark(true, true) },
    over: { icon: ICON.again, label: "Start over", work: choices.startOver },
    log: { icon: ICON.timer, label: "Log it", small: `${duration(about?.seconds ?? of.seconds ?? 0)}, as of\u00a0now`, work: choices.log },
    episodes: { icon: ICON.contents, label: "All episodes", work: () => choices.open(addressOf(showItem(connection!, show!))!) },
    site: { icon: ICON.away, label: `Open ${site?.name === "YouTube" ? "on" : "in"} ${site?.name}`, href: site?.url },
    remove: { icon: ICON.takeOff, label: "Remove from this list", work: choices.remove },
  };
  const row = (o: Option) => {
    const { icon, label, small, ...does } = rows[o], name = <><Icon d={icon} size={20} weight={1.9} /><span className="tab-menu-name"><span className="one-line">{label}</span>{small && <small className="one-line">{small}</small>}</span></>;
    return "work" in does
      ? <button key={o} type="button" role="menuitem" tabIndex={-1} onClick={pick(does.work)}>{name}</button>
      : <a key={o} href={does.href} target="_blank" rel="noreferrer" role="menuitem" tabIndex={-1} onClick={onClose}>{name}</a>;
  };
  return (
    <div ref={box} className="tab-menu hold-menu" role="menu" aria-label={of.title} tabIndex={-1} onKeyDown={key} style={{ width: WIDTH, visibility: "hidden" }}>
      <div>
        {withWatched && main("Watched", ICON.watched, watched, () => choices.mark(!watched), isSeries(of) && !about)}
        {main(saved ? "Saved" : "Save", ICON.save, saved, () => choices.save(!saved))}
        {main("Playlist", ICON.addToList, null, onPlaylist)}
      </div>
      {options.map(row)}
    </div>
  );
}
