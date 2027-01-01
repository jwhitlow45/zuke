/** So long until something counts as held, and so far a finger may slip meanwhile. */
const HELD_MS = 420, SLIP = 10;
/** Letting go can end as a click on what was held, or on what came up under the finger. It comes within this time, if at all. */
const ENDING_MS = 400;

/** For a menu that comes up under a finger that holds something: what it slid on to, out of `choices`, is what it chose. */
export function sliding(choices: string) {
  let over: HTMLElement | null = null, from: { x: number; y: number } | null = null;
  const rest = (next: HTMLElement | null) => { if (next === over) return; over?.removeAttribute("data-over"); next?.setAttribute("data-over", ""); over = next; };
  return {
    /** The menu can come up right under the finger, which chooses nothing where it began. */
    began: (at: { x: number; y: number }) => { from = at; },
    moved: (e: Pick<PointerEvent, "clientX" | "clientY">) => {
      if (from && Math.hypot(e.clientX - from.x, e.clientY - from.y) <= SLIP) return rest(null);
      rest(document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>(choices) ?? null);
    },
    lifted: () => {
      const chosen = over;
      rest(null);
      // Safari lets nothing open another page after a finger was held. The menu stays there, and a tap opens it.
      if (chosen?.matches("[target=_blank]") && navigator.userActivation?.isActive === false) return;
      chosen?.click();
    },
    left: () => rest(null),
  };
}

/** As much of an event as is asked for here, whether React hands it over or the browser. */
type Press = Pick<PointerEvent, "clientX" | "clientY" | "button" | "ctrlKey" | "isPrimary" | "pointerId" | "pointerType" | "timeStamp" | "target">;
type Click = Pick<MouseEvent, "button" | "ctrlKey" | "timeStamp" | "target" | "preventDefault" | "stopPropagation">;

/**
 * Tells holding something from tapping it. `find` says what can be held at a
 * place, `held` is called while the finger is still down, `moved` as it goes on
 * from there, and `lifted` once it is gone. `byKey` is for the key that opens a
 * menu, which means the same as holding, and says whether there is one. Without
 * it that key stays the browser's own, as the right mouse button does.
 */
export function holding({ find, held, moved, lifted, byKey }: {
  find: (at: Element) => HTMLElement | null; held: (what: HTMLElement, at: { x: number; y: number }) => void;
  moved?: (e: Press) => void; lifted?: () => void; byKey?: (what: HTMLElement) => boolean;
}) {
  let press: { x: number; y: number; timer: ReturnType<typeof setTimeout> } | null = null;
  /** The finger that holds it is still down, or was lifted a moment ago. */
  let down = false;
  let letGo = -ENDING_MS;
  const end = () => { if (press) clearTimeout(press.timer); press = null; };
  /** Whether a click is only the end of holding. */
  const isEnding = (e: Pick<Click, "timeStamp">) => e.timeStamp - letGo < ENDING_MS;
  return {
    end, isEnding,
    onPointerDown: (e: Press) => {
      down = false;
      // Whatever is clicked from here on is a press of its own.
      letGo = -ENDING_MS;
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
      if (pressed || byKey!(what)) e.preventDefault();
    },
  };
}
