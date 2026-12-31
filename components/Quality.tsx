"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import { fitting, limitsOf, linesName, lowerThan, perHour, readQuality, type Picture, type Quality } from "@/lib/quality";
import { Icon, ICON } from "./Icon";
import { useKept } from "./kept";
import { isPickKept, pickedQuality, placeIn } from "./places";
import { useWhere } from "./Stage";
import { SwitchRow } from "./Tools";
import { Card } from "./ui";

/** How sharp videos from a media server play. The usual quality is kept on the device, since a phone away from home wants another one than a computer beside the server. */

export function useUsualQuality() {
  const [kept, keep] = useKept("zuke-quality");
  return [readQuality(kept), useCallback((to: Quality) => keep(written(to)), [keep])] as const;
}
/** As `readQuality` reads it. */
const written = (quality: Quality) => `${quality ?? "source"}`;

const nameOf = (quality: Quality) => (quality === null ? "Source" : `${quality}p`);
/** What the file has goes by its size like the others, with a small word that it is the file's own. */
const Name = ({ quality, lines }: { quality: Quality; lines: number | null }) => (quality === null && lines ? <span className="quality-source">{linesName(lines)}<small>Source</small></span> : nameOf(quality));

function dataOf(quality: Quality, { rate, atMost }: Picture): string {
  if (quality) return `up to ${perHour(limitsOf(quality).rate)}`;
  return rate ? `${atMost ? "up to " : ""}${perHour(rate)}` : "";
}

/** One line for each, with what it takes at the end, to compare them. */
export function QualityRows({ picture, value, onChange }: { picture?: Picture; value: Quality; onChange: (to: Quality) => void }) {
  const group = useId(), of = picture ?? { lines: null, rate: null };
  return (
    <ul className="switches check-rows" role="radiogroup" aria-label="Video quality">
      {[null, ...lowerThan(of)].map((q) => (
        <li key={nameOf(q)}>
          <label className="switch-row">
            <input type="radio" className="sr-only" name={group} checked={q === value} onChange={() => onChange(q)} />
            <Icon d={ICON.check} size={18} weight={2.6} />
            <span><Name quality={q} lines={of.lines} /></span>
            <span>{q === null && !picture ? "as in the\u00a0file" : dataOf(q, of)}</span>
          </label>
        </li>
      ))}
    </ul>
  );
}

/** In Settings, where no video says how much data its file takes. */
export function UsualQuality() {
  const [usual, keep] = useUsualQuality();
  return <Card style={{ paddingBlock: 4 }}><QualityRows value={usual} onChange={keep} /></Card>;
}
export const UsualName = () => nameOf(useUsualQuality()[0]);

/** What this video plays in, and whether that is what all of them do. `leaves` hears of it before it plays in another one. */
export function useQuality(video: string, picture: Picture, leaves: () => void) {
  const [usual, keep] = useUsualQuality();
  // Read once, so that a new usual one does not interrupt a video that is open. `own` is what was picked for this one alone.
  // `at` is when, which not every place that is kept knows. `before` is the usual one that the switch took the place of.
  const [{ now, own, at, before }, choose] = useState<{ now: Quality; own?: string; at?: number; before: Quality }>(() => { const own = pickedQuality(video); return { own, at: placeIn(video)?.pickedAt, now: fitting(own ? readQuality(own) : usual, picture), before: null }; });
  const change = (to: Quality) => { if (to !== now) leaves(); return to; };
  const pick = (to: Quality) => choose({ now: change(to), own: written(to), at: Date.now(), before });
  const open = useWhere() !== "away", forget = useRef(() => {});
  forget.current = () => { if (own && document.visibilityState === "visible" && !pickedQuality(video) && !isPickKept(at ?? 0)) choose({ now: change(fitting(usual, picture)), before: null }); };
  // For a page that stayed open, on another page of Zuke or in a tab nobody looked at. One that stays in sight keeps what was picked.
  useEffect(() => {
    if (!open) return;
    const back = () => forget.current();
    back();
    document.addEventListener("visibilitychange", back);
    return () => document.removeEventListener("visibilitychange", back);
  }, [open]);
  const on = usual === now;
  const onChange = (to: boolean) => {
    keep(to ? now : before);
    choose({ now, own: to ? undefined : written(now), at: Date.now(), before: to ? usual : null });
  };
  // Without another one to go back to, the switch has nothing to turn off.
  return { picture, now, own, pickedAt: at, pick, forAll: { on, disabled: on && now === before, onChange } };
}
export type ChosenQuality = ReturnType<typeof useQuality>;

/** What it plays in, for the player. Not there for a file that is as small as they get. */
export function QualityChoices({ quality: { picture, now, pick, forAll } }: { quality: ChosenQuality }) {
  if (!lowerThan(picture).length) return null;
  return (
    <div>
      <div className="quality-title" aria-hidden>Video quality</div>
      <QualityRows picture={picture} value={now} onChange={pick} />
      <SwitchRow label="Use for all videos" {...forAll} />
    </div>
  );
}
