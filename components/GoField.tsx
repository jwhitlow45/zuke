"use client";

import { useEffect, useRef, useState, type ComponentProps } from "react";
import { findLink } from "@/lib/youtubeIds";
import { readClipboard } from "./clipboard";
import { Icon, ICON } from "./Icon";

/** More than any title. An address with a whole article in it would be refused. */
const MOST = 200;

/**
 * A field that leads somewhere, for inside a form: the button that goes there,
 * and one that first puts what is on the clipboard into the field. A link is
 * taken out of the text around it, which is how other apps share one.
 */
export function GoField({ value, onValue, go, icon, busy, onPaste, onTrouble, ...field }: {
  value: string; onValue: (value: string) => void;
  /** What the button does, as it is read out: "Find". */
  go: string;
  icon: string; busy?: boolean;
  /** The field has the text by then, but this drawing of the page does not know it yet. */
  onPaste: (text: string) => void;
  onTrouble: (problem: string) => void;
} & Omit<ComponentProps<"input">, "value" | "onChange" | "onPaste" | "className">) {
  const input = useRef<HTMLInputElement>(null);
  // Taken away after the first drawing, because this is also drawn on the server. Browsers have no clipboard to read on plain http.
  const [reads, setReads] = useState(true);
  useEffect(() => setReads(typeof navigator.clipboard?.readText === "function"), []);
  const paste = async () => {
    const { text, refused } = await readClipboard();
    const found = findLink(text) ?? text.replace(/\s+/g, " ").trim().slice(0, MOST);
    if (found) { onValue(found); return onPaste(found); }
    if (refused === "always") onTrouble("This browser does not let Zuke read the\u00a0clipboard.");
    else if (!refused) onTrouble("There is no text on the\u00a0clipboard.");
    input.current?.focus();
  };
  const name = `Paste and ${go.toLowerCase()}`;
  return (
    <div className="go-field">
      <input ref={input} className="field" value={value} onChange={(e) => onValue(e.target.value)} required {...field} />
      <button className="button primary icon-button" aria-label={go} title={go} aria-busy={busy || undefined} disabled={busy}>{busy ? <span className="ring" /> : <Icon d={icon} size={20} />}</button>
      {reads && <button type="button" className="button icon-button" aria-label={name} title={name} disabled={busy} onClick={() => void paste()}><Icon d={ICON.paste} size={22} /></button>}
    </div>
  );
}
