import Link from "next/link";
import { cloneElement, useId, type CSSProperties, type ReactElement, type ReactNode, type Ref } from "react";
import { C, R } from "@/lib/theme";
import { Aloud } from "./Aloud";
import { Back } from "./Back";
import { Icon, ICON } from "./Icon";

/** Small shared pieces. No state, so server and client components can both use them. */

/** Says that a row leads to another page. */
export const Chevron = () => <RowMark d={ICON.forward} />;
/** What a row does, at its end, all in one column down a list. */
export const RowMark = ({ d }: { d: string }) => <span className="row-mark"><Icon d={d} size={16} weight={2.4} /></span>;

export function Card({ ref, title, aside, children, className, style }: { ref?: Ref<HTMLElement>; title?: string; aside?: ReactNode; children?: ReactNode; className?: string; style?: CSSProperties }) {
  return (
    <section ref={ref} className={className} style={{ background: C.surface, border: `1px solid ${C.line}`, borderRadius: R.card, padding: 16, minWidth: 0, ...style }}>
      {title && (
        <div className="card-head">
          <h2 style={{ fontSize: 17 }}>{title}</h2>
          {aside}
        </div>
      )}
      {children}
    </section>
  );
}

/** How a time compares with the same number of days before it. Beside the time, so a range with nothing to compare to is as tall. */
export function Change({ percent }: { percent: number }) {
  const size = `${Math.min(999, Math.abs(percent))}%`;
  const said = percent === 0 ? "Same as before" : `${percent > 0 ? "Up" : "Down"} ${size} from before`;
  return (
    <span className="change" title={said}>
      {percent !== 0 && <Icon d={percent > 0 ? ICON.up : ICON.down} size={12} weight={3.2} />}
      <span aria-hidden>{size}</span>
      <span className="sr-only">{said}</span>
    </span>
  );
}

export function Stat({ label, value, change = null, note, href }: { label: string; value: string; change?: number | null; note?: string; href?: string }) {
  return (
    <div>
      <dt style={{ fontSize: 14, color: C.muted }}>{label}</dt>
      <dd style={{ fontSize: 24, fontWeight: 650, letterSpacing: "-0.02em", lineHeight: 1.25 }}>{href ? <Link href={href} className="row-link" style={{ display: "inline" }}>{value}</Link> : value}{change !== null && <Change percent={change} />}</dd>
      {/* It can be a long title, which takes the width it is given and asks for none. */}
      {note && <dd className="one-line" style={{ fontSize: 13, color: C.muted, width: 0, minWidth: "100%" }}>{note}</dd>}
    </div>
  );
}

/** `back` is where a page inside another section returns to. On a home screen there is no browser button for it. `beside` is for the title of a list that the page itself lies beside, which has one of its own. */
export function PageTitle({ children, note, aside, back, beside = false }: { children: ReactNode; note?: ReactNode; aside?: ReactNode; back?: string; beside?: boolean }) {
  const Title = beside ? "h2" : "h1";
  return (
    <header style={{ marginBottom: 14 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, minHeight: 40 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 2, minWidth: 0 }}>
          {!beside && <Back href={back} />}
          <Title className="page-title">{children}</Title>
        </div>
        {aside}
      </div>
      {note && <p className="page-note">{note}</p>}
    </header>
  );
}

/** `after` goes outside the label too, for what belongs to the field without naming it. */
export function Field({ label, help, after, children }: { label: string; help?: ReactNode; after?: ReactNode; children: ReactElement<{ "aria-describedby"?: string }> }) {
  const id = useId();
  return (
    <div style={{ display: "grid", gap: 6, minWidth: 0 }}>
      <label style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: 6 }}>
        <span style={{ fontSize: 14, fontWeight: 600, overflowWrap: "anywhere" }}>{label}</span>
        {help ? cloneElement(children, { "aria-describedby": id }) : children}
      </label>
      {/* Outside the label, or screen readers read the whole hint as the field's name. */}
      {help && <span id={id} style={{ fontSize: 13, color: C.muted, textWrap: "pretty" }}>{help}</span>}
      {after}
    </div>
  );
}

export function Notice({ tone = "info", children }: { tone?: "info" | "error" | "good"; children: ReactNode }) {
  const color = tone === "error" ? C.danger : tone === "good" ? C.good : C.text;
  const look: CSSProperties = { padding: "10px 14px", borderRadius: R.control, background: C.sunken, color, fontSize: 15, overflowWrap: "anywhere" };
  return tone === "error" ? <p role="alert" style={look}>{children}</p> : <Aloud className={tone === "good" ? "pop-in" : undefined} style={look}>{children}</Aloud>;
}

/** Goes after everything that saves itself on a page, outside of any grid. It stays in sight there, however far down the page ends. */
export const Unsaved = ({ children }: { children: string | null }) => children && <div className="unsaved"><Notice tone="error">{children}</Notice></div>;

/** How a word is read. Where there is more than one way, a line only breaks between them. */
export function Readings({ of }: { of: string }) {
  return of.split("、").map((one, i, all) => <span key={one}>{one}{i < all.length - 1 && "、"}</span>);
}

/** What a row that does not open says: a name, and what is known about it underneath. */
export const Facts = ({ name, facts }: { name: ReactNode; facts: ReactNode }) => <span className="facts"><span>{name}</span>{facts && <small>{facts}</small>}</span>;

export function Empty({ children }: { children: ReactNode }) {
  return <p style={{ color: C.muted }}>{children}</p>;
}
