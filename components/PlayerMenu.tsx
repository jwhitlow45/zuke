"use client";

import { useCallback, useEffect, useRef, useState, type ComponentProps, type KeyboardEvent, type ReactNode } from "react";
import { SUBTITLE_SIZES } from "@/lib/subtitleSize";
import { BottomSheet } from "./BottomSheet";
import { byKeys, focusOn } from "./focus";
import { rove } from "./rove";
import { SubtitlesIcon, useScreen } from "./Screen";
import { Tool } from "./Tools";

/** Where the styles have a sheet come up from the bottom. */
const UPRIGHT_PHONE = "(pointer: coarse) and (max-aspect-ratio: 999/1000)";
/** The keys that go along the choices. */
const ALONG = /^(Arrow|Home$|End$)/;

/**
 * A button of a player that opens something over the picture. Pressing the
 * button, Escape, or anything else closes it, and so does the player when it
 * hides its buttons. A dialog needs more room than a small picture has, so on a
 * phone held upright it comes up from the bottom instead.
 */
export function PlayerPopup({ name, keys, says, role, shown = true, className, onOpen, children, popup }: {
  name: string; keys?: string; says: string; role: "menu" | "dialog"; shown?: boolean; className?: string;
  onOpen?: (open: boolean) => void; children: ReactNode;
  /** `back` closes it, and gives a keyboard its button back. */
  popup: (back: () => void) => ReactNode;
}) {
  const [open, setOpen] = useState(false), [inSheet, setInSheet] = useState(false);
  const full = Boolean(useScreen()?.full);
  const root = useRef<HTMLSpanElement>(null), told = useRef(onOpen);
  told.current = onOpen;
  const turn = useCallback((to: boolean) => { setOpen(to); told.current?.(to); }, []);
  const back = useCallback(() => { const keyed = root.current?.querySelector(".player-menu")?.contains(document.activeElement); turn(false); if (keyed) focusOn(root.current?.querySelector<HTMLElement>(".round") ?? null); }, [turn]);
  useEffect(() => { if (!shown && open) turn(false); }, [shown, open, turn]);
  useEffect(() => {
    if (!open) return;
    if (byKeys()) focusOn(root.current?.querySelector<HTMLElement>('[aria-checked="true"], [aria-current="true"], :checked') ?? null);
    const outside = (e: Event) => !root.current?.contains(e.target as Node);
    let pressed = false;
    // The press that closes it does not also start or stop the video. One on another button closes it with its click:
    // on an iPhone that click never came when the menu was already gone.
    const press = (e: PointerEvent) => { pressed = outside(e) && !(e.target as Element).closest("button, a"); if (pressed) turn(false); };
    const click = (e: MouseEvent) => { if (outside(e)) turn(false); };
    const key = (e: globalThis.KeyboardEvent) => { if (e.key !== "Escape") return; e.preventDefault(); e.stopPropagation(); back(); };
    window.addEventListener("pointerdown", press, true);
    window.addEventListener("click", click, true);
    window.addEventListener("keydown", key, true);
    return () => {
      window.removeEventListener("pointerdown", press, true);
      window.removeEventListener("click", click, true);
      window.removeEventListener("keydown", key, true);
      if (!pressed) return;
      const swallow = (e: MouseEvent) => { if ((e.target as Element).closest(".player-surface")) e.stopPropagation(); };
      window.addEventListener("click", swallow, { capture: true, once: true });
      setTimeout(() => window.removeEventListener("click", swallow, true), 700);
    };
  }, [open, turn, back]);
  // They would also move the video.
  const along = (e: KeyboardEvent) => { if (ALONG.test(e.key)) e.stopPropagation(); };
  return (
    <span ref={root} className="player-pick">
      {open && <div className={role === "menu" ? "player-menu" : "player-menu player-panel"} role={role} aria-label={name} onKeyDown={along}>{popup(back)}</div>}
      {inSheet && (
        <BottomSheet modal label={name} onClose={() => setInSheet(false)}>
          <h2 tabIndex={-1} ref={(el) => el?.setAttribute("autofocus", "")} className="sheet-title">{name}</h2>
          {popup(() => setInSheet(false))}
        </BottomSheet>
      )}
      <Tool name={name} keys={keys} className={className} aria-label={says} aria-haspopup={role} aria-expanded={open || inSheet} onClick={() => { if (role === "dialog" && !full && matchMedia(UPRIGHT_PHONE).matches) setInSheet(true); else turn(!open); }}>{children}</Tool>
    </span>
  );
}

/** Several choices in one row, since a list would not fit over the picture on a phone. */
export function PlayerMenu<T extends string | number>({ value, options, stays = false, onChoose, ...rest }: {
  value: T; options: { value: T; name: string; face: ReactNode }[];
  /** Whether it stays open after a choice, to try the next one. */
  stays?: boolean;
  onChoose: (value: T) => void;
} & Omit<ComponentProps<typeof PlayerPopup>, "role" | "popup">) {
  return (
    <PlayerPopup
      {...rest} role="menu"
      popup={(back) => (
        <div className="player-choices" onKeyDown={(e) => { rove(e); if (ALONG.test(e.key)) e.preventDefault(); }}>
          {options.map((o) => (
            <button key={o.name} type="button" role="menuitemradio" aria-checked={o.value === value} aria-label={o.name} title={o.name} tabIndex={o.value === value ? 0 : -1} onClick={() => { onChoose(o.value); if (!stays) back(); }}>{o.face}</button>
          ))}
        </div>
      )}
    />
  );
}

/** Subtitles off, or on in one of their sizes. */
export function SubtitlesMenu({ shown, onChoose, onOpen }: { shown?: boolean; onChoose?: () => void; onOpen?: (open: boolean) => void }) {
  const screen = useScreen(), subtitles = screen?.subtitles;
  if (!subtitles || (!screen.full && !subtitles.available)) return null;
  // In full screen it says why there are none.
  if (!subtitles.available) return <Tool name="Subtitles" keys="C" aria-pressed={false} onClick={() => { subtitles.toggle(); onChoose?.(); }}><SubtitlesIcon on={false} /></Tool>;
  const options = [{ value: -1, name: "Off", face: <SubtitlesIcon on={false} /> }, ...SUBTITLE_SIZES.map(({ name }, i) => ({ value: i, name, face: <span style={{ fontSize: 11 + i * 3.2 }}>A</span> }))];
  const value = subtitles.on ? subtitles.size : -1;
  return (
    <PlayerMenu name="Subtitles" keys="C" says={`Subtitles: ${options[value + 1]!.name}`} value={value} options={options} stays shown={shown} onOpen={onOpen} onChoose={(to) => { subtitles.choose(to < 0 ? null : to); onChoose?.(); }}>
      <SubtitlesIcon on={subtitles.on} />
    </PlayerMenu>
  );
}
