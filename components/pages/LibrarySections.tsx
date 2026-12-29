"use client";

import Link from "next/link";
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import type { ListVideo } from "@/lib/blocks";
import { leafOf } from "@/lib/deckTree";
import { KINDS, total } from "@/lib/due";
import { duration, plural, together } from "@/lib/format";
import type { LastSong, LastWord } from "@/lib/libraryPage";
import type { NewShelf } from "@/lib/media";
import type { OpenPlaylist } from "@/lib/playlists";
import type { StudyRef } from "@/lib/study";
import { C } from "@/lib/theme";
import { api } from "../api";
import { allowSounds } from "../cardSounds";
import { deckOptions } from "../deckOptions";
import { Icon, ICON } from "../Icon";
import { addressOf } from "../items";
import { Shot, VideoTile } from "../Pictures";
import { useShares } from "../shares";
import { SwipeRow } from "../SwipeRow";
import { Action } from "../Tools";
import { useDue } from "../useDue";
import { choose, shareOf, upNext, videosOf } from "../usePlaylist";
import { Card, Facts, Notice } from "../ui";
import { Coming, nameOf, Tile } from "./Library";

/** The sections somebody can add to their Library page. */

const MOST = 12;
/** A heading with nothing under it. Its own room below would put it above the middle of the card. */
const ALONE = { paddingBottom: 6 };

/**
 * How tall sections that are asked for by themselves were on this device, so
 * that each holds its place until it is here and nothing under it moves. Only
 * sizes are kept. One with nothing in it holds none.
 */
const ROOM = "zuke-section-room";
type Room = { width: number; of: Record<string, number> };
const roomsHere = () => JSON.parse(localStorage.getItem(ROOM) ?? "null") as Room | null;
const never = () => () => {};
function roomOf(id: string) {
  const kept = roomsHere(), tall = kept?.of[id];
  return tall === 0 || kept?.width === innerWidth ? tall : undefined;
}
function useRoom<E extends HTMLElement>(id: string, ready: boolean) {
  const box = useRef<E>(null), room = useSyncExternalStore(never, () => roomOf(id), () => undefined);
  useLayoutEffect(() => {
    if (!ready) return;
    const kept = roomsHere(), of = Object.entries(kept?.of ?? {}).filter(([, tall]) => tall === 0 || kept!.width === innerWidth);
    localStorage.setItem(ROOM, JSON.stringify({ width: innerWidth, of: { ...Object.fromEntries(of), [id]: box.current?.offsetHeight ?? 0 } } satisfies Room));
  });
  return { box, room };
}
function Arriving({ id, name, ready, children }: { id: string; name: string; ready: boolean; children: ReactNode }) {
  const { box, room } = useRoom<HTMLDivElement>(id, ready);
  if (ready) return children && <div ref={box} style={{ minWidth: 0 }}>{children}</div>;
  return room === 0 ? null : <Coming title={name} height={room} />;
}

function useAsked<T>(path: string): T | null {
  const [answer, setAnswer] = useState<T | null>(null);
  useEffect(() => {
    let gone = false;
    api<T>(path).then((r) => { if (!gone) setAnswer(r); }, () => {});
    return () => { gone = true; };
  }, [path]);
  return answer;
}

/** For a section somebody added, which would look broken if it did not show up. */
function Nothing({ name, children }: { name: string; children: string }) {
  return <Card title={name}><p style={{ marginTop: -4, fontSize: 14, color: C.muted }}>{children}</p></Card>;
}

/** One row of videos that scrolls sideways. */
export function Videos({ name, of, none }: { name: string; of: ListVideo[]; none?: string }) {
  const shares = useShares(of.map((v) => v.item));
  if (of.length === 0) return none ? <Nothing name={name}>{none}</Nothing> : null;
  return (
    <Card title={name}>
      <ul className="tiles scroll-x row">
        {of.map((v) => <li key={v.item}><VideoTile href={addressOf(v.item)!} picture={v.item} title={v.title} line={v.by ?? (v.seconds ? duration(v.seconds) : null)} known={shares.get(v.item)} /></li>)}
      </ul>
    </Card>
  );
}

// ------------------------------------------------------------------- flashcards

type Told = { due: number; ready: boolean };

/** The decks of one app that have something due. One inside another is studied with it. */
function DueIn({ app, onTold }: { app: StudyRef; onTold: (id: string, told: Told) => void }) {
  const { now, error } = useDue(app.id);
  const decks = (now?.decks ?? []).filter((d) => total(d) > 0 && !now!.decks.some((o) => d.name.startsWith(`${o.name}::`)));
  const due = decks.reduce((n, d) => n + total(d), 0), ready = error !== null || (now !== null && !now.syncing);
  useEffect(() => onTold(app.id, { due, ready }), [app.id, due, ready, onTold]);
  if (error) return <li><Notice tone="error">{app.name}: {error}</Notice></li>;
  return decks.sort((a, b) => total(b) - total(a)).slice(0, 5).map((deck) => {
    const row = { className: "row-button tap-row", style: { gridTemplateColumns: "30px minmax(0, 1fr) auto", gap: 10, alignItems: "center", textDecoration: "none" } };
    const inside = (
      <>
        <span className="deck-mark" data-on><Icon d={ICON.deck} size={17} /></span>
        <Facts name={<span style={{ fontWeight: 600 }}>{leafOf(deck.name)}</span>} facts={KINDS.filter(([kind]) => deck[kind] > 0).map(([kind, name]) => together(`${deck[kind].toLocaleString("en")} ${name}`)).join("\u00a0\u00b7 ")} />
        <Icon d={now!.open ? ICON.away : ICON.forward} size={16} />
      </>
    );
    return (
      <li key={deck.id}>
        <SwipeRow options={deckOptions(app, deck, now!.open !== null)}>
          {now!.open ? <a href={now!.open} target="_blank" rel="noreferrer" {...row}>{inside}</a> : <Link href={`/cards?${new URLSearchParams({ c: app.id, deck: deck.id })}`} onClick={allowSounds} {...row}>{inside}</Link>}
        </SwipeRow>
      </li>
    );
  });
}

export function DueDecks({ name, apps }: { name: string; apps: StudyRef[] }) {
  const [told, setTold] = useState<Record<string, Told>>({});
  const [hear] = useState(() => (id: string, what: Told) => setTold((all) => ({ ...all, [id]: what })));
  const all = Object.values(told), due = all.reduce((n, t) => n + t.due, 0), ready = all.length === apps.length && all.every((t) => t.ready);
  const { box, room } = useRoom<HTMLUListElement>("flashcards", ready);
  return (
    <Card title={name} style={due || (!ready && room) ? { paddingBottom: 8 } : ALONE} aside={<Action after={ICON.forward} href="/cards">{due > 0 ? together(`${due.toLocaleString("en")} due`) : ready ? "Nothing\u00a0due" : "All\u00a0decks"}</Action>}>
      <ul ref={box} className="rows first-plain" style={{ marginTop: -4, minHeight: ready ? undefined : room }}>{apps.map((app) => <DueIn key={app.id} app={app} onTold={hear} />)}</ul>
    </Card>
  );
}

// ---------------------------------------------------------------- media servers

/** What was added last. `tells` is off where another section says already which server is down. */
export function Newest({ name, tells }: { name: string; tells: boolean }) {
  const shelves = useAsked<{ shelves: NewShelf[] }>("library/new")?.shelves, found = shelves?.filter((s) => s.items.length > 0) ?? [], down = tells ? (shelves?.filter((s) => s.error) ?? []) : [];
  const shares = useShares(found.flatMap((s) => s.items.filter((i) => i.kind === "video").map((i) => nameOf(s.id, i))));
  return (
    <Arriving id="new" name={name} ready={shelves !== undefined}>
      {found.length + down.length > 0 && (
        <div className="columns">
          {found.map((s) => (
            <Card key={s.id} title={name} aside={shelves!.length > 1 && <span style={{ fontSize: 13, color: C.muted }}>{s.name}</span>}>
              <ul className="tiles scroll-x row">{s.items.map((i) => <li key={i.id}><Tile connection={s.id} item={i} known={shares.get(nameOf(s.id, i))} line={i.fresh > 1 ? plural(i.fresh, "new episode") : undefined} /></li>)}</ul>
            </Card>
          ))}
          {down.map((s) => <Notice key={s.id} tone="error">{s.name}: {s.error}</Notice>)}
        </div>
      )}
    </Arriving>
  );
}

export function Easiest({ name }: { name: string }) {
  const videos = useAsked<{ videos: (ListVideo & { known: number })[] }>("library/easy")?.videos;
  return (
    <Arriving id="easy" name={name} ready={videos !== undefined}>
      {videos?.length === 0 ? <Nothing name={name}>No videos with words you know</Nothing> : <Card title={name}><ul className="tiles scroll-x row">{videos?.map((v) => <li key={v.item}><VideoTile href={addressOf(v.item)!} picture={v.item} title={v.title} line={v.by} known={v.known} /></li>)}</ul></Card>}
    </Arriving>
  );
}

// --------------------------------------------------------------- without pictures

export function NewWords({ name, words, count }: { name: string; words: LastWord[]; count: number }) {
  if (words.length === 0) return <Nothing name={name}>No saved words</Nothing>;
  return (
    <Card title={name} aside={<Action after={ICON.forward} href="/words">{plural(count, "word")}</Action>}>
      <ul className="tiles scroll-x row bits">
        {words.map((w) => (
          <li key={w.id}>
            <Link href={`/words#${w.id}`} className="bit">
              <span lang={w.language}><strong>{w.word}</strong>{w.reading && w.reading !== w.word && <small>{w.reading}</small>}</span>
              <small className="one-line">{w.meaning}</small>
            </Link>
          </li>
        ))}
      </ul>
    </Card>
  );
}

export function LastSongs({ name, songs }: { name: string; songs: LastSong[] }) {
  if (songs.length === 0) return <Nothing name={name}>No songs heard</Nothing>;
  return (
    <Card title={name}>
      <ul className="tiles scroll-x row bits">
        {songs.map((s) => <li key={s.id}><Link href={`/watch?s=${s.id}`} prefetch={false} className="bit"><strong className="one-line">{s.title}</strong><small className="one-line">{s.artist}</small></Link></li>)}
      </ul>
    </Card>
  );
}

// --------------------------------------------------------------------- one video

export function Surprise({ name, of }: { name: string; of: ListVideo[] }) {
  // Kept as they were first drawn. The page brings others each time it is brought up to date.
  const [pool, setPool] = useState(of), [at, setAt] = useState(0);
  useEffect(() => { if (pool.length === 0 && of.length > 0) setPool(of); }, [pool, of]);
  const video = pool[at % pool.length], shares = useShares(video ? [video.item] : []);
  if (!video) return <Nothing name={name}>No saved videos</Nothing>;
  return (
    <Card title={name} aside={pool.length > 1 && <Action icon={ICON.dice} onClick={() => setAt(at + 1)}><span aria-hidden>Another</span><span className="sr-only">Another video</span></Action>}>
      <ul className="episodes" aria-live="polite">
        <li key={`${video.item} ${at}`} className={at ? "tumbles" : undefined}>
          <Link href={addressOf(video.item)!} prefetch={false} className="row-link tap-row episode">
            <span className="picture"><Shot of={video.item} />{shares.has(video.item) && <span className="picture-share">{shares.get(video.item)}% known</span>}</span>
            <span className="facts"><span className="clamp" style={{ fontWeight: 600 }}>{video.title}</span>{video.by && <small className="one-line">{video.by}</small>}</span>
            <span style={{ fontSize: 13, color: C.muted, whiteSpace: "nowrap" }}>{video.seconds ? duration(video.seconds) : null}</span>
          </Link>
        </li>
      </ul>
    </Card>
  );
}

/** Goes on where somebody is in it. */
export function PlaylistRow({ list }: { list: OpenPlaylist }) {
  const all = videosOf(list.parts), videos = all.filter((v) => !v.again), next = upNext(videos, list.watched);
  const from = Math.max(0, all.findIndex((v) => v.item === next?.item)), shown = all.slice(from, from + MOST);
  const shares = useShares(shown.map((v) => v.item));
  return (
    <Card title={list.title} style={shown.length ? undefined : ALONE} aside={<Action after={ICON.forward} href={`/watch?list=${list.id}`}>{plural(videos.length, "video")}</Action>}>
      {shown.length > 0 && (
        <ul className="tiles scroll-x row">
          {shown.map((v, i) => <li key={`${v.item} ${i}`}><VideoTile href={addressOf(v.item, list.id)!} onClick={() => choose(v.item, from + i)} picture={v.item} title={v.title} line={v.by !== list.by ? v.by : v.seconds ? duration(v.seconds) : null} known={shares.get(v.item)} place={shareOf(v, list.watched)} /></li>)}
        </ul>
      )}
    </Card>
  );
}
