"use client";

import { useLayoutEffect, type RefObject } from "react";

/** As narrow as the options can be, and from the video and the edge of the window. */
const NARROW = 300, WIDE = 340, GAP = 16, EDGE = 12;
/** From the edges of the picture it opens over. */
const INSIDE = 10;
/** Enough to choose from without much scrolling. Over a smaller picture it goes on over what is below. */
const ENOUGH = 380;
const UNDER = 8;

/**
 * On a computer, a menu or a word that opens leaves a video and the transcript
 * below it where they are. It goes into the empty edge of the window. Where that
 * is too narrow, it is drawn over the picture (`over`), or for a player that
 * allows nothing on top of it, over what is below. With only one line there is
 * nothing below, so there the video makes room. The styles do the rest.
 */
export function useSheetPlace(frame: RefObject<HTMLElement | null>, view: "below" | "line" | null, over: boolean) {
  useLayoutEffect(() => {
    const el = frame.current, picture = el?.querySelector(".screen-place");
    if (!el || !picture || !view) return;
    const place = () => {
      // Making room changes what is measured here. Taken off the others, they would open anew.
      if (el.dataset.place === "column") delete el.dataset.place;
      const all = el.getBoundingClientRect(), video = picture.getBoundingClientRect(), edge = document.documentElement.clientWidth - all.right - GAP - EDGE;
      const [where, tall] = edge >= NARROW ? ["edge", all.height]
        : over ? ["over", Math.max(video.height - 2 * INSIDE, Math.min(ENOUGH, all.bottom - video.top - 2 * INSIDE))]
        : view === "below" ? ["under", all.bottom - video.bottom - UNDER]
        : ["column", all.height];
      el.dataset.place = where;
      el.style.setProperty("--sheet-tall", `${tall}px`);
      el.style.setProperty("--sheet-top", `${video.top - all.top + INSIDE}px`);
      el.style.setProperty("--sheet-wide", `${Math.min(WIDE, edge)}px`);
    };
    place();
    const resized = new ResizeObserver(place);
    resized.observe(el);
    resized.observe(picture);
    window.addEventListener("resize", place);
    return () => {
      resized.disconnect();
      window.removeEventListener("resize", place);
      delete el.dataset.place;
      for (const name of ["--sheet-tall", "--sheet-top", "--sheet-wide"]) el.style.removeProperty(name);
    };
  }, [frame, view, over]);
}
