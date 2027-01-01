"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState, type ComponentProps, type CSSProperties, type ReactNode, type Ref } from "react";
import { C } from "@/lib/theme";
import { Icon, ICON } from "./Icon";
import { typing } from "./playerKeys";
import { say } from "./say";
import { useShown } from "./Stage";
import { Unfold } from "./Unfold";

/** What the items of every list are built from, so that a row looks and works the same on each page. */

/** An item that opens in place. `head` is what it always shows, and `behind` is drawn under the whole of it. */
export function OpenRow({ ref, id, open, onToggle, head, behind, columns, style, children }: { ref?: Ref<HTMLLIElement>; id?: string; open: boolean; onToggle: () => void; head: ReactNode; behind?: ReactNode; columns?: string; style?: CSSProperties; children: ReactNode }) {
  return (
    <li ref={ref} id={id} style={style}>
      {behind}
      <button type="button" className="tap-row row-button" aria-expanded={open} onClick={onToggle} style={columns ? { gridTemplateColumns: columns, gap: 10, alignItems: "center" } : undefined}>{head}</button>
      <Unfold open={open} className="row-fold">{children}</Unfold>
    </li>
  );
}

/** What can be done with one item, on one line even on a small phone: what people do most in words, the rest as icons at the end. */
export function Actions({ tools, children }: { tools: ReactNode; children?: ReactNode }) {
  return <div className="actions">{children}<span className="tools">{tools}</span></div>;
}

export const RowLabel = ({ label, note }: { label: ReactNode; note?: ReactNode }) => <span>{label}{note && <span className="switch-note">{note}</span>}</span>;

/** What went wrong, said in the row itself. Under it, the edge of a menu or the keyboard of a phone could hide it. */
export const RowProblem = ({ children }: { children: ReactNode }) => <p role="alert" style={{ flex: 1, minWidth: 0, alignSelf: "center", fontSize: 14, lineHeight: 1.35, color: C.danger }}>{children}</p>;

/** Something that is on or off, on a line of its own. */
export function SwitchRow({ label, note, on, disabled, onChange, style }: { label: ReactNode; note?: ReactNode; on: boolean; disabled?: boolean; onChange: (on: boolean) => void; style?: CSSProperties }) {
  return <label className="switch-row" style={style}><RowLabel label={label} note={note} /><input type="checkbox" role="switch" className="switch" checked={on} disabled={disabled} onChange={(e) => onChange(e.target.checked)} /></label>;
}

/**
 * A choice on a line of its own: what it is about at the start, what is chosen
 * at the end. The `select` inside is see-through and covers the line, so a tap
 * anywhere opens it, and the value lines up without relying on how wide each
 * browser makes a select. `idle` is for a value that changes nothing, such as Any in a filter.
 */
export function Pick({ label, value, idle, children }: { label: ReactNode; value: string; idle?: boolean; children: ReactNode }) {
  return <label className="panel-line pick" data-idle={idle || undefined}><span>{label}</span><span className="picked" aria-hidden><span className="one-line">{value}</span><Icon d={ICON.pick} size={16} /></span>{children}</label>;
}

type Going = { icon?: string; after?: string; children: ReactNode } & (Omit<ComponentProps<typeof Link>, "children"> | Omit<ComponentProps<"button">, "children">);

/** An action in words, colored and without a box, so the line reads as one with the icons at its end. With `href` it is a link. */
export function Action({ icon, after, children, ...rest }: Going) {
  const inside = <>{icon && <Icon d={icon} size={16} />}<span>{children}</span>{after && <Icon d={after} size={15} />}</>;
  return "href" in rest ? <Link className="action" prefetch={false} {...rest}>{inside}</Link> : <button type="button" className="action" {...(rest as ComponentProps<"button">)}>{inside}</button>;
}

/** An action plain enough to need no words. Its name is read out, and shows under a mouse. */
export function Tool({ name, icon, size = 20, weight, className, keys, children, ...rest }: {
  name: string; size?: number; weight?: number;
  /** The key that does the same, said after the name. */
  keys?: string;
  /** One of `ICON`. Something drawn in another way goes inside instead. */
  icon?: string;
} & Omit<ComponentProps<"button">, "name">) {
  // A new icon is drawn anew, so whatever moves it in plays again.
  return <button type="button" className={className ? `round ${className}` : "round"} aria-label={name} title={keys ? `${name} (${keys})` : name} aria-keyshortcuts={keys} {...rest}>{icon ? <Icon key={icon} d={icon} size={size} weight={weight} /> : children}</button>;
}

type Place = { number: number; of: number };
type Step = { title: string; /** An address, or what to do. */ go: string | (() => void) } | null | undefined;

/** To the videos around this one. With nothing on one side its arrow stays, faint, so the other does not move from under a finger. */
export function Steps({ previous, next, place }: { previous: Step; next: Step; place?: Place }) {
  const row = useRef<HTMLSpanElement>(null), shown = useShown();
  useEffect(() => {
    if (!shown) return;
    const key = (e: KeyboardEvent) => {
      const at = typing(e) || !e.shiftKey ? -1 : ["p", "n"].indexOf(e.key.toLowerCase());
      if (at < 0) return;
      e.preventDefault();
      row.current?.querySelectorAll<HTMLElement>(".round")[at]?.click();
    };
    document.addEventListener("keydown", key);
    return () => document.removeEventListener("keydown", key);
  }, [shown]);
  if (!previous && !next) return null;
  const step = (name: string, icon: string, to: Step) => {
    const what = { className: "round", "aria-label": name, title: to?.title }, drawn = <Icon d={icon} size={20} />;
    return typeof to?.go === "string" ? <Link href={to.go} prefetch={false} {...what}>{drawn}</Link> : <button type="button" aria-disabled={!to || undefined} onClick={to?.go} {...what}>{drawn}</button>;
  };
  return <span ref={row} className="around-this">{step("Previous", ICON.previous, previous)}{place && <span role="img" aria-label={`${place.number} of ${place.of}`}>{place.number}/{place.of}</span>}{step("Next", ICON.next, next)}</span>;
}

/** A quick double tap is one tap to whoever makes it, not a yes to a question they have not seen. */
const TOO_SOON = 350;

/** For what takes a second tap. A tap on anything outside of `inside` takes the question back, and so does `drop`. */
export function useSecondTap<Inside extends HTMLElement>(act: () => void, onAsk?: (asking: boolean) => void) {
  const inside = useRef<Inside>(null);
  const [asking, setAsking] = useState(false);
  const since = useRef(0);
  const latest = useRef({ act, onAsk });
  latest.current = { act, onAsk };
  const turn = useCallback((on: boolean) => { since.current = Date.now(); setAsking(on); latest.current.onAsk?.(on); }, []);
  useEffect(() => {
    if (!asking) return;
    const elsewhere = (e: MouseEvent) => { if (!inside.current?.contains(e.target as Node)) turn(false); };
    document.addEventListener("click", elsewhere, true);
    return () => document.removeEventListener("click", elsewhere, true);
  }, [asking, turn]);
  const drop = useCallback(() => turn(false), [turn]);
  const tap = useCallback(() => { if (!asking) turn(true); else if (Date.now() - since.current > TOO_SOON) latest.current.act(); }, [asking, turn]);
  return { inside, asking, drop, tap };
}

/**
 * Takes a second tap, unless `ask` is off. The check takes the place of the
 * trash can, or of `icon`, at the same size, so that tap lands where the first did.
 */
export function RemoveTool({ verb = "Remove", icon, of, ask = true, onAsk, onRemove, disabled }: {
  verb?: string;
  /** For something else that cannot be taken back. */
  icon?: string;
  /** Names the item, where the rows are not opened one by one. */
  of?: string;
  ask?: boolean;
  /** For a row that says what goes along with it while it asks. */
  onAsk?: (asking: boolean) => void;
  onRemove: () => void; disabled?: boolean;
}) {
  const { inside, asking, tap } = useSecondTap<HTMLSpanElement>(onRemove, onAsk ?? ((on) => { if (on) say(`Press again to ${verb.toLowerCase()}`); }));
  const name = asking ? `Confirm ${verb.toLowerCase()}` : verb;
  return (
    <span ref={inside}>
      <Tool
        name={name} aria-label={of ? `${name}: ${of}` : name} icon={asking ? ICON.check : icon ?? ICON.trash} weight={asking ? 2.6 : undefined} className={asking ? "remove armed" : icon ? undefined : "remove"} disabled={disabled}
        onClick={ask ? tap : onRemove}
      />
    </span>
  );
}

/** One less, one more. Without `onLess` or `onMore` there is nothing further that way. */
export function Stepper({ label, less, more, onLess, onMore, children }: { label: string; less: string; more: string; onLess?: () => void; onMore?: () => void; children: ReactNode }) {
  return (
    <span className="stepper" role="group" aria-label={label}>
      <button type="button" aria-label={less} title={less} disabled={!onLess} onClick={onLess}><Icon d={ICON.minus} size={18} weight={2.4} /></button>
      <span role="status">{children}</span>
      <button type="button" aria-label={more} title={more} disabled={!onMore} onClick={onMore}><Icon d={ICON.plus} size={18} weight={2.4} /></button>
    </span>
  );
}

/** Shows nothing where the clipboard does not work, which is anywhere but https and localhost. The text beside it can always be selected. */
export function CopyButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  // Asked after the first render, because this is also drawn on the server.
  const [works, setWorks] = useState(false);
  useEffect(() => setWorks(Boolean(navigator.clipboard)), []);
  if (!works) return null;
  return <Action icon={copied ? ICON.check : ICON.copy} style={{ justifySelf: "start" }} onClick={() => void navigator.clipboard.writeText(text).then(() => { setCopied(true); say("Copied"); })}>{copied ? "Copied" : "Copy"}</Action>;
}
