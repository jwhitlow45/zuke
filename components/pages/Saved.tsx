"use client";

import Link from "next/link";
import { duration, plural } from "@/lib/format";
import type { Saved, SavedPlaylist, SavedVideo } from "@/lib/saved";
import { C } from "@/lib/theme";
import { Icon, ICON } from "../Icon";
import { Share, useShares } from "../shares";
import { Card } from "../ui";
import { More } from "../Unfold";

const AT_FIRST = 12;

/** Where a video opens, and its picture. `item` is how lib/saved.ts names it. */
function addresses(item: string) {
  const [kind, id = "", inner = ""] = item.split(":");
  return kind === "youtube"
    ? { href: `/watch?v=${id}`, picture: `https://i.ytimg.com/vi/${id}/mqdefault.jpg` }
    : { href: `/watch?c=${id}&id=${encodeURIComponent(inner)}`, picture: `/api/media/${id}/image/video/${encodeURIComponent(inner)}` };
}

const Under = ({ title, line }: { title: string; line: string | null }) => (
  <>
    <span className="clamp" style={{ fontSize: 14, fontWeight: 600, lineHeight: 1.35, marginTop: 6, overflowWrap: "anywhere" }}>{title}</span>
    <span className="one-line" style={{ display: "block", fontSize: 13, color: C.muted }}>{line}</span>
  </>
);
const Shot = ({ src }: { src: string }) => <img src={src} alt="" loading="lazy" width={320} height={180} onError={(e) => { e.currentTarget.style.visibility = "hidden"; }} />;

/** What somebody keeps to watch, playlists first. */
export function SavedShelf({ saved: { playlists, videos } }: { saved: Saved }) {
  // Those on servers of one's own are asked for ahead. YouTube turns away who asks a lot.
  const shares = useShares(videos.map((v) => v.item), videos.slice(0, AT_FIRST).map((v) => v.item).filter((item) => item.startsWith("media:")));
  const playlist = (p: SavedPlaylist) => (
    <li key={p.id}>
      <Link href={`/watch?list=${p.id}`} className="row-link">
        <span className="picture">
          {p.first && <Shot src={`https://i.ytimg.com/vi/${p.first}/mqdefault.jpg`} />}
          <span className="picture-share" style={{ display: "flex", alignItems: "center", gap: 4 }} title={plural(p.count, "video")}><Icon d={ICON.playlist} size={13} />{p.count}<span className="sr-only">{p.count === 1 ? " video" : " videos"}</span></span>
        </span>
        <Under title={p.title} line={p.channel} />
      </Link>
    </li>
  );
  const video = (v: SavedVideo) => {
    const { href, picture } = addresses(v.item);
    return (
      <li key={v.item}>
        <Link href={href} className="row-link">
          <span className="picture"><Shot src={picture} /><Share of={shares.get(v.item)} /></span>
          <Under title={v.title} line={v.series ?? (v.seconds ? duration(v.seconds) : null)} />
        </Link>
      </li>
    );
  };
  const all = [...playlists.map(playlist), ...videos.map(video)];
  if (!all.length) return null;
  return (
    <Card title="Saved">
      <ul className="tiles scroll-x row">{all.slice(0, AT_FIRST)}</ul>
      {all.length > AT_FIRST && <More label={`${all.length - AT_FIRST}\u00a0more`} style={{ marginTop: 6 }}><ul className="tiles" style={{ paddingTop: 6 }}>{all.slice(AT_FIRST)}</ul></More>}
    </Card>
  );
}
