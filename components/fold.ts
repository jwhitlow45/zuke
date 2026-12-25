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

/** What is around the box, up to the first element that scrolls, and everything after it that can move. */
function surroundings(box: HTMLElement) {
  const around: HTMLElement[] = [], others: HTMLElement[] = [];
  let scroller: Element = document.scrollingElement ?? document.documentElement;
  for (let el: HTMLElement = box; el !== document.body && el.parentElement; el = el.parentElement) {
    if (el !== box) {
      if (isScroller(el)) { scroller = el; break; }
      around.push(el);
    }
    for (let next = el.nextElementSibling; next; next = next.nextElementSibling) if (next instanceof HTMLElement) others.push(next);
  }
  return { around, others, scroller };
}

/** `box` holds one element, which clips, and that one the content. It is on the page and open, whichever way it goes. */
export function fold(box: HTMLElement, opens: boolean): Fold {
  const clip = box.firstElementChild as HTMLElement, content = clip.firstElementChild as HTMLElement;
  const style = getComputedStyle(box), timing = { duration: parseFloat(style.getPropertyValue("--fold-time")), easing: style.getPropertyValue("--fold-easing").trim(), fill: "both" as const, id: ID };
  const { around, others, scroller } = surroundings(box), at = scroller.scrollTop;
  const look = () => ({ box: box.offsetHeight, around: around.map((el) => el.getBoundingClientRect()), others: others.map((el) => el.getBoundingClientRect()), frame: scroller.getBoundingClientRect() });
  const open = look();
  box.style.display = "none";
  const shut = look(), scrolled = scroller.scrollTop !== at;
  box.style.display = "";
  if (scrolled) scroller.scrollTop = at;

  const animations: Animation[] = [];
  const run = (el: HTMLElement, property: "transform" | "clipPath" | "height", whenShut: string, whenOpen: string) => {
    // Another box can open or close at the same time, and then both move what is below them.
    const composite = property === "transform" && el.getAnimations().some((a) => a.id === ID) ? "add" : "replace";
    animations.push(el.animate({ [property]: opens ? [whenShut, whenOpen] : [whenOpen, whenShut] }, { ...timing, composite }));
  };
  const isSame = (a: number, b: number) => Math.abs(a - b) < 0.5;
  // A sheet grows upward, and a page scrolled to its end moves down when it gets shorter. Then what is above moves too, so the height goes step by step.
  const inPlace = !scrolled && around.every((_, i) => isSame(open.around[i]!.top, shut.around[i]!.top)) && (around.at(-1)?.parentElement === document.body || (isSame(open.frame.top, shut.frame.top) && isSame(open.frame.height, shut.frame.height)));
  if (inPlace) {
    const by = (y: number) => `translateY(${y}px)`;
    // The clip comes down like a blind while what is in it stays where it is.
    run(clip, "transform", by(-open.box), by(0));
    run(content, "transform", by(open.box), by(0));
    others.forEach((el, i) => {
      const [to, from] = [open.others[i]!, shut.others[i]!], y = from.top - to.top;
      const isSeen = [to, from].some((r) => r.bottom > -MARGIN && r.top < innerHeight + MARGIN);
      if (!isSame(y, 0) && isSeen) run(el, "transform", by(y), by(0));
    });
    around.forEach((el, i) => {
      const less = open.around[i]!.height - shut.around[i]!.height, look = getComputedStyle(el), painted = isPainted(look);
      if (less < 0.5 || (!painted && i > 0)) return;
      // Beside and above there is room for the outline of what is in focus.
      const inset = (bottom: number) => (painted ? `inset(0 0 ${bottom}px 0 round ${look.borderRadius})` : `inset(-20px -20px ${bottom}px -20px)`);
      run(el, "clipPath", inset(less), inset(0));
    });
  } else run(box, "height", "0px", `${open.box}px`);

  return {
    turn: () => animations.forEach((a) => a.reverse()),
    stop: () => animations.forEach((a) => a.cancel()),
    done: Promise.all(animations.map((a) => a.finished)),
  };
}
