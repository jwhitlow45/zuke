"use client";

import Link from "next/link";
import { duration, plural } from "@/lib/format";
import type { OpenPlaylist } from "@/lib/saved";
import { C } from "@/lib/theme";
import { Back } from "../Back";
import { Filling, Quiet, Soon } from "../Lively";
import { SaveTool } from "../SaveTool";
import { Share, useShares } from "../shares";
import { Card } from "../ui";
import { More } from "../Unfold";
import { choose, usePlaylist } from "../usePlaylist";

/** A playlist from YouTube, and what of it was watched. */

const AT_FIRST = 50;
/** Few people sit through the credits. */
const WATCHED = 0.8;

type Item = OpenPlaylist["list"]["videos"][number] & { /** How much of it was watched, up to 1. */ share: number };

function Row({ list, item, known }: { list: string; item: Item; known?: number }) {
  const watched = item.share >= WATCHED;
  return (
    <Link href={`/watch?v=${item.id}&list=${list}`} className="row-link tap-row episode" onClick={() => choose(item.id)}>
      <span className="picture">
        <img src={`https://i.ytimg.com/vi/${item.id}/mqdefault.jpg`} alt="" loading="lazy" width={320} height={180} />
        {item.share > 0 && !watched && <span className="picture-place" style={{ width: `${Math.max(4, item.share * 100)}%` }} />}
        <Share of={known} />
      </span>
      <span className="clamp" style={{ fontWeight: 600, lineHeight: 1.35, overflowWrap: "anywhere" }}>{item.title}</span>
      <span style={{ fontSize: 13, color: watched ? C.good : C.muted, whiteSpace: "nowrap" }}>{watched ? "Watched" : item.seconds ? duration(item.seconds) : null}</span>
    </Link>
  );
}

/** The one to go on with: what was watched last when it is not over, and otherwise the one after it. */
function upNext(items: Item[], watched: OpenPlaylist["watched"]): Item | undefined {
  const last = items.reduce((best, v, i) => ((watched[v.id]?.at ?? 0) > (watched[items[best]?.id ?? ""]?.at ?? 0) ? i : best), -1);
  return last < 0 ? undefined : items[last]!.share < WATCHED ? items[last] : items[last + 1];
}

export function Playlist({ id, kept }: { id: string; kept: OpenPlaylist | null }) {
  const { found, error } = usePlaylist(id, kept);
  const items = (found?.list.videos ?? []).map((v) => { const seconds = found!.watched[v.id]?.seconds ?? 0; return { ...v, share: v.seconds ? Math.min(1, seconds / v.seconds) : seconds ? 1 : 0 }; });
  const next = found ? upNext(items, found.watched) : undefined;
  const shares = useShares(items.slice(0, 300).map((v) => `youtube:${v.id}`));
  const row = (v: Item) => <li key={v.id}><Row list={id} item={v} known={shares.get(`youtube:${v.id}`)} /></li>;
  return (
    <>
      <div style={{ marginBottom: 10 }}>
        <div style={{ display: "flex", alignItems: "center" }}>
          <Back href="/watch" />
          <h1 className="clamp" style={{ fontSize: 22, overflowWrap: "anywhere", flex: 1 }}>{found?.list.title ?? "Playlist"}</h1>
          {found && <SaveTool item={`playlist:${id}`} saved={found.saved} />}
        </div>
        {found && (
          <div className="under-title">
            <span className="one-line">{found.list.channel}</span>
            <span style={{ flex: "none" }}>{plural(items.length, "video")}{found.since !== null && ` on\u00a0${new Date(found.since).toLocaleDateString("en", { month: "short", day: "numeric" }).replace(" ", "\u00a0")}`}</span>
          </div>
        )}
      </div>
      {!found ? <Card>{error ? <Quiet>This could not be opened. {error}</Quiet> : <Soon><Filling size={56} label="Getting the playlist" /></Soon>}</Card> : (
        <div className="columns">
          {next && next !== items[0] && <Card title="Up next"><ul className="episodes">{row(next)}</ul></Card>}
          <Card>
            {items.length === 0 ? <Quiet>There are no videos here.</Quiet> : <ul className="episodes">{items.slice(0, AT_FIRST).map(row)}</ul>}
            {items.length > AT_FIRST && <More label={`${items.length - AT_FIRST}\u00a0more`} style={{ marginTop: 6 }}><ul className="episodes" style={{ margin: "0 0 -7px" }}>{items.slice(AT_FIRST).map(row)}</ul></More>}
          </Card>
        </div>
      )}
    </>
  );
}
