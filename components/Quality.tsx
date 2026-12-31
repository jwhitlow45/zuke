"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import { fitting, limitsOf, linesName, lowerThan, perHour, readQuality, type Picture, type Quality } from "@/lib/quality";
import { BottomSheet } from "./BottomSheet";
import { Icon, ICON } from "./Icon";
import { useKept } from "./kept";
import { isPickKept, pickedQuality } from "./places";
import { PlayerMenu } from "./PlayerMenu";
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
    <ul className="switches qualities" role="radiogroup" aria-label="Video quality">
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

/** What this video plays in, and whether that is what all of them do. */
export function useQuality(video: string, picture: Picture) {
  const [usual, keep] = useUsualQuality();
  // Read once, so that a new usual one does not interrupt a video that is open. `own` is what was picked for this one alone.
  // `before` is the usual one that the switch took the place of.
  const [{ now, own, before }, choose] = useState<{ now: Quality; own?: string; before: Quality }>(() => { const own = pickedQuality(video); return { own, now: fitting(own ? readQuality(own) : usual, picture), before: null }; });
  /** Which can be long after the video last moved. */
  const pickedAt = useRef(0);
  const pick = (to: Quality) => { pickedAt.current = Date.now(); choose({ now: to, own: written(to), before }); };
  const open = useWhere() !== "away", forget = useRef(() => {});
  forget.current = () => { if (own && document.visibilityState === "visible" && !pickedQuality(video) && !isPickKept(pickedAt.current)) choose({ now: fitting(usual, picture), before: null }); };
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
    choose({ now, own: to ? undefined : written(now), before: to ? usual : null });
  };
  // Without another one to go back to, the switch has nothing to turn off.
  return { picture, now, own, pick, forAll: { on, disabled: on && now === before, onChange } };
}
export type ChosenQuality = ReturnType<typeof useQuality>;

const HD = (
  <svg width="26" height="22" viewBox="0 0 28 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <rect x="2" y="4.5" width="24" height="15" rx="3.5" /><path d="M8 9v6M12.4 9v6M8 12h4.4M16.4 9v6h1.4a3 3 0 0 0 0-6z" />
  </svg>
);

/** Among the buttons of a player. Not there for a file that is as small as they get. */
export function QualityMenu({ quality: { picture, now, pick, forAll }, shown, onOpen }: { quality: ChosenQuality; shown: boolean; onOpen: (open: boolean) => void }) {
  const lower = lowerThan(picture);
  if (!lower.length) return null;
  const called = (q: Quality) => (q === null && picture.lines ? `${linesName(picture.lines)}, source` : nameOf(q));
  const told = (q: Quality) => [called(q), dataOf(q, picture)].filter(Boolean).join(", ");
  return (
    <PlayerMenu
      name="Video quality" says={`Video quality: ${called(now)}`} className="player-quality" stays shown={shown} onOpen={onOpen}
      value={now} options={[null, ...lower].map((q) => ({ value: q, name: told(q), face: <Name quality={q} lines={picture.lines} /> }))} onChoose={pick}
      also={{ name: "Use for all videos", ...forAll }}
      sheet={(close) => (
        <BottomSheet modal label="Video quality" onClose={close}>
          <h2 tabIndex={-1} ref={(el) => el?.setAttribute("autofocus", "")} className="sheet-title">Video quality</h2>
          <QualityRows picture={picture} value={now} onChange={pick} />
          <SwitchRow label="Use for all videos" {...forAll} style={{ borderTop: "1px solid var(--line-strong)", minHeight: 52 }} />
        </BottomSheet>
      )}
    >
      {HD}
    </PlayerMenu>
  );
}
