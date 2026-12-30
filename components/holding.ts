/** So long until something counts as held, and so far a finger may slip meanwhile. */
const HELD_MS = 420, SLIP = 10;
/** Letting go can end as a click on what was held, or on what came up under the finger. It comes within this time, if at all. */
const ENDING_MS = 400;

/** As much of an event as is asked for here, whether React hands it over or the browser. */
type Press = Pick<PointerEvent, "clientX" | "clientY" | "button" | "ctrlKey" | "isPrimary" | "pointerId" | "pointerType" | "timeStamp" | "target">;
type Click = Pick<MouseEvent, "button" | "ctrlKey" | "timeStamp" | "target" | "preventDefault" | "stopPropagation">;

/**
 * Tells holding something from tapping it. `find` says what can be held at a
 * place, `held` is called while the finger is still down, `moved` as it goes on
 * from there, and `lifted` once it is gone. `byKey` is for the key that opens a
 * menu, which means the same as holding. Without it, that key and the right
 * mouse button stay the browser's own.
 */
export function holding({ find, held, moved, lifted, byKey }: {
  find: (at: Element) => HTMLElement | null; held: (what: HTMLElement, at: { x: number; y: number }) => void;
  moved?: (e: Press) => void; lifted?: () => void; byKey?: (what: HTMLElement) => void;
}) {
  let press: { x: number; y: number; timer: ReturnType<typeof setTimeout> } | null = null;
  /** The finger that holds it is still down. */
  let down = false;
  let letGo = -ENDING_MS;
  const end = () => { if (press) clearTimeout(press.timer); press = null; };
  /** Whether a click is only the end of holding. */
  const isEnding = (e: Pick<Click, "timeStamp">) => e.timeStamp - letGo < ENDING_MS;
  return {
    end, isEnding,
    onPointerDown: (e: Press) => {
      down = false;
      const what = find(e.target as Element), { clientX: x, clientY: y } = e;
      if (!what || e.button !== 0 || e.ctrlKey || !e.isPrimary) return;
      end();
      press = { x, y, timer: setTimeout(() => {
        press = null;
        down = true;
        // A mouse would speak to whatever it is over by then.
        if (e.pointerType === "mouse") what.setPointerCapture(e.pointerId);
        navigator.vibrate?.(8);
        held(what, { x, y });
      }, HELD_MS) };
    },
    onPointerMove: (e: Press) => {
      if (press && Math.hypot(e.clientX - press.x, e.clientY - press.y) > SLIP) end();
      if (down) moved?.(e);
    },
    onPointerUp: (e: Press) => {
      end();
      if (!down) return;
      down = false;
      letGo = e.timeStamp;
      lifted?.();
    },
    onPointerCancel: () => { end(); down = false; },
    // Letting go is not a tap.
    onClickCapture: (e: Click) => { if (isEnding(e)) { e.preventDefault(); e.stopPropagation(); } },
    onContextMenu: (e: Click) => {
      const what = find(e.target as Element);
      if (!what || e.button === 2 || e.ctrlKey) return;
      const pressed = press !== null || down;
      if (!pressed && !byKey) return;
      // A phone's own menu for links, or the key for one.
      e.preventDefault();
      if (!pressed) byKey!(what);
    },
  };
}
