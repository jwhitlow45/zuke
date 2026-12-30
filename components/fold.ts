import { calm } from "./calm";

/**
 * Opens and closes a box on a page. The page is laid out once, as it will be,
 * and the rest is moved into place by transforms, which a phone's graphics chip
 * does by itself. Animating the height would lay out and paint everything below
 * the box for every frame, and Safari does that at half the rate of the screen.
 */

const MARGIN = 200, ID = "fold";

export type Fold = {
  /** Goes the other way from wherever it is. */
  turn: () => void;
  /** Leaves everything where the page has it. */
  stop: () => void;
  done: Promise<unknown>;
};

const isScroller = (el: Element) => /auto|scroll/.test(getComputedStyle(el).overflowY);
const isPainted = ({ backgroundColor, borderBottomWidth }: CSSStyleDeclaration) => parseFloat(borderBottomWidth) > 0 || !/^(transparent|rgba\(.*, 0\))$/.test(backgroundColor);
const isSame = (a: number, b: number) => Math.abs(a - b) < 0.5;
/** Whether it is on its way to its place. What else moves it meanwhile has to add to that. */
export const isMoving = (el: Element) => el.getAnimations().some((a) => a.id === ID);
/** A sheet that ends where the screen does only comes up further when it grows. */
const endsBelow = ({ bottom }: DOMRect) => bottom > innerHeight - 1;
const timingOf = (style: CSSStyleDeclaration) => ({ duration: parseFloat(style.getPropertyValue("--fold-time")), easing: style.getPropertyValue("--fold-easing").trim(), fill: "both" as const, id: ID });
type Timing = ReturnType<typeof timingOf>;

// Something else can move the same thing at the same time, such as another box that closes. Then it goes as far as both say.
const move = (el: HTMLElement, y: [number, number], timing: Timing) => el.animate({ transform: y.map((y) => `translateY(${y}px)`) }, { ...timing, composite: el.getAnimations().length ? "add" : "replace" });
/** Cuts off the end of something. As a length of its own, because lengths add up and clips do not. */
function cut(el: HTMLElement, by: [number, number], timing: Timing) {
  const look = getComputedStyle(el);
  // Beside and above there is room for the outline of what is in focus.
  if (!el.style.clipPath) el.style.clipPath = isPainted(look) ? `inset(0 0 var(--cut) 0 round ${look.borderRadius})` : "inset(-20px -20px var(--cut) -20px)";
  return el.animate({ "--cut": by.map((y) => `${y}px`) }, { ...timing, composite: "add" });
}
/** How much taller than their place things are laid out, for as long as a box above them opens or closes. */
const stretched = new WeakMap<HTMLElement, number>();
function stretch(el: HTMLElement, by: number) {
  const more = (stretched.get(el) ?? 0) + by;
  stretched.set(el, more);
  el.style.height = more > 0.5 ? `calc(100% + ${more}px)` : "";
}
/**
 * Something that fills the room under the box, marked with `data-gives`, gives
 * way at its top and still ends in the same place. What is drawn there is its
 * last child. It is as tall as it gets for the time being, and moves down
 * behind its own last line, which stays.
 */
function give(place: HTMLElement, [from, to]: [DOMRect, DOMRect], both: (whenShut: number, whenOpen: number) => [number, number], timing: Timing) {
  const el = place.lastElementChild as HTMLElement, end = el.lastElementChild as HTMLElement;
  const down = to.top - from.top, less = from.height - to.height;
  stretch(el, less);
  return { animations: [move(el, both(-down, 0), timing), cut(el, both(0, less), timing), move(end, both(0, -less), timing)], stop: () => stretch(el, -less) };
}
function stop(animations: Animation[]) {
  for (const animation of animations) {
    const el = (animation.effect as KeyframeEffect).target as HTMLElement;
    animation.cancel();
    if (!isMoving(el)) el.style.clipPath = "";
  }
}

/**
 * What is around the box, and everything beside those that can move. `whole` is
 * what moves when the box pushes upward: a sheet, which stands on the end of
 * the screen or in its middle, or a page scrolled to its end, which has less to
 * scroll once the box is shut.
 */
function surroundings(box: HTMLElement) {
  const around: HTMLElement[] = [], inside: HTMLElement[] = [], outside: HTMLElement[] = [];
  const sheet = box.closest<HTMLElement>(".sheet"), page = box.closest<HTMLElement>("main");
  let scroller: Element | null = null, whole = sheet;
  for (let el: HTMLElement = box; el !== document.body && el.parentElement; el = el.parentElement) {
    if (el !== box) {
      if (isScroller(el)) scroller = el;
      if (scroller && !sheet) break;
      around.push(el);
      if (el === sheet) break;
      // A sheet inside would leave its place on the screen if the page moved.
      if (el === page && !page.querySelector(".sheet")) { whole = page; break; }
    }
    for (let next = el.nextElementSibling; next; next = next.nextElementSibling) if (next instanceof HTMLElement) inside.push(next);
  }
  if (whole && whole === page) for (let el: HTMLElement = page; el !== document.body && el.parentElement; el = el.parentElement) for (const next of el.parentElement.children) if (next !== el && next instanceof HTMLElement) outside.push(next);
  return { around, inside, outside, whole, scroller };
}

/** `box` holds one element, which clips, and that one the content. It is on the page and open, whichever way it goes. */
export function fold(box: HTMLElement, opens: boolean): Fold {
  const clip = box.firstElementChild as HTMLElement, content = clip.firstElementChild as HTMLElement;
  const timing = timingOf(getComputedStyle(box)), { around, inside, outside, whole, scroller } = surroundings(box), scrolls = scroller ?? document.scrollingElement ?? document.documentElement, at = scrolls.scrollTop;
  const rects = (list: HTMLElement[]) => list.map((el) => el.getBoundingClientRect());
  const look = () => ({ box: box.offsetHeight, around: rects(around), inside: rects(inside), outside: rects(outside), frame: scroller?.getBoundingClientRect() });
  const open = look();
  box.style.display = "none";
  const shut = look(), scrolled = scrolls.scrollTop !== at;
  box.style.display = "";
  if (scrolled) scrolls.scrollTop = at;

  const both = <T>(whenShut: T, whenOpen: T): [T, T] => (opens ? [whenShut, whenOpen] : [whenOpen, whenShut]);
  const animations: Animation[] = [], after: (() => void)[] = [];
  /** How much lower all of it is when shut. */
  const lower = whole ? shut.around.at(-1)!.top - open.around.at(-1)!.top : 0;
  // What is above the box in a scroller of its own can move as well, at its end or when it is not as tall. That is rare, and the height goes step by step.
  const inPlace = around.every((_, i) => isSame(shut.around[i]!.top - open.around[i]!.top, lower)) && (scroller ? !scrolled && (whole || (isSame(open.frame!.top, shut.frame!.top) && isSame(open.frame!.height, shut.frame!.height))) : whole || !scrolled);
  if (inPlace) {
    // The clip comes down like a blind while what is in it stays where it is.
    animations.push(move(clip, both(-open.box, 0), timing), move(content, both(open.box, 0), timing));
    const follow = (list: HTMLElement[], when: { open: DOMRect[]; shut: DOMRect[] }, lower: number) => list.forEach((el, i) => {
      const [to, from] = [when.open[i]!, when.shut[i]!], y = from.top - to.top - lower;
      if (el.hasAttribute("data-gives") && from.height - to.height > 0.5) {
        const given = give(el, [from, to], both, timing);
        animations.push(...given.animations);
        after.push(given.stop);
        return;
      }
      const isSeen = [to, from].some((r) => r.bottom > -MARGIN && r.top < innerHeight + MARGIN);
      if (!isSame(y, 0) && isSeen) animations.push(move(el, both(y, 0), timing));
    });
    follow(inside, { open: open.inside, shut: shut.inside }, lower);
    follow(outside, { open: open.outside, shut: shut.outside }, 0);
    around.forEach((el, i) => {
      const less = open.around[i]!.height - shut.around[i]!.height;
      if (less < 0.5 || (el === whole && endsBelow(open.around[i]!)) || (i > 0 && !isPainted(getComputedStyle(el)))) return;
      animations.push(cut(el, both(less, 0), timing));
    });
    if (whole && !isSame(lower, 0)) animations.push(move(whole, both(lower, 0), timing));
  } else animations.push(box.animate({ height: both("0px", `${open.box}px`) }, timing));

  return {
    turn: () => animations.forEach((a) => a.reverse()),
    stop: () => { stop(animations); for (const back of after.splice(0)) back(); },
    done: Promise.all(animations.map((a) => a.finished)),
  };
}

/** Runs what makes a sheet taller or shorter, and lets its edges go there. */
export function resize(sheet: HTMLElement | null | undefined, change: () => void): void {
  if (!sheet || calm()) return change();
  const from = sheet.getBoundingClientRect();
  change();
  const to = sheet.getBoundingClientRect(), timing = timingOf(getComputedStyle(sheet)), more = to.height - from.height;
  if (isSame(more, 0)) return;
  const animations = [move(sheet, [from.top - to.top, 0], timing)];
  if (more > 0 && !endsBelow(to)) animations.push(cut(sheet, [more, 0], timing));
  Promise.all(animations.map((a) => a.finished)).then(() => stop(animations), () => {});
}
