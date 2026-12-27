"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type ReactNode } from "react";
import type { ListVideo } from "@/lib/blocks";
import { duration, plural } from "@/lib/format";
import type { OpenPlaylist, Part } from "@/lib/playlists";
import { C } from "@/lib/theme";
import { AddToPlaylist } from "../AddToPlaylist";
import { api } from "../api";
import { Back } from "../Back";
import { ICON } from "../Icon";
import { addressOf } from "../items";
import { Filling, Quiet, Soon } from "../Lively";
import { Count, Shot, Small } from "../Pictures";
import { Reorder } from "../Reorder";
import { SaveTool } from "../SaveTool";
import { say } from "../say";
import { Share, useShares } from "../shares";
import { RemoveTool, Tool } from "../Tools";
import { Card, Notice, RowMark } from "../ui";
import { More, Unfold } from "../Unfold";
import { choose, usePlaylist, videosOf } from "../usePlaylist";

/** A playlist from YouTube or made in Zuke, and what of it was watched. */

const AT_FIRST = 50;
/** Few people sit through the credits. */
const WATCHED = 0.8;

const dayOf = (at: number) => new Date(at).toLocaleDateString("en", { month: "short", day: "numeric" }).replace(" ", "\u00a0");
/** How much of a video was watched, up to 1. */
const shareOf = (v: ListVideo, watched: OpenPlaylist["watched"]) => { const seconds = watched[v.item]?.seconds ?? 0; return v.seconds ? Math.min(1, seconds / v.seconds) : seconds ? 1 : 0; };

/** The one to go on with: what was watched last when it is not over, and otherwise the one after it. */
function upNext(videos: ListVideo[], watched: OpenPlaylist["watched"]): ListVideo | undefined {
  const last = videos.reduce((best, v, i) => ((watched[v.item]?.at ?? 0) > (watched[videos[best]?.item ?? ""]?.at ?? 0) ? i : best), -1);
  return last < 0 ? undefined : shareOf(videos[last]!, watched) < WATCHED ? videos[last] : videos[last + 1];
}

type Same = { list: OpenPlaylist; shares: Map<string, number> };

/** `at` is its place among all videos of the playlist. */
function Row({ video, at, list, shares }: { video: ListVideo; at: number } & Same) {
  const share = shareOf(video, list.watched), watched = share >= WATCHED;
  return (
    <Link href={addressOf(video.item, list.id)!} prefetch={false} className="row-link tap-row episode" onClick={() => choose(video.item, at)}>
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
  const watched = videos.length > 0 && videos.every((v) => shareOf(v, same.list.watched) >= WATCHED);
  return (
    <>
      <button type="button" className="tap-row row-button episode" aria-expanded={open} onClick={() => setOpen(!open)}>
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
  const router = useRouter();
  const [name, setName] = useState(list.title);
  const latest = useRef({ list, name });
  latest.current = { list, name };
  const send = (work: Promise<unknown>) => { onError(null); return work.catch((err: Error) => onError(err.message)); };
  const rename = () => {
    const { list, name } = latest.current, to = name.trim();
    if (!to) return setName(list.title);
    if (to === list.title) return;
    onChange({ ...list, title: to });
    void send(api(`playlists/${list.id}`, { method: "PATCH", body: { name: to } }));
  };
  return (
    <Card>
      <form style={{ display: "flex", alignItems: "center", gap: 4, marginRight: -10 }} onSubmit={(e) => { e.preventDefault(); (document.activeElement as HTMLElement | null)?.blur(); }}>
        <input className="field" aria-label="Playlist name" maxLength={100} autoComplete="off" enterKeyHint="done" value={name} onChange={(e) => setName(e.target.value)} onBlur={rename} />
        <RemoveTool verb="Delete" of={list.title} onRemove={() => void send(api(`playlists/${list.id}`, { method: "DELETE" }).then(() => { say("Deleted"); router.replace("/watch"); router.refresh(); }))} />
      </form>
      {list.parts.length > 0 && (
        <Reorder
          items={list.parts} idOf={(p) => p.item} nameOf={(p) => p.title} className="rows sorted"
          onOrder={(parts) => { onChange({ ...list, parts }); void send(api(`playlists/${list.id}`, { method: "PATCH", body: { items: parts.map((p) => p.item) } })); }}
        >
          {(part, handle) => (
            <div className="sorted-row">
              {handle}
              <Small of={part.videos ? part.videos[0]?.item : part.item} />
              <span className="facts"><span className="clamp">{part.title}</span><small className="one-line">{part.videos ? plural(part.videos.length, "video") : part.by}</small></span>
              <RemoveTool of={part.title} onRemove={() => { onChange({ ...list, parts: list.parts.filter((p) => p !== part) }); say("Removed"); void send(api(`playlists/${list.id}/${encodeURIComponent(part.item)}`, { method: "DELETE" })); }} />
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
          {list && !list.mine && <SaveTool item={`playlist:${id}`} title={list.title} by={list.by} kept={list.kept} />}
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
