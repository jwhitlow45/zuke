"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type ReactNode } from "react";
import type { ListVideo } from "@/lib/blocks";
import { duration, plural } from "@/lib/format";
import { addressOf, playlistItem } from "@/lib/items";
import type { OpenPlaylist, Part } from "@/lib/playlists";
import { C } from "@/lib/theme";
import { isWatched, shareOf, upNext } from "@/lib/upNext";
import { AddToPlaylist } from "../AddToPlaylist";
import { api } from "../api";
import { Back } from "../Back";
import { holds } from "../held";
import { ICON } from "../Icon";
import { Filling, Quiet, Soon } from "../Lively";
import { NameField } from "../NameField";
import { Count, Shot, Small } from "../Pictures";
import { Reorder } from "../Reorder";
import { SaveTool } from "../SaveTool";
import { say } from "../say";
import { Share, useShares } from "../shares";
import { RemoveTool, Tool } from "../Tools";
import { Card, Notice, RowMark } from "../ui";
import { More, Unfold } from "../Unfold";
import { useInTurn } from "../useInTurn";
import { choose, usePlaylist, videosOf } from "../usePlaylist";

/** A playlist from YouTube or made in Zuke, and what of it was watched. */

const AT_FIRST = 50;
const dayOf = (at: number) => new Date(at).toLocaleDateString("en", { month: "short", day: "numeric" }).replace(" ", "\u00a0");
type Same = { list: OpenPlaylist; shares: Map<string, number> };

/** `at` is its place among all videos of the playlist. */
function Row({ video, at, list, shares }: { video: ListVideo; at: number } & Same) {
  const share = shareOf(video, list.watched), watched = isWatched(video, list.watched), onOpen = () => choose(video.item, at);
  return (
    <Link ref={holds({ ...video, watched, onOpen })} href={addressOf(video.item, list.id)!} prefetch={false} className="row-link tap-row episode" onClick={onOpen}>
      <span className="picture">
        <Shot of={video.item} />
        {share > 0 && !watched && <span className="picture-place" style={{ width: `${Math.max(4, share * 100)}%` }} />}
        <Share of={shares.get(video.item)} />
      </span>
      {/* Those of one channel need no word on where each is from. */}
      <span className="facts"><span className="clamp" style={{ fontWeight: 600 }}>{video.title}</span>{video.by && video.by !== list.by && <small className="one-line">{video.by}</small>}</span>
      <span style={{ fontSize: 13, color: watched ? C.good : C.muted, whiteSpace: "nowrap" }}>{watched ? "Watched" : video.seconds ? duration(video.seconds) : null}</span>
    </Link>
  );
}

/** The first of them, and the rest behind a line. */
function Rows<T extends { item: string }>({ of, children }: { of: T[]; children: (one: T) => ReactNode }) {
  const row = (one: T) => <li key={one.item}>{children(one)}</li>;
  return (
    <>
      <ul className="episodes">{of.slice(0, AT_FIRST).map(row)}</ul>
      {of.length > AT_FIRST && <More label={`${of.length - AT_FIRST}\u00a0more`} style={{ marginTop: 6 }}><ul className="episodes" style={{ margin: "0 0 -7px" }}>{of.slice(AT_FIRST).map(row)}</ul></More>}
    </>
  );
}

const factsOf = (part: Part) => [part.by, part.since && `on\u00a0${dayOf(part.since)}`].filter(Boolean).join(", ");

/** A playlist or a show inside this one. */
function BlockRow({ part, videos, at, ...same }: { part: Part; videos: ListVideo[]; at: number } & Same) {
  const [open, setOpen] = useState(false);
  const watched = videos.length > 0 && videos.every((v) => isWatched(v, same.list.watched));
  return (
    <>
      {/* A playlist on a server opens nowhere by itself, and can neither be saved nor watched as one. */}
      <button ref={addressOf(part.item) ? holds(part) : undefined} type="button" className="tap-row row-button episode" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span className="picture"><Shot of={videos[0]?.item} /><Count of={videos.length} /></span>
        <span className="facts"><span className="clamp" style={{ fontWeight: 600 }}>{part.title}</span><small className="one-line" style={watched ? { color: C.good } : undefined}>{watched ? "Watched" : factsOf(part)}</small></span>
        <RowMark d={ICON.more} />
      </button>
      <Unfold open={open}><div className="inside">{videos.length ? <Rows of={videos}>{(v) => <Row video={v} at={at + videos.indexOf(v)} {...same} />}</Rows> : <Quiet>There are no videos here.</Quiet>}</div></Unfold>
    </>
  );
}

/** Its name, its order, and what goes out of it. */
function Edit({ list, onChange, onError }: { list: OpenPlaylist; onChange: (list: OpenPlaylist) => void; onError: (text: string | null) => void }) {
  const router = useRouter(), inTurn = useInTurn();
  /** As the server has it, to go back to when a change does not get there. */
  const sure = useRef(list);
  const send = (work: () => Promise<unknown>) => { onError(null); return inTurn(work).catch((err: Error) => { onError(err.message); onChange(sure.current); }); };
  const change = (next: OpenPlaylist, work: () => Promise<unknown>) => { onChange(next); void send(() => work().then(() => { sure.current = next; })); };
  return (
    <Card>
      <div style={{ display: "flex", alignItems: "center", gap: 4, marginRight: -10 }}>
        <NameField label="Playlist name" max={100} name={list.title} onName={(name) => change({ ...list, title: name }, () => api(`playlists/${list.id}`, { method: "PATCH", body: { name } }))} />
        <RemoveTool verb="Delete" of={list.title} onRemove={() => void send(() => api(`playlists/${list.id}`, { method: "DELETE" }).then(() => { say("Deleted"); router.replace("/watch"); router.refresh(); }))} />
      </div>
      {list.parts.length > 0 && (
        <Reorder
          items={list.parts} idOf={(p) => p.item} nameOf={(p) => p.title} className="rows sorted"
          onOrder={(parts) => change({ ...list, parts }, () => api(`playlists/${list.id}`, { method: "PATCH", body: { items: parts.map((p) => p.item) } }))}
        >
          {(part, handle) => (
            <div className="sorted-row">
              {handle}
              <Small of={part.videos ? part.videos[0]?.item : part.item} />
              <span className="facts"><span className="clamp">{part.title}</span><small className="one-line">{part.videos ? plural(part.videos.length, "video") : part.by}</small></span>
              <RemoveTool of={part.title} onRemove={() => { change({ ...list, parts: list.parts.filter((p) => p !== part) }, () => api(`playlists/${list.id}/${encodeURIComponent(part.item)}`, { method: "DELETE" })); say("Removed"); }} />
            </div>
          )}
        </Reorder>
      )}
    </Card>
  );
}

export function Playlist({ id, kept }: { id: string; kept: OpenPlaylist | null }) {
  const { found: list, error, setFound, again } = usePlaylist(id, kept);
  /** What takes the place of just looking at it. An empty one is there to be filled. */
  const [doing, setDoing] = useState<"adding" | "editing" | null>(kept?.mine && !kept.parts.length ? "adding" : null);
  const [trouble, setTrouble] = useState<string | null>(null);
  const toggle = (what: "adding" | "editing") => { setTrouble(null); setDoing(doing === what ? null : what); };
  const all = list ? videosOf(list.parts) : [], videos = all.filter((v) => !v.again);
  const next = list ? upNext(videos, list.watched) : undefined;
  const shares = useShares(videos.slice(0, 300).map((v) => v.item));
  // Only when every one of them says how long it is, or the sum would be too small.
  const total = videos.every((v) => v.seconds) ? videos.reduce((sum, v) => sum + v.seconds!, 0) : 0;
  let before = 0;
  const parts = (list?.parts ?? []).map((part) => { const at = before; before += part.videos?.length ?? 1; return { item: part.item, part, at }; });
  useEffect(() => { if (list) document.title = `${list.title} \u00b7 Zuke`; }, [list?.title]);
  return (
    <>
      <div style={{ marginBottom: 10 }}>
        <div style={{ display: "flex", alignItems: "center" }}>
          <Back href="/watch" />
          <h1 className="clamp" style={{ fontSize: 22, overflowWrap: "anywhere", flex: 1 }}>{list?.title ?? "Playlist"}</h1>
          {list && !list.mine && <SaveTool item={playlistItem(id)} title={list.title} by={list.by} kept={list.kept} />}
          {list?.mine && (
            <span className="tools title-tools">
              <Tool name="Add videos" icon={ICON.plus} aria-expanded={doing === "adding"} onClick={() => toggle("adding")} />
              <Tool name={doing === "editing" ? "Done" : "Edit"} icon={doing === "editing" ? ICON.check : ICON.edit} aria-pressed={doing === "editing"} onClick={() => toggle("editing")} />
            </span>
          )}
        </div>
        {list && (
          <div className="under-title">
            <span className="one-line">{list.by ?? plural(videos.length, "video")}</span>
            <span style={{ flex: "none" }}>{list.by !== null ? plural(videos.length, "video") : total > 0 && duration(total)}{list.since !== null && ` on\u00a0${dayOf(list.since)}`}</span>
          </div>
        )}
      </div>
      {!list ? <Card>{error ? <Quiet>This could not be opened. {error}</Quiet> : <Soon><Filling size={56} label="Getting the playlist" /></Soon>}</Card> : (
        <div className="columns">
          {trouble && <Notice tone="error">{trouble}</Notice>}
          {doing === "adding" && <AddToPlaylist list={id} parts={list.parts} onChange={again} />}
          {doing === "editing" ? <Edit list={list} onChange={setFound} onError={setTrouble} /> : (
            <>
              {!doing && next && next !== videos[0] && <Card title="Up next"><ul className="episodes"><li><Row video={next} at={all.findIndex((v) => v.item === next.item)} list={list} shares={shares} /></li></ul></Card>}
              {(parts.length > 0 || !doing) && (
                <Card>
                  {parts.length === 0 ? <Quiet>There are no videos here.</Quiet> : <Rows of={parts}>{({ part, at }) => (part.videos ? <BlockRow part={part} videos={part.videos} at={at} list={list} shares={shares} /> : <Row video={part} at={at} list={list} shares={shares} />)}</Rows>}
                </Card>
              )}
            </>
          )}
        </div>
      )}
    </>
  );
}
