"use client";

import { useLayoutEffect, useRef, useState, type MouseEvent } from "react";
import { flushSync } from "react-dom";
import { dayLabel, duration, plural } from "@/lib/format";
import { languageName } from "@/lib/languages";
import { firstOf, milestoneName, pilesOf, type Ahead, type Milestone, type MilestoneKind, type Pile } from "@/lib/milestones";
import { C } from "@/lib/theme";
import { Badge } from "./Badge";
import { calm } from "./calm";
import { Icon, ICON } from "./Icon";
import { wobble } from "./Lively";
import { Chevron } from "./ui";

const PILES: Record<MilestoneKind, string> = { days: "Streak", hours: "Time", words: "Words" };
/** How many lie under the newest badge and still show. */
const UNDER = 2;
const NEXT = "next";
const idOf = (m: Milestone) => `${m.language}${m.count}`;
const leftOf = ({ kind, left }: Ahead) => `${kind === "hours" ? duration(left * 3600) : kind === "days" ? plural(left, "day") : left.toLocaleString("en")} to\u00a0go`;

/** What was reached, as badges that pile up. A tap on a pile lays its badges out where the piles were, so nothing below moves. */
export function Milestones({ reached, ahead, thisYear }: { reached: Milestone[]; ahead: Ahead[]; thisYear: string }) {
  const [open, setOpen] = useState<MilestoneKind | null>(null);
  /** On their way back into the pile. */
  const [leaving, setLeaving] = useState(false);
  const stage = useRef<HTMLDivElement>(null), row = useRef<HTMLOListElement>(null), title = useRef<HTMLButtonElement>(null);
  const byKeys = useRef(false);
  const piles = pilesOf(reached, ahead), chosen = piles.find((p) => p.kind === open);
  const pileOf = (kind: MilestoneKind) => stage.current!.querySelector<HTMLElement>(`[data-kind="${kind}"]`)!;

  // Before the page is painted, or the badges would show in their places for a moment.
  useLayoutEffect(() => {
    if (!open || !row.current) return;
    row.current.scrollLeft = row.current.scrollWidth;
    if (byKeys.current) title.current?.focus({ preventScroll: true });
    if (!calm()) fly(row.current, pileOf(open), "out");
  }, [open]);

  const show = (kind: MilestoneKind, e: MouseEvent) => { byKeys.current = e.detail === 0; setOpen(kind); };
  const close = async (e: MouseEvent) => {
    if (!open || leaving || !row.current) return;
    const pile = pileOf(open), withKeys = e.detail === 0;
    if (!calm()) {
      setLeaving(true);
      await fly(row.current, pile, "back");
    }
    flushSync(() => { setOpen(null); setLeaving(false); });
    if (!calm()) wobble(pile.firstElementChild!);
    if (withKeys) pile.focus({ preventScroll: true });
  };

  return (
    <section>
      <h3 style={{ fontSize: 17, marginBottom: 8 }}>
        {open && !leaving
          ? <button ref={title} type="button" className="title-back pop-in" onClick={close}><Icon d={ICON.back} size={17} weight={2.6} /><span className="sr-only">Back from </span>{PILES[open]}</button>
          : "Milestones"}
      </h3>
      <div ref={stage} className="piles-stage">
        <div className="piles" data-open={open ? (leaving ? "leaving" : "") : undefined} inert={open !== null}>
          {piles.map(({ kind, badges, next }) => {
            const top = badges.at(-1);
            return (
              <button key={kind} type="button" className="pile" data-kind={kind} data-chosen={open === kind || undefined} disabled={!top && !next} onClick={(e) => show(kind, e)}>
                <span className="pile-badges" aria-hidden>
                  {badges.slice(0, -1).slice(-UNDER).reverse().map((m, i) => <span key={idOf(m)} data-badge={idOf(m)} className="under" data-side={i ? "right" : "left"}><Badge kind={kind} count={m.count} size={58} /></span>)}
                  <span data-badge={top ? idOf(top) : NEXT} className="hop">{top ? <Badge kind={kind} count={top.count} size={80} /> : <Badge kind={kind} count={next?.count ?? firstOf(kind)} size={80} share={next?.share ?? 0} />}</span>
                </span>
                {top && <span className="sr-only">{milestoneName(top)}, </span>}
                <strong>{PILES[kind]}{(top || next) && <Chevron />}</strong>
                <span>{next ? leftOf(next) : top ? dayLabel(top.day) : "None yet"}</span>
              </button>
            );
          })}
        </div>
        {chosen && <Row ref={row} pile={chosen} thisYear={thisYear} leaving={leaving} onClick={close} />}
      </div>
    </section>
  );
}

/** Every badge of a pile in the order it was earned, and then the next one, filled as far as it has come. The newest are in view, and the older ones a swipe away. */
function Row({ ref, pile: { kind, badges, next }, thisYear, leaving, onClick }: { ref: React.Ref<HTMLOListElement>; pile: Pile; thisYear: string; leaving: boolean; onClick: (e: MouseEvent) => void }) {
  const languages = new Set([...badges, ...(next ? [next] : [])].map((m) => m.language)).size > 1;
  const item = (id: string, m: Milestone | Ahead, under: string, share?: number) => (
    <li key={id}>
      <span data-badge={id} aria-hidden><span><Badge kind={kind} count={m.count} size={72} share={share} /></span></span>
      <span className="sr-only">{milestoneName(m)}, </span>
      {languages && m.language && <span style={{ color: C.text }}>{languageName(m.language)}</span>}
      <span>{under}</span>
    </li>
  );
  return (
    <ol ref={ref} className="badge-row scroll-x" tabIndex={0} aria-label={PILES[kind]} data-returns={leaving || undefined} onClick={onClick}>
      {[...badges].sort((a, b) => a.day.localeCompare(b.day)).map((m) => item(idOf(m), m, dayLabel(m.day, { month: "short", day: "numeric", ...(m.day.startsWith(thisYear) ? {} : { year: "numeric" }) })))}
      {next && item(NEXT, next, leftOf(next), next.share)}
    </ol>
  );
}

const middle = (el: Element) => { const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; };

/** Sends the badges from where they lie in the pile to their places in the row, or back. Those that show in the pile come from exactly there, so one turns into the other unseen. */
function fly(row: HTMLElement, pile: HTMLElement, way: "out" | "back"): Promise<unknown> {
  const lying = new Map([...pile.querySelectorAll<HTMLElement>("[data-badge]")].map((el) => [el.dataset.badge, el]));
  const top = pile.querySelector(".hop")!, spots = [...row.querySelectorAll<HTMLElement>("[data-badge]")];
  const flights = spots.map((spot, i) => {
    const badge = spot.firstElementChild as HTMLElement, mine = lying.get(spot.dataset.badge), after = spots.length - 1 - i;
    const from = middle(spot), to = middle(mine ?? top), turn = mine?.dataset.side ? (mine.dataset.side === "left" ? -16 : 16) : 0;
    // The one still to be earned was never in the pile, so it grows where it stands.
    const inPile = !mine && spot.dataset.badge === NEXT ? "scale(.3)" : `translate(${to.x - from.x}px, ${to.y - from.y}px) rotate(${turn}deg) scale(${mine ? mine.offsetWidth / spot.offsetWidth : 0.6})`;
    spot.parentElement!.style.zIndex = mine === top ? "2" : mine ? "1" : "0";
    if (way === "out") return badge.animate(
      { transform: [inPile, "none"], opacity: mine ? [1, 1] : [0, 1, 1] },
      { duration: 560, delay: mine || spot.dataset.badge !== NEXT ? Math.min(after, 6) * 30 : 260, easing: "cubic-bezier(.3, 1.4, .5, 1)", fill: "backwards" },
    );
    // From wherever it is, as it may still be on its way out.
    const { transform, opacity } = getComputedStyle(badge);
    badge.getAnimations().forEach((a) => a.cancel());
    return badge.animate({ transform: [transform, inPile], opacity: mine ? [opacity, 1] : [opacity, opacity, 0] }, { duration: 320, easing: "cubic-bezier(.5, 0, .3, 1)", fill: "forwards" });
  });
  // The faded edge would lie over a pile at the side.
  row.toggleAttribute("data-moving", true);
  return Promise.all(flights.map((f) => f.finished)).then(() => row.toggleAttribute("data-moving", false), () => {});
}
