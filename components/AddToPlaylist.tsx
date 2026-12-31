"use client";

import { useEffect, useRef, useState } from "react";
import type { Block } from "@/lib/blocks";
import { duration } from "@/lib/format";
import { holdsOthers } from "@/lib/items";
import type { Found, FoundGroup, Part } from "@/lib/playlists";
import { api } from "./api";
import { Icon, ICON } from "./Icon";
import { Filling, Quiet, Soon } from "./Lively";
import { Count, Shot } from "./Pictures";
import { say } from "./say";
import { Card, Notice, RowMark } from "./ui";
import { More, Unfold } from "./Unfold";
import { useInTurn } from "./useInTurn";

/** Finds videos, shows, and playlists to put in a playlist, and takes them out again. */

const TYPED_MS = 350;
const AT_FIRST = 6;

type In = "itself" | "block" | null;
type Same = { within: (item: string) => In; onToggle: (item: Found) => void };

const Mark = ({ is }: { is: In }) => <span className="found-mark" data-on={is ?? undefined}><Icon key={String(is !== null)} d={is ? ICON.check : ICON.plus} size={20} weight={is ? 2.6 : undefined} /></span>;

function Row({ found, within, onToggle }: { found: Found } & Same) {
  const [open, setOpen] = useState(false);
  const is = within(found.item), several = holdsOthers(found.item);
  // A server that did not say how many has them counted when it is opened.
  const facts = [found.by, several ? null : found.seconds ? duration(found.seconds) : null].filter(Boolean).join(", ");
  const what = (
    <>
      <span className="picture small"><Shot of={found.first ?? (several ? null : found.item)} />{several && found.count ? <Count of={found.count} /> : null}</span>
      <span className="facts"><span className="clamp">{found.title}</span>{facts && <small className="one-line">{facts}</small>}</span>
    </>
  );
  const verb = is === "block" ? "Already in the playlist" : is ? "Remove" : "Add";
  if (!several) return <li><button type="button" className="tap-row row-button found" aria-pressed={is !== null} disabled={is === "block"} onClick={() => onToggle(found)}>{what}<Mark is={is} /></button></li>;
  return (
    <li>
      <div className="found-several">
        <button type="button" className="tap-row row-button found" aria-expanded={open} onClick={() => setOpen(!open)}>{what}<RowMark d={ICON.more} /></button>
        <button type="button" className="round" aria-label={`${verb}: ${found.title}`} title={verb} aria-pressed={is !== null} onClick={() => onToggle(found)}><Mark is={is} /></button>
      </div>
      <Unfold open={open}><Inside item={found.item} within={within} onToggle={onToggle} /></Unfold>
    </li>
  );
}

function List({ found, ...same }: { found: Found[] } & Same) {
  const row = (f: Found) => <Row key={f.item} found={f} {...same} />;
  return (
    <>
      <ul className="rows first-plain">{found.slice(0, AT_FIRST).map(row)}</ul>
      {found.length > AT_FIRST && <More label={`${found.length - AT_FIRST}\u00a0more`}><ul className="rows">{found.slice(AT_FIRST).map(row)}</ul></More>}
    </>
  );
}

/** What a playlist or a show holds, for somebody who wants only some of it. */
function Inside({ item, ...same }: { item: string } & Same) {
  const [block, setBlock] = useState<Block | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let gone = false;
    api<Block>(`playlists/inside?item=${encodeURIComponent(item)}`).then((b) => { if (!gone) setBlock(b); }, (err: Error) => { if (!gone) setError(err.message); });
    return () => { gone = true; };
  }, [item]);
  return <div className="inside">{error ? <Notice tone="error">{error}</Notice> : !block ? <Soon><Filling size={40} /></Soon> : block.videos.length ? <List found={block.videos} {...same} /> : <Quiet>There are no videos here.</Quiet>}</div>;
}

export function AddToPlaylist({ list, parts, onChange }: { list: string; parts: Part[]; onChange: () => void }) {
  const [text, setText] = useState("");
  const [answer, setAnswer] = useState<{ text: string; groups: FoundGroup[]; problem: string | null } | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** What was added or taken out here, before the playlist says so too. */
  const [now, setNow] = useState<Record<string, boolean>>({});
  const field = useRef<HTMLInputElement>(null);
  // On a phone the keyboard would cover what is offered under it.
  useEffect(() => { if (matchMedia("(hover: hover)").matches) field.current?.focus({ preventScroll: true }); }, []);
  const wanted = text.trim();
  useEffect(() => {
    let gone = false;
    const timer = setTimeout(() => {
      api<{ groups: FoundGroup[]; problem: string | null }>(`playlists/find?q=${encodeURIComponent(wanted)}`).then((r) => { if (gone) return; setAnswer({ text: wanted, ...r }); setError(null); }, (err: Error) => { if (!gone) { setAnswer(null); setError(err.message); } });
    }, wanted ? TYPED_MS : 0);
    return () => { gone = true; clearTimeout(timer); };
  }, [wanted]);

  const own = new Set(parts.map((p) => p.item)), inBlocks = new Set(parts.flatMap((p) => p.videos ?? []).map((v) => v.item));
  const within = (item: string): In => (now[item] ?? own.has(item) ? "itself" : inBlocks.has(item) ? "block" : null);
  const inTurn = useInTurn();
  const toggle = ({ item, title, by, seconds }: Found) => {
    const has = within(item) === "itself";
    setError(null);
    setNow((all) => ({ ...all, [item]: !has }));
    inTurn(() => (has ? api(`playlists/${list}/${encodeURIComponent(item)}`, { method: "DELETE" }) : api(`playlists/${list}`, { body: { item, title, by, seconds } }))).then(() => { say(has ? "Removed" : "Added"); onChange(); }, (err: Error) => { setNow((all) => ({ ...all, [item]: has })); setError(err.message); });
  };
  return (
    <Card>
      <input ref={field} className="field" type="search" autoCapitalize="none" autoComplete="off" enterKeyHint="search" aria-label="Title or YouTube link" placeholder="A title, or a YouTube link" value={text} onChange={(e) => setText(e.target.value)} />
      <div className="found-groups">
        {error && <Notice tone="error">{error}</Notice>}
        {!answer && !error && <Soon><Filling size={48} label={wanted ? "Searching" : undefined} /></Soon>}
        {answer?.groups.map((g) => (
          <section key={g.title ?? ""} aria-label={g.title ?? undefined}>
            {g.title && <h3>{g.title}</h3>}
            {/* Something else found opens nothing by itself, and is not folded out. */}
            <List key={answer.text} found={g.found} within={within} onToggle={toggle} />
          </section>
        ))}
        {answer?.problem && <Notice tone="error">{answer.problem}</Notice>}
        {answer && answer.text && !answer.groups.length && !answer.problem && <Quiet>Nothing matches {`"${answer.text}"`}.</Quiet>}
      </div>
    </Card>
  );
}
