"use client";

import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import { scaleOf, videoIn, type Color } from "@/lib/screenshot";
import { readClipboardPicture, readsPictures } from "./clipboard";
import { ICON } from "./Icon";
import { Problem } from "./LyricsOptions";
import { copyOf } from "./PictureText";
import { inField } from "./playerKeys";
import { onPhone } from "./Screen";
import { Tool } from "./Tools";

/** For the text in the picture of another site's player, which a page cannot read: a screenshot of it, pasted or picked. */

/** A color of the theme, which are all written as #rrggbb. */
const shade = (name: string) => { const hex = getComputedStyle(document.documentElement).getPropertyValue(name).trim(); return [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16)) as Color; };

/** Where the video is in a screenshot of this page. Only on a phone, where a page is as large as the screen and people save all of it. */
function placeIn(picture: ImageBitmap, frame: HTMLElement | null) {
  if (!frame || frame.matches("[data-full]") || !onPhone()) return null;
  // Safari's screen stays upright when the phone is turned.
  const [short, long] = [screen.width, screen.height].sort((a, b) => a - b) as [number, number], upright = innerWidth < innerHeight;
  const scale = scaleOf(picture, upright ? { width: short, height: long } : { width: long, height: short });
  if (!scale) return null;
  const canvas = document.createElement("canvas");
  [canvas.width, canvas.height] = [picture.width, picture.height];
  const context = canvas.getContext("2d", { willReadFrequently: true })!;
  context.drawImage(picture, 0, 0);
  // Subtitles below the video are in one box with it.
  const { left, width, height } = frame.querySelector(".screen-video")!.getBoundingClientRect(), under = frame.querySelector<HTMLElement>(":scope > .subtitles")?.offsetHeight ?? 0;
  const place = videoIn(context.getImageData(0, 0, canvas.width, canvas.height), scale, { left, width, height: height + under }, { ground: shade("--ground"), surface: shade("--surface") });
  return place && { ...place, height: Math.round(height * scale) };
}

/** One of this page is cut to the video, and any other is taken whole. */
async function canvasOf(file: Blob, frame: HTMLElement | null) {
  const whole = await createImageBitmap(file), place = placeIn(whole, frame);
  if (!place) return copyOf(whole, whole.width, whole.height);
  return copyOf(await createImageBitmap(whole, place.left, place.top, place.width, place.height), place.width, place.height);
}

/**
 * Gives the row for the options. `of` is the video, and undefined while a screenshot is not taken. A picture can also be
 * pasted with a key, and `explain` opens the options for what went wrong with that one, which `explained` says are open.
 */
export function useScreenshots({ of, frame, open, explain, explained }: {
  of: string | undefined; frame: RefObject<HTMLElement | null>; open: (canvas: HTMLCanvasElement) => void; explain: () => void; explained: boolean;
}) {
  const [trouble, setTrouble] = useState<string | null>(null);
  const picker = useRef<HTMLInputElement>(null);
  const latest = useRef({ of, open, explain });
  latest.current = { of, open, explain };
  const take = useCallback(async (file: Blob) => {
    setTrouble(null);
    const canvas = await canvasOf(file, frame.current).catch(() => null);
    // Another video can have taken the place of this one by then.
    if (latest.current.of !== of) return;
    if (canvas) return latest.current.open(canvas);
    setTrouble("This browser cannot open that\u00a0picture.");
    latest.current.explain();
  }, [of, frame]);
  useEffect(() => { if (!explained) setTrouble(null); }, [explained]);
  useEffect(() => {
    if (of === undefined) return;
    const pasted = (e: ClipboardEvent) => {
      const file = [...(e.clipboardData?.files ?? [])].find((f) => f.type.startsWith("image/"));
      if (!file || inField(e.target) || (e.target instanceof Element && e.target.closest("dialog"))) return;
      e.preventDefault();
      void take(file);
    };
    document.addEventListener("paste", pasted);
    return () => document.removeEventListener("paste", pasted);
  }, [of, take]);
  if (of === undefined) return null;
  const paste = async () => {
    const { picture, refused } = await readClipboardPicture();
    if (picture) return take(picture);
    setTrouble(refused === "always" ? "This browser does not let Zuke read the\u00a0clipboard." : refused ? null : "There is no picture on the\u00a0clipboard.");
  };
  return (
    <div className="switch-row">
      {trouble ? <Problem>{trouble}</Problem> : "Read text in a\u00a0screenshot"}
      <span className="tools">
        {readsPictures() && <Tool name="Paste a screenshot" icon={ICON.paste} size={22} onClick={() => void paste()} />}
        <Tool name="Choose a picture" icon={ICON.picture} size={22} onClick={() => picker.current!.click()} />
      </span>
      <input ref={picker} type="file" accept="image/*" hidden onChange={(e) => { const file = e.target.files?.[0]; e.target.value = ""; if (file) void take(file); }} />
    </div>
  );
}
