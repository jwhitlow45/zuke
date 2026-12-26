import { plural } from "@/lib/format";
import { Icon, ICON } from "./Icon";
import { pictureOf } from "./items";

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
