import Link from "next/link";
import { plural } from "@/lib/format";
import { C } from "@/lib/theme";
import { Icon, ICON } from "./Icon";
import { pictureOf } from "./items";
import { Share } from "./shares";

/** Pictures of videos in lists. */

/** Decoration beside a title, so a missing one leaves a plain box and no broken image. */
export function Shot({ of }: { of: string | null | undefined }) {
  const src = of && pictureOf(of);
  return src ? <img src={src} alt="" loading="lazy" width={320} height={180} onError={(e) => { e.currentTarget.style.visibility = "hidden"; }} /> : null;
}

/** Beside a line of text. */
export const Small = ({ of }: { of: string | null | undefined }) => <span className="picture small"><Shot of={of} /></span>;

/** On the picture of something that holds several videos. */
export const Count = ({ of }: { of: number }) => (
  <span className="picture-share" style={{ display: "flex", alignItems: "center", gap: 4 }} title={plural(of, "video")}><Icon d={ICON.playlist} size={13} />{of}<span className="sr-only">{of === 1 ? " video" : " videos"}</span></span>
);

/** One of a row of videos, or of what holds several, which `count` says the number of. `place` is how much of it was watched, up to 1. */
export function VideoTile({ href, picture, title, line, count, known, place = 0, onClick }: { href: string; picture: string | null; title: string; line: string | null; count?: number | null; known?: number; place?: number; onClick?: () => void }) {
  return (
    <Link href={href} prefetch={false} onClick={onClick} className="row-link">
      <span className="picture"><Shot of={picture} />{place > 0 && <span className="picture-place" style={{ width: `${Math.max(4, place * 100)}%` }} />}{count == null ? <Share of={known} /> : <Count of={count} />}</span>
      <span className="clamp" style={{ fontSize: 14, fontWeight: 600, lineHeight: 1.35, marginTop: 6, overflowWrap: "anywhere" }}>{title}</span>
      <span className="one-line" style={{ display: "block", fontSize: 13, color: C.muted }}>{line}</span>
    </Link>
  );
}
