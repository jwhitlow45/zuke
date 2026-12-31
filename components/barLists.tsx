"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useId, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { duration, plural } from "@/lib/format";
import { WAYS, type PlaceTotals, type Totals as Sum, type Way } from "@/lib/places";
import { C, muted } from "@/lib/theme";
import { calm } from "./calm";
import { Chevron } from "./ui";
import { SETTLE } from "./useBarSlide";

const wholeOf = (s: Sum) => s.seconds + s.uncounted;

/**
 * Rows that change places slide there instead of jumping, as when the graph above
 * picks another day and its list replaces the last one. New rows fade in. A row
 * caught halfway by the next change starts again from where it is on screen.
 * `keep` is how many rows to leave room for, so the cards below never move.
 */
function useGlide(list: RefObject<HTMLElement | null>, keep: number) {
  const was = useRef(new Map<string, number>());
  const first = useRef(true);
  useLayoutEffect(() => {
    const el = list.current;
    if (!el) return;
    const rows = [...el.children].filter((r): r is HTMLElement => r instanceof HTMLElement && r.dataset.key !== undefined);
    const still = first.current || calm();
    // Everything is read before anything moves. A row that starts to slide would have the next one measured all over again.
    const now = new Map(rows.map((row) => [row.dataset.key!, row.offsetTop]));
    // Every row is one line, so one row's height gives the room for all of them.
    const tall = rows.find((r) => r.dataset.key)?.getBoundingClientRect().height;
    const moves = still ? [] : rows.map((row) => {
      const before = was.current.get(row.dataset.key!), old = row.getAnimations();
      if (before === undefined) return { row, old, from: null, opacity: 0 };
      // Also before the old slide is cancelled, which puts the row back where the layout has it.
      const style = getComputedStyle(row);
      return { row, old, from: before + new DOMMatrix(style.transform).m42 - now.get(row.dataset.key!)!, opacity: Number(style.opacity) };
    });
    for (const { row, old, from, opacity } of moves) {
      if (from !== null && Math.abs(from) <= 0.5) continue;
      for (const a of old) a.cancel();
      if (from === null) row.animate([{ opacity: 0, transform: "translateY(6px)" }, { opacity: 1, transform: "none" }], { duration: 260, easing: "ease-out" });
      else row.animate([{ transform: `translateY(${from}px)`, opacity }, { transform: "none", opacity: 1 }], { duration: 420, easing: SETTLE });
    }
    was.current = now;
    first.current = false;
    if (tall) el.style.minHeight = `${keep * tall + (keep - 1) * GAP}px`;
  });
}

const GAP = 4;
/**
 * Behind the text rather than under it, which halves the height of the list. What does not count is the paler end of it.
 * As wide as the row and pushed out of it to the left, because moving is cheap to animate and a new width is not.
 */
function Bar({ of, max, color = C.bar }: { of: Sum; max: number; color?: string }) {
  const whole = Math.max(1, (wholeOf(of) / max) * 100), pale = whole * (1 - of.seconds / Math.max(1, wholeOf(of)));
  const first = of.seconds ? color : muted(color);
  // The shadow is there for the moment it goes a little too far, on its way to a full row.
  return <span aria-hidden className="bar-fill"><span style={{ translate: `${whole - 100}%`, background: `linear-gradient(to right, ${color} ${100 - pale}%, ${muted(color)} ${100 - pale}%)`, boxShadow: `-24px 0 0 ${first}` }} /></span>;
}

/** Stands in for the rows when the bar picked in the graph has none. */
const NoRows = ({ children }: { children?: string }) => (children ? <li data-key="" style={{ padding: "5px 10px", color: C.muted, fontSize: 15 }}>{children}</li> : null);

const Time = ({ of }: { of: Sum }) => (
  <span style={{ position: "relative", fontVariantNumeric: "tabular-nums", ...(of.seconds ? { fontWeight: 600 } : { color: C.mutedOnBar }) }}>{duration(of.seconds || of.uncounted)}{!of.seconds && <span className="sr-only"> not counted</span>}</span>
);

/** `keep` and `empty` are for showing one bar of the graph: the rows to leave room for, and what to say when it has none. */
export function BarList({ items, keep = items.length, empty }: { items: ({ name: string; href?: string } & Sum)[]; keep?: number; empty?: string }) {
  const max = Math.max(...items.map(wholeOf), 1);
  const list = useRef<HTMLOListElement>(null);
  useGlide(list, keep);
  return (
    // Without a least width of 0, one long name makes the whole card wider than the phone.
    <ol ref={list} data-follows-pick style={{ position: "relative", display: "grid", alignContent: "start", gap: GAP, gridTemplateColumns: "minmax(0,1fr)" }}>
      {items.length === 0 && <NoRows>{empty}</NoRows>}
      {items.map((i) => {
        const row = (
          <>
            <Bar of={i} max={max} />
            <span className="one-line" style={{ position: "relative", color: i.seconds ? undefined : C.mutedOnBar }}>{i.name}</span>
            <Time of={i} />
          </>
        );
        return (
          <li key={i.name} data-key={i.name}>
            {i.href ? <Link href={i.href} className="place-row">{row}</Link> : <div className="place-row">{row}</div>}
          </li>
        );
      })}
    </ol>
  );
}

const colorOf = (w: PlaceTotals["ways"][number]) => (w.seconds ? WAYS[w.way].color : muted(WAYS[w.way].color));

/**
 * Time per place, each on one line however it got there. A click goes straight
 * to the place's entries. A card that opened on hover got in the way of the
 * rows below it, so what came which way, such as YouTube on a TV and in a
 * browser, opens on a tap where nothing can hover.
 */
export function PlaceList({ places, hrefFor, keep = places.length, empty }: { places: PlaceTotals[]; hrefFor?: (place: string, way?: Way) => string; keep?: number; empty?: string }) {
  const router = useRouter();
  const max = Math.max(...places.map(wholeOf), 1);
  const [open, setOpen] = useState<string | null>(null);
  const pointer = useRef("");
  const list = useRef<HTMLOListElement>(null);
  // A tap anywhere else closes it, as moving the mouse away would.
  useEffect(() => {
    if (!open) return;
    const away = (e: globalThis.PointerEvent) => { if (!list.current?.querySelector("[data-open]")?.contains(e.target as Node)) setOpen(null); };
    document.addEventListener("pointerdown", away);
    return () => document.removeEventListener("pointerdown", away);
  }, [open]);
  const id = useId();
  useGlide(list, keep);
  return (
    <ol ref={list} data-follows-pick style={{ position: "relative", display: "grid", alignContent: "start", gap: GAP, gridTemplateColumns: "minmax(0,1fr)" }}>
      {places.length === 0 && <NoRows>{empty}</NoRows>}
      {places.map((p, i) => {
        const only = p.ways.length === 1 && p.ways[0]!.way !== "app" ? p.ways[0]!.way : null;
        const goes = Boolean(hrefFor && !p.others);
        // Only a place used more than one way has anything to choose between on its card.
        const split = p.ways.length > 1;
        const opens = !goes || split;
        return (
          // The smallest places told as one keep a key, though their name counts them.
          <li key={p.others ? "" : p.name} data-key={p.others ? "others" : p.name} data-open={open === p.name || undefined} style={{ position: "relative" }} onKeyDown={(e) => { if (e.key === "Escape") setOpen(null); }}>
            <button
              type="button" className="place-row" aria-expanded={opens ? open === p.name : undefined} aria-controls={opens ? `${id}-${i}` : undefined}
              onPointerDown={(e) => { pointer.current = e.pointerType; }}
              // A mouse goes where the card leads, and so does any tap on a row whose card would offer one way only.
              // A finger or the keyboard on a split place opens the card, to choose a way. A row that leads nowhere opens it too.
              onClick={() => {
                if (goes && (pointer.current === "mouse" || !split)) router.push(hrefFor!(p.name));
                else setOpen((was) => (was === p.name ? null : p.name));
                pointer.current = "";
              }}
            >
              <Bar of={p} max={max} color={C.barPlace} />
              <span className="one-line" style={{ position: "relative", color: p.seconds ? undefined : C.mutedOnBar }}>{p.name}{only && <span style={{ color: C.mutedOnBar }}> ({WAYS[only].label})</span>}</span>
              <Time of={p} />
            </button>
            {open === p.name && <PlaceCard place={p} id={`${id}-${i}`} hrefFor={p.others ? undefined : hrefFor} />}
          </li>
        );
      })}
    </ol>
  );
}

function PlaceCard({ place, id, hrefFor }: { place: PlaceTotals; id: string; hrefFor?: (place: string, way?: Way) => string }) {
  const split = place.ways.length > 1;
  return (
    <div id={id} className="place-card">
      {split && (
        <>
          <span aria-hidden className="place-card-bar">{place.ways.map((w) => <span key={w.way} style={{ flex: `${wholeOf(w)} 0 0`, background: colorOf(w) }} />)}</span>
          <ul style={{ display: "grid", gap: 2 }}>
            {place.ways.map((w) => {
              const row = (
                <>
                  <span aria-hidden style={{ width: 8, height: 8, borderRadius: 3, background: colorOf(w) }} />
                  <span style={{ flex: 1 }}>{WAYS[w.way].label}</span>
                  <span style={{ fontVariantNumeric: "tabular-nums", ...(w.seconds ? { fontWeight: 600 } : { color: C.muted }) }}>{duration(w.seconds || w.uncounted)}</span>
                  {!w.seconds && <span style={{ color: C.muted }}>not{"\u00a0"}counted</span>}
                </>
              );
              return <li key={w.way}>{hrefFor ? <Link href={hrefFor(place.name, w.way)} className="way-row">{row}</Link> : <span className="way-row">{row}</span>}</li>;
            })}
          </ul>
        </>
      )}
      {hrefFor ? <Link href={hrefFor(place.name)} className="readout" style={{ fontWeight: 600, textDecoration: "none" }}>{plural(place.count, "entry", "entries")}<Chevron /></Link> : <p style={{ color: C.muted }}>{plural(place.count, "entry", "entries")}</p>}
    </div>
  );
}

/**
 * One whole split into parts. Shares are printed in the legend because narrow parts have no room.
 * A part can be 0 while the graph shows one bar, which keeps every row in place and lets the parts slide.
 */
export function ShareBar({ parts }: { parts: { name: string; seconds: number; color: string; href?: string }[] }) {
  const total = parts.reduce((s, p) => s + p.seconds, 0);
  const share = (p: { seconds: number }) => (total ? `${Math.round((p.seconds / total) * 100)}%` : "");
  return (
    <figure data-follows-pick>
      <div role="img" aria-label={total ? parts.filter((p) => p.seconds).map((p) => `${p.name}: ${duration(p.seconds)}, ${share(p)}`).join(". ") : "Nothing"} className="grow-across share-bar" data-empty={!total || undefined}>
        {parts.map((p) => <span key={p.name} style={{ flexGrow: p.seconds, minWidth: p.seconds ? 5 : 0 }}><span style={{ background: p.color }} /></span>)}
      </div>
      <ul style={{ display: "grid", gap: 4, marginTop: 10 }}>
        {parts.map((p) => {
          const row = (
            <>
              <span aria-hidden style={{ width: 10, height: 10, borderRadius: 3, background: p.color }} />
              <span style={{ flex: 1, color: p.seconds ? undefined : C.muted }}>{p.name}</span>
              <span style={{ color: C.muted, fontVariantNumeric: "tabular-nums" }}>{share(p)}</span>
              <strong style={{ fontVariantNumeric: "tabular-nums", minWidth: 58, textAlign: "right", ...(p.seconds ? {} : { fontWeight: 400, color: C.muted }) }}>{duration(p.seconds)}</strong>
            </>
          );
          const style = { display: "flex", alignItems: "center", gap: 8, fontSize: 15 } as const;
          return <li key={p.name}>{p.href ? <Link href={p.href} className="row-link tap-row" style={style}>{row}</Link> : <div style={style}>{row}</div>}</li>;
        })}
      </ul>
    </figure>
  );
}
