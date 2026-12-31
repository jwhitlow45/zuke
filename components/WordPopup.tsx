"use client";

import { useEffect, useLayoutEffect, useRef, type ReactNode, type RefObject } from "react";
import { NARROW, placeAt, sideOf, type Side } from "@/lib/popup";
import { byKeys, focusOn, lost, pressedOrFocused } from "./focus";
import { ICON } from "./Icon";
import { useShown } from "./Stage";
import { Tool } from "./Tools";

/** As in the styles: a computer's screen, with the transcript beside the video or under a big one. */
export const HAS_ROOM = "(min-width: 820px) and (min-aspect-ratio: 1/1) and (min-height: 600px)";

/** After the last scroll event, before it counts as having come to rest. */
const AT_REST = 120;
/** From the edge of the window. */
const EDGE = 12;
/**
 * What is used along with an open word. Pressing the video or moving the bar beside it is not a way to close it, and the
 * list of words opens others. A link leads to another page, where closing it would start the video.
 */
const ALONG = ".screen, .divider, .sheet, a[href]";

/**
 * A word from a transcript, at its line. It never covers that line or the
 * video, which YouTube does not allow. One is made for each word, so a press on
 * another word replaces it.
 */
export function WordPopup({ line, byRow = false, list, onClose, children }: {
  line: number;
  /** For a line taller than the list, as a page of text in a picture can be: only the row with the word stays free. */
  byRow?: boolean; list: RefObject<HTMLElement | null>; onClose: () => void; children: ReactNode;
}) {
  const popup = useRef<HTMLDivElement>(null);
  const done = useRef(onClose);
  done.current = onClose;
  /** What a key was pressed on to open it, for the focus to go into it once it can be seen, and back after. */
  const from = useRef<HTMLElement | null>(null);

  useLayoutEffect(() => {
    const el = popup.current!, box = list.current, card = box?.closest("section"), around = box?.closest<HTMLElement>(".watch");
    if (!box || !card || !around) return;
    let side: Side | null = null, resting: ReturnType<typeof setTimeout> | undefined;
    const pressed = pressedOrFocused();
    from.current = byKeys() && !el.contains(pressed) ? pressed : null;
    let waits = from.current !== null;
    const place = () => {
      const row = box.querySelector<HTMLElement>(`[data-line="${line}"]`), seen = box.getBoundingClientRect(), whole = row?.getBoundingClientRect();
      const active = row?.querySelector('[data-active="true"]') ?? row, word = active?.getBoundingClientRect();
      const at = byRow && whole && word ? new DOMRect(whole.left, word.top, whole.width, word.height) : whole;
      const there = at !== undefined && at.bottom > seen.top + 1 && at.top < seen.bottom - 1;
      el.hidden = !there;
      if (!there) { side = null; return; }
      const text = [...row!.querySelectorAll("[data-index]")].map((w) => w.getBoundingClientRect()).filter((w) => !byRow || (w.bottom > at.top && w.top < at.bottom)).map((w) => w.right);
      const all = around.getBoundingClientRect(), lines = card.getBoundingClientRect();
      const measured = { left: at.left, right: at.right, top: Math.max(at.top, seen.top), bottom: Math.min(at.bottom, seen.bottom), text: Math.max(word!.right, ...text), word: word!.left };
      // Over a narrow transcript it goes on into the empty edge of the page.
      const room = { left: lines.left, right: Math.max(all.right, Math.min(innerWidth - EDGE, lines.left + NARROW)), top: lines.top, bottom: Math.min(all.bottom + EDGE, innerHeight - EDGE) };
      side ??= sideOf(measured, room);
      const { left, width, tall, ...edge } = placeAt(side, measured, room);
      Object.assign(el.style, {
        left: `${left - all.left}px`, width: `${width}px`, maxHeight: `${tall}px`,
        top: "top" in edge ? `${edge.top - all.top}px` : "auto", bottom: "bottom" in edge ? `${all.bottom - edge.bottom}px` : "auto",
        transformOrigin: side === "beside" ? `0 ${measured.top - room.top + 20}px` : `${Math.max(0, word!.left + word!.width / 2 - left)}px ${side === "below" ? 0 : "100%"}`,
      });
      if (waits) focusOn(el.querySelector<HTMLElement>(".word-popup-close"));
      waits = false;
    };
    // A line opened from the list of words can be far away. On which side of it there is room shows once it is where it stays.
    const scrolled = () => { clearTimeout(resting); if (side) place(); else resting = setTimeout(place, AT_REST); };
    const again = () => { side = null; place(); };
    place();
    const resized = new ResizeObserver(again);
    resized.observe(box);
    // Bigger letters or kana over them make the lines taller, not their box.
    if (box.children[line]) resized.observe(box.children[line]);
    box.addEventListener("scroll", scrolled, { passive: true });
    window.addEventListener("resize", again);
    return () => { clearTimeout(resting); resized.disconnect(); box.removeEventListener("scroll", scrolled); window.removeEventListener("resize", again); };
  }, [line, byRow, list]);

  useEffect(() => () => {
    const back = from.current;
    requestAnimationFrame(() => { if (lost()) focusOn(back); });
  }, []);

  // It stays while another page is in front, and what is pressed there is not about it.
  const shown = useShown();
  useEffect(() => {
    if (!shown) return;
    const el = popup.current!;
    let began: EventTarget | null = null, waiting: ReturnType<typeof setTimeout> | undefined;
    const press = (e: PointerEvent) => { began = e.target; };
    const click = (e: MouseEvent) => {
      const at = e.target as Element;
      // Text marked in it can end outside.
      if (el.contains(at) || (began instanceof Node && el.contains(began)) || at.closest(ALONG)) return;
      // Pressing another word has replaced this one by then.
      waiting = setTimeout(() => done.current());
    };
    // Before anything else hears it, because a list of words left open would close as well.
    const key = (e: KeyboardEvent) => { if (e.key !== "Escape") return; e.stopPropagation(); done.current(); };
    window.addEventListener("pointerdown", press, true);
    window.addEventListener("click", click, true);
    window.addEventListener("keydown", key, true);
    return () => { clearTimeout(waiting); window.removeEventListener("pointerdown", press, true); window.removeEventListener("click", click, true); window.removeEventListener("keydown", key, true); };
  }, [shown]);

  return (
    <div ref={popup} className="word-popup" role="dialog" aria-label="Dictionary">
      <Tool name="Close" icon={ICON.cross} className="word-popup-close" onClick={onClose} />
      <div className="sheet-body">{children}</div>
    </div>
  );
}
