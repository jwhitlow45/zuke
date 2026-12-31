/**
 * Where the focus goes when the page changes under it, for keyboards and
 * screen readers. After a tap it goes there too, without a ring: a phone does
 * not say whether somebody listens to it. A mouse is left alone, since the space
 * bar still plays the video there.
 */

let keys = false;
let pressed: { el: HTMLElement; at: number } | null = null;
const JUST_NOW = 1000;
const TAKES_FOCUS = "a[href], button:not(:disabled), input:not(:disabled, [hidden]), select:not(:disabled), textarea, [tabindex]";
/** A phone would open its keyboard or a list of choices. */
const A_FIELD = "input:not([type=checkbox], [type=radio], [type=range]), textarea, select";
const AWAY = "[inert], [hidden]";

/** Whether the last thing pressed was a key. */
export const byKeys = () => keys;

/** Whether the focus says anything to whoever uses this now. */
export const focusMatters = () => keys || matchMedia("(pointer: coarse)").matches;

/** Nothing has the focus, as after the button that had it is gone or cannot be pressed anymore. */
export const lost = () => !document.activeElement || document.activeElement === document.body;

/** What was pressed just now, and otherwise what has the focus. Safari gives a pressed button none. */
export const pressedOrFocused = (): HTMLElement | null =>
  pressed && !keys && Date.now() - pressed.at < JUST_NOW ? pressed.el : lost() ? null : (document.activeElement as HTMLElement);

/** Without a ring after a tap, until a key is pressed. */
export function focusOn(el: HTMLElement | null | undefined): void {
  if (!el?.isConnected || !focusMatters()) return;
  if (!keys) {
    if (el.matches(A_FIELD)) return;
    const loud = () => { delete el.dataset.quiet; el.removeEventListener("blur", loud); removeEventListener("keydown", loud, true); };
    el.dataset.quiet = "";
    el.addEventListener("blur", loud);
    addEventListener("keydown", loud, true);
  }
  el.focus({ preventScroll: !keys });
}

/** Safari before 17.4 cannot tell. */
const isShown = (el: Element) => el.checkVisibility?.({ visibilityProperty: true }) ?? true;

/** The heading of the page in front. */
const title = () => [...document.querySelectorAll<HTMLElement>(":is(main, [role=main]) h1")].find((h) => isShown(h) && !h.closest(AWAY));

export function focusOnPage(): void {
  const heading = title();
  if (!heading) return;
  heading.tabIndex = -1;
  focusOn(heading);
}

/** What had the focus last, or was pressed, and its place on the page: every element around it, from the inside out, and which child of that it was in. */
let last: Element | null = null;
let place: { parent: Element; index: number }[] = [];
function follow(el: Element) {
  last = el;
  place = [];
  for (let at = el; at.parentElement; at = at.parentElement) place.push({ parent: at.parentElement, index: [...at.parentElement.children].indexOf(at) });
}

/** The first thing in it that can have the focus. What cannot be undone is not a place to land on. */
const firstIn = (el: Element) =>
  [el, ...el.querySelectorAll(TAKES_FOCUS)].find((e): e is HTMLElement => e.matches(TAKES_FOCUS) && !e.matches(keys ? ".danger" : `.danger, ${A_FIELD}`) && !e.closest(AWAY) && isShown(e));

/** Around what goes away after a moment and is there again, as a player's buttons are. Moving on from one to the buttons beside it would keep those up. */
const COMES_BACK = "[data-comes-back]";

/** Goes on to whatever is in the place of what is gone: the next row of a list, the question a button turned into, or the row that was folded together. */
function goOn() {
  if (!last || !lost() || (last.isConnected && !last.closest(AWAY))) return;
  const around = place, comesBack = around.some(({ parent }) => parent.matches(COMES_BACK));
  last = null;
  if (comesBack || !focusMatters()) return;
  // Not before whoever closed something had the chance to say where it goes.
  requestAnimationFrame(() => requestAnimationFrame(() => {
    if (!lost()) return;
    for (const { parent, index } of around) {
      if (!parent.isConnected || parent.closest(AWAY)) continue;
      if (!parent.closest("main, [role=main], dialog")) break;
      const all = [...parent.children];
      const next = [...all.slice(index), ...all.slice(0, index).reverse()].map(firstIn).find(Boolean);
      if (!next) continue;
      // The way back comes before the title, so this is the start of another page.
      const heading = title();
      return heading && next.compareDocumentPosition(heading) & Node.DOCUMENT_POSITION_FOLLOWING ? focusOnPage() : focusOn(next);
    }
    focusOnPage();
  }));
}

if (typeof document !== "undefined") {
  addEventListener("pointerdown", () => { keys = false; last = null; }, true);
  addEventListener("keydown", () => { keys = true; }, true);
  addEventListener("click", (e) => {
    // A key and a screen reader on a computer both click without a pointer.
    if (e.detail === 0 && e.isTrusted) keys = true;
    const el = (e.target as Element).closest<HTMLElement>(TAKES_FOCUS);
    pressed = el && { el, at: Date.now() };
    if (el) follow(el);
  }, true);
  addEventListener("focusin", (e) => follow(e.target as Element), true);
  new MutationObserver(goOn).observe(document, { subtree: true, childList: true, attributes: true, attributeFilter: ["inert", "hidden"] });
}
