"use client";

import { useEffect, type RefObject } from "react";

/** Long enough for the click to be over, and short enough for the next key to be Zuke's again. */
const GIVEN_BACK_MS = 400;
const JUST_NOW_MS = 300;

/**
 * A click in another site's player takes the keyboard along, and that site then
 * hears every key instead of Zuke. This takes it back, unless somebody went in
 * there with the Tab key to use the buttons of the player itself.
 *
 * It is also the one sign of a press in there: the page hears nothing else of
 * it, and hears of the next one only if it has had the keyboard in between.
 */
export function useOwnKeys(frame: RefObject<HTMLElement | null>, on: boolean, pressed: RefObject<() => void>) {
  useEffect(() => {
    if (!on) return;
    let tabbed = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const key = (e: KeyboardEvent) => { if (e.key === "Tab") tabbed = Date.now(); };
    const inside = () => { const at = document.activeElement; return at?.tagName === "IFRAME" && frame.current?.contains(at); };
    const left = () => {
      const byTab = Date.now() - tabbed < JUST_NOW_MS;
      clearTimeout(timer);
      // Firefox says where the keyboard went only after this.
      timer = setTimeout(() => {
        if (!inside()) return;
        pressed.current();
        if (!byTab) timer = setTimeout(() => { if (inside()) frame.current?.focus({ preventScroll: true }); }, GIVEN_BACK_MS);
      });
    };
    document.addEventListener("keydown", key, true);
    window.addEventListener("blur", left);
    return () => { document.removeEventListener("keydown", key, true); window.removeEventListener("blur", left); clearTimeout(timer); };
  }, [frame, on, pressed]);
}
