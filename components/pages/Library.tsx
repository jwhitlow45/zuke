"use client";

import Link from "next/link";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { duration } from "@/lib/format";
import type { Holdable } from "@/lib/holdMenu";
import { addressOf, mediaItem, pictureOf, showItem } from "@/lib/items";
import type { Shelf } from "@/lib/media";
import type { LibraryItem } from "@/lib/sources/types";
import { C } from "@/lib/theme";
import { api } from "../api";
import { Back } from "../Back";
import { TabStrip } from "../Choice";
import { Decoration } from "../Decoration";
import { holds } from "../held";
import { keepText, parsed, useKept } from "../kept";
import { useLibraryTurn } from "../libraryTurn";
import { Filling, Quiet, Soon } from "../Lively";
import { Share, useShares } from "../shares";
import { SaveTool } from "../SaveTool";
import { Card, Notice } from "../ui";

/** Videos from Plex, Jellyfin, and Emby, to find one. */

/** Its name, as in lib/items.ts. */
export const nameOf = (connection: string, item: LibraryItem) => (item.kind === "show" ? showItem : mediaItem)(connection, item.id);
/** What a menu is about when it is held. An episode is saved under its own title, by its series, as its page does it. */
const holdable = (connection: string, item: LibraryItem, where: Pick<Holdable, "begun" | "onShow"> = {}): Holdable => ({
  item: nameOf(connection, item), title: item.title, by: item.kind === "show" ? "Series" : item.series, seconds: item.seconds, show: item.show, watched: item.watched, position: item.position, ...where,
});
const link = (connection: string, item: LibraryItem) => addressOf(nameOf(connection, item))!;

function Picture({ connection, item, known }: { connection: string; item: LibraryItem; known?: number }) {
  const share = item.seconds && !item.watched ? Math.min(1, item.position / item.seconds) : 0;
  return (
    <span className="picture">
      <Decoration src={pictureOf(nameOf(connection, item))!} width={320} height={180} />
      {share > 0 && <span className="picture-place" style={{ width: `${Math.max(4, share * 100)}%` }} />}
      <Share of={known} />
    </span>
  );
}

export function Tile({ connection, item, known, line, begun }: { connection: string; item: LibraryItem; known?: number; /** In the list of what somebody is in the middle of. */ begun?: boolean; /** Under the title, in place of what it usually says there. */ line?: string }) {
  return (
    <Link ref={holds(holdable(connection, item, { begun }))} href={link(connection, item)} prefetch={false} className="row-link">
      <Picture connection={connection} item={item} known={known} />
      <span className="clamp" style={{ fontSize: 14, fontWeight: 600, lineHeight: 1.35, marginTop: 6 }}>{item.series ?? item.title}</span>
      <span className="one-line" style={{ display: "block", fontSize: 13, color: C.muted }}>{line ?? (item.series ? item.title : item.kind === "show" ? "Series" : item.seconds ? duration(item.seconds) : "")}</span>
    </Link>
  );
}

/**
 * For the list under a video that is pulled down, to hand what it shows to the
 * page that takes its place. Gone with the last list, so whoever comes back to
 * the Library page later sees what is there then.
 */
let onScreen: Shelf[] | null = null;
let lists = 0;

/**
 * How much room the shelves took on this device, so the animation takes as much
 * until they are here and nothing on the page moves. Only sizes are kept, and
 * none of what is on the shelves.
 */
const ROOM = "zuke-shelves-room";
type Room = { width: number; cards: number[] };
function useRoom(): (number | undefined)[] {
  // One shelf until a device knows better, as nearly everybody has one server.
  const kept = parsed<Room>(useKept(ROOM)[0]);
  if (!kept) return [undefined];
  return kept.width === innerWidth ? kept.cards : kept.cards.map(() => undefined);
}

/** Less than a card with the drawing under its title. One that had no tiles last time was no taller than a line. */
const TOO_LOW = 130;
/** A row of tiles that is not here yet. As tall as one without a height of its own. */
export function Coming({ title, height, drawing = true }: { title: string; height?: number; drawing?: boolean }) {
  return (
    <Card title={title} style={{ height }}>
      <div className="coming">
        <ul className="tiles row"><li /></ul>
        {drawing && (height ?? TOO_LOW) >= TOO_LOW && <Soon><Filling size={56} /></Soon>}
      </div>
    </Card>
  );
}

/** The shelves before anything is on them. */
const ShelvesComing = () => useRoom().map((height, i) => <Coming key={i} title="Continue watching" height={height} drawing={i === 0} />);

/** What is on the person's servers: what they are in the middle of, or what matches a search. */
export function Shelves({ search, several }: { search: string; several: boolean }) {
  const [shelves, setShelves] = useState<Shelf[] | null>(search ? null : onScreen);
  const [error, setError] = useState<string | null>(null);
  const turn = useLibraryTurn(), shown = useRef(search);
  useEffect(() => {
    let gone = false;
    // After something was marked, what is there stays until the answer comes.
    if (shown.current !== search || !turn) setShelves(search ? null : onScreen);
    shown.current = search;
    setError(null);
    api<{ shelves: Shelf[] }>(`library?q=${encodeURIComponent(search)}`).then((r) => { if (gone) return; setShelves(r.shelves); if (!search) onScreen = r.shelves; }, (err: Error) => { if (!gone) setError(err.message); });
    return () => { gone = true; };
  }, [search, turn]);
  useEffect(() => {
    lists++;
    return () => { if (--lists === 0) onScreen = null; };
  }, []);
  const list = useRef(new Map<string, HTMLElement>());
  useLayoutEffect(() => {
    if (search || !shelves || shelves.some((s) => s.error)) return;
    const cards = shelves.flatMap((s) => list.current.get(s.id)?.parentElement?.offsetHeight ?? []);
    keepText(ROOM, JSON.stringify({ width: innerWidth, cards } satisfies Room));
  }, [search, shelves]);
  const videos = (shelves ?? []).flatMap((s) => s.items.filter((i) => i.kind === "video").map((i) => nameOf(s.id, i)));
  const shares = useShares(videos, search ? [] : videos);
  if (error) return <Notice tone="error">{error}</Notice>;
  if (!shelves) return search ? <Soon><Filling label="Searching" size={56} /></Soon> : <ShelvesComing />;
  const working = shelves.filter((s) => !s.error);
  const found = working.filter((s) => s.items.length > 0);
  // Servers on one machine tend to be down together, for one reason.
  const down = Map.groupBy(shelves.filter((s) => s.error), (s) => s.error!);
  return (
    <>
      {found.map((s) => (
        <Card key={s.id} title={search ? (several ? s.name : undefined) : "Continue watching"} aside={!search && several && <span style={{ fontSize: 13, color: C.muted }}>{s.name}</span>}>
          <ul ref={(el) => { if (!el) return; list.current.set(s.id, el); return () => { list.current.delete(s.id); }; }} className={search ? "tiles" : "tiles scroll-x row"}>
            {s.items.map((i) => <li key={i.id}><Tile connection={s.id} item={i} known={shares.get(nameOf(s.id, i))} begun={!search} /></li>)}
          </ul>
        </Card>
      ))}
      {search && working.length > 0 && found.length === 0 && <Card><Quiet>Nothing matches {`"${search}"`}.</Quiet></Card>}
      {down.size > 0 && <Notice tone="error">{[...down].map(([why, servers]) => <span key={why} style={{ display: "block" }}>{servers.map((s) => s.name).join(" and ")}: {why}</span>)}</Notice>}
    </>
  );
}

function Row({ connection, item, known }: { connection: string; item: LibraryItem; known?: number }) {
  return (
    <Link ref={holds(holdable(connection, item, { onShow: true }))} href={link(connection, item)} prefetch={false} className="row-link tap-row episode">
      <Picture connection={connection} item={item} known={known} />
      {/* The season is named above the list already. */}
      <span className="clamp" style={{ fontWeight: 600, lineHeight: 1.35 }}>{item.title.replace(/^S\d+E0*(\d+) /, "$1. ")}</span>
      <span style={{ fontSize: 13, color: item.watched ? C.good : C.muted, whiteSpace: "nowrap" }}>{item.watched ? "Watched" : item.position > 0 && item.seconds ? `${duration(item.seconds - item.position)}\u00a0left` : item.seconds ? duration(item.seconds) : null}</span>
    </Link>
  );
}

/** How many episodes ahead have their words counted. */
const SOON = 3;

export function Episodes({ connection, show, items, kept }: { connection: string; show: string; items: LibraryItem[]; kept: boolean }) {
  const seasons = [...new Set(items.map((i) => i.season))];
  const next = items.find((i) => i.position > 0 && !i.watched) ?? items[items.findLastIndex((i) => i.watched) + 1] ?? items[0];
  const [season, setSeason] = useState(next?.season ?? seasons[0]);
  const from = items.indexOf(next!);
  const shares = useShares(items.map((i) => nameOf(connection, i)), items.slice(from, from + SOON).map((i) => nameOf(connection, i)));
  const known = (i: LibraryItem) => shares.get(nameOf(connection, i));
  if (items.length === 0) return <Card><Quiet>There are no episodes here.</Quiet></Card>;
  return (
    <>
      <div style={{ display: "flex", alignItems: "center", marginBottom: 10 }}>
        <Back href="/watch" />
        <h1 className="clamp" style={{ fontSize: 22, overflowWrap: "anywhere", flex: 1 }}>{items[0]!.series}</h1>
        <SaveTool item={showItem(connection, show)} title={items[0]!.series ?? items[0]!.title} by="Series" kept={kept} />
      </div>
      <div className="columns">
        {next && next !== items[0] && <Card title="Up next"><ul className="episodes"><li><Row connection={connection} item={next} known={known(next)} /></li></ul></Card>}
        <Card>
          {seasons.length > 1 && (
            <TabStrip label="Season" tabs={seasons.map((s) => ({ id: s ?? "", label: s ?? "Other" }))} current={season ?? ""} onSelect={(id) => setSeason(seasons.find((s) => (s ?? "") === id) ?? null)} style={{ marginTop: -6, marginBottom: 8 }} />
          )}
          <ul className="episodes">{items.filter((i) => i.season === season).map((i) => <li key={i.id}><Row connection={connection} item={i} known={known(i)} /></li>)}</ul>
        </Card>
      </div>
    </>
  );
}
