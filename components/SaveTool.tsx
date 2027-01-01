"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { plural } from "@/lib/format";
import type { whereIs } from "@/lib/playlists";
import { api } from "./api";
import { BottomSheet } from "./BottomSheet";
import { libraryChanged } from "./libraryTurn";
import { Icon, ICON } from "./Icon";
import { Small } from "./Pictures";
import { say } from "./say";
import { useScreen } from "./Screen";
import { Tool } from "./Tools";
import { Notice } from "./ui";
import { Unfold } from "./Unfold";
import { useInTurn } from "./useInTurn";

/**
 * Keeps a video, a show, or a playlist: on the Library page, or in a playlist of
 * one's own. One button and one menu for all of it, wherever a title is.
 */

/** `item` is how lib/blocks.ts names it, and `kept` whether it is anywhere yet. */
export type Keep = { item: string; title: string; by: string | null; seconds?: number | null; kept: boolean };
type Where = Awaited<ReturnType<typeof whereIs>>;

export function useKeeping(keep: Keep | undefined) {
  const item = keep?.item, first = keep?.kept ?? false;
  const [kept, setKept] = useState(first);
  useEffect(() => setKept(first), [item, first]);
  const [where, setWhere] = useState<Where | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** Before the menu opens, so that it comes up complete. */
  const look = useCallback(async () => {
    setError(null);
    await api<Where>(`playlists/with?item=${encodeURIComponent(item ?? "")}`).then(setWhere, (err: Error) => { setWhere(null); setError(err.message); });
  }, [item]);
  const change = useCallback((now: Where) => { setWhere(now); setKept(now.saved || now.playlists.some((p) => p.has)); }, []);
  return { kept, where, error, setError, look, change };
}

/** Long enough to see the check appear. */
const SEEN = 420;

/** What the menu says. */
export function SaveSheet({ keep: { item, title, by, seconds }, keeping: { where, error, setError, change }, leave }: { keep: Keep; keeping: ReturnType<typeof useKeeping>; leave: () => void }) {
  const router = useRouter();
  const [naming, setNaming] = useState(false);
  const [name, setName] = useState("");
  const field = useRef<HTMLInputElement>(null);
  useEffect(() => { if (naming) field.current?.focus(); }, [naming]);
  const inTurn = useInTurn();
  if (!where) return error ? <Notice tone="error">{error}</Notice> : null;
  const what = { item, title, by, seconds };
  const send = async (now: Where, work: () => Promise<unknown>, said: string) => {
    setError(null);
    change(now);
    try {
      await inTurn(work);
      say(said);
      libraryChanged();
      router.refresh();
      setTimeout(leave, SEEN);
    } catch (err) {
      change(where);
      setError((err as Error).message);
    }
  };
  const toggleSaved = () => void send({ ...where, saved: !where.saved }, () => (where.saved ? api(`saved/${encodeURIComponent(item)}`, { method: "DELETE" }) : api("saved", { body: what })), where.saved ? "Removed" : "Saved");
  const toggle = (list: Where["playlists"][number]) => void send(
    { ...where, playlists: where.playlists.map((p) => (p.id === list.id ? { ...p, has: !p.has } : p)) },
    () => (list.has ? api(`playlists/${list.id}/${encodeURIComponent(item)}`, { method: "DELETE" }) : api(`playlists/${list.id}`, { body: what })), list.has ? `Removed from ${list.name}` : `Added to ${list.name}`,
  );
  const create = (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return field.current?.focus();
    void send({ ...where, playlists: [{ id: "new", name: name.trim(), count: 1, first: item, has: true }, ...where.playlists] }, () => api("playlists", { body: { ...what, name } }), `Added to ${name.trim()}`).then(() => setNaming(false));
  };
  return (
    <div className="keep-list">
      {error && <Notice tone="error">{error}</Notice>}
      <button type="button" className="tap-row" role="menuitemcheckbox" aria-checked={where.saved} onClick={toggleSaved}>
        <span className="keep-mark"><Icon d={ICON.save} size={19} /></span><span className="one-line">Saved</span><Check on={where.saved} />
      </button>
      {where.playlists.map((p) => (
        <button key={p.id} type="button" className="tap-row" role="menuitemcheckbox" aria-checked={p.has} onClick={() => toggle(p)}>
          <Small of={p.first} /><span className="facts"><span className="one-line">{p.name}</span><small>{plural(p.count, "video")}</small></span><Check on={p.has} />
        </button>
      ))}
      <button type="button" className="tap-row" aria-expanded={naming} onClick={() => setNaming(!naming)}>
        <span className="keep-mark"><Icon d={ICON.plus} size={19} /></span><span>New playlist</span>
      </button>
      <Unfold open={naming}><NameForm ref={field} name={name} onName={setName} onSubmit={create} /></Unfold>
    </div>
  );
}

const Check = ({ on }: { on: boolean }) => <span className="keep-check" data-on={on || undefined}>{on && <Icon d={ICON.check} size={19} weight={2.6} />}</span>;

export function NameForm({ ref, name, onName, onSubmit, busy }: { ref?: React.Ref<HTMLInputElement>; name: string; onName: (name: string) => void; onSubmit: (e: FormEvent) => void; busy?: boolean }) {
  return (
    <form className="name-form" onSubmit={onSubmit}>
      <input ref={ref} className="field" aria-label="Playlist name" placeholder="Playlist name" maxLength={100} autoComplete="off" enterKeyHint="done" value={name} onChange={(e) => onName(e.target.value)} />
      <button className="button primary" disabled={busy}>Create</button>
    </form>
  );
}

const Mark = ({ kept, open, onClick }: { kept: boolean; open: boolean; onClick: () => void }) =>
  <Tool name={kept ? "Saved" : "Save"} icon={ICON.save} size={22} weight={2} className="keep-button" data-kept={kept || undefined} aria-expanded={open} aria-haspopup="menu" onClick={onClick} />;

/** Beside the title of an open video. Its menu comes up under the video, where nothing covers that. */
export function SaveVideo() {
  const keeping = useScreen()?.keeping;
  return keeping ? <Mark {...keeping} onClick={keeping.toggle} /> : null;
}

const OverPage = ({ onClose, ...of }: { keep: Keep; keeping: ReturnType<typeof useKeeping>; onClose: () => void }) => <BottomSheet modal label="Save" onClose={onClose}>{(leave) => <SaveSheet {...of} leave={leave} />}</BottomSheet>;

/** The same menu over the page, for something that has no button for it in view. */
export function KeepIn({ keep: what, onClose }: { keep: Omit<Keep, "kept">; onClose: () => void }) {
  const keep = { ...what, kept: false }, keeping = useKeeping(keep), { look } = keeping, [open, setOpen] = useState(false);
  useEffect(() => { void look().then(() => setOpen(true)); }, [look]);
  return open && <OverPage keep={keep} keeping={keeping} onClose={onClose} />;
}

/** Everywhere else, with a menu over the page. */
export function SaveTool(keep: Keep) {
  const keeping = useKeeping(keep);
  const [open, setOpen] = useState(false);
  return (
    <>
      <Mark kept={keeping.kept} open={open} onClick={() => void keeping.look().then(() => setOpen(true))} />
      {open && <OverPage keep={keep} keeping={keeping} onClose={() => setOpen(false)} />}
    </>
  );
}
