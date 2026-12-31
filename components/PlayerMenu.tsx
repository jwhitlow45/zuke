"use client";

import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { SUBTITLE_SIZES } from "@/lib/subtitleSize";
import { byKeys, focusOn } from "./focus";
import { rove } from "./rove";
import { SubtitlesIcon, useScreen } from "./Screen";
import { Tool } from "./Tools";

/** Where the styles have a sheet come up from the bottom. */
const UPRIGHT_PHONE = "(pointer: coarse) and (max-aspect-ratio: 999/1000)";

/**
 * A button of a player with several choices, which open in one row: a list
 * would not fit over the picture on a phone. Pressing the button, Escape, or
 * anything else closes it, and so does the player when it hides its buttons.
 */
export function PlayerMenu<T extends string | number | null>({ name, keys: key, says, value, options, stays = false, shown = true, className, also, sheet, onChoose, onOpen, children }: {
  name: string; keys?: string; says: string; value: T; options: { value: T; name: string; face: ReactNode }[];
  /** Whether it stays open after a choice, to try the next one. */
  stays?: boolean; shown?: boolean; className?: string;
  /** A switch under the choices. */
  also?: { name: string; on: boolean; disabled: boolean; onChange: (on: boolean) => void };
  /** Opens instead on a phone held upright, which has room for it below the video. */
  sheet?: (close: () => void) => ReactNode;
  onChoose: (value: T) => void; onOpen?: (open: boolean) => void; children: ReactNode;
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
    if (byKeys()) focusOn(root.current?.querySelector<HTMLElement>('[aria-checked="true"]') ?? null);
    const outside = (e: Event) => !root.current?.contains(e.target as Node);
    let pressed = false;
    // The press that closes it does not also start or stop the video.
    const press = (e: PointerEvent) => { pressed = outside(e); if (pressed) turn(false); };
    const key = (e: globalThis.KeyboardEvent) => { if (e.key !== "Escape") return; e.preventDefault(); e.stopPropagation(); back(); };
    window.addEventListener("pointerdown", press, true);
    window.addEventListener("keydown", key, true);
    return () => {
      window.removeEventListener("pointerdown", press, true);
      window.removeEventListener("keydown", key, true);
      if (!pressed) return;
      const swallow = (e: MouseEvent) => { if ((e.target as Element).closest(".player-surface")) e.stopPropagation(); };
      window.addEventListener("click", swallow, { capture: true, once: true });
      setTimeout(() => window.removeEventListener("click", swallow, true), 700);
    };
  }, [open, turn, back]);
  // The keys that go along the choices would also move the video.
  const keys = (e: KeyboardEvent<HTMLElement>) => { rove(e); if (e.key.startsWith("Arrow") || e.key === "Home" || e.key === "End") { e.preventDefault(); e.stopPropagation(); } };
  return (
    <span ref={root} className="player-pick">
      {open && (
        <span className="player-menu" role="menu" aria-label={name} onKeyDown={keys}>
          <span className="player-choices">
            {options.map((o) => (
              <button key={o.name} type="button" role="menuitemradio" aria-checked={o.value === value} aria-label={o.name} title={o.name} tabIndex={o.value === value ? 0 : -1} onClick={() => { onChoose(o.value); if (!stays) back(); }}>{o.face}</button>
            ))}
          </span>
          {also && <button type="button" role="menuitemcheckbox" className="player-also" aria-checked={also.on} disabled={also.disabled} tabIndex={-1} onClick={() => also.onChange(!also.on)}>{also.name}<span className="switch" /></button>}
        </span>
      )}
      {inSheet && sheet?.(() => setInSheet(false))}
      <Tool name={name} keys={key} className={className} aria-label={says} aria-haspopup="menu" aria-expanded={open || inSheet} onClick={() => { if (sheet && !full && matchMedia(UPRIGHT_PHONE).matches) setInSheet(true); else turn(!open); }}>{children}</Tool>
    </span>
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
