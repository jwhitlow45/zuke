"use client";

import { useState } from "react";
import { breakdown, type Conjugation } from "@/lib/conjugationForms";
import { ICON } from "./Icon";
import { RowMark } from "./ui";
import { Unfold } from "./Unfold";

const OPEN = "zuke-conjugation-steps";

/**
 * How the word in the text is made from the one in the dictionary: its pieces
 * side by side, and on a tap every step on the way. Stays open for the next
 * word once opened, since whoever is learning the steps wants them each time.
 */
export function Conjugated({ how, language }: { how: Conjugation; language: string }) {
  // Only drawn once a lookup has answered, so never on the server.
  const [open, setOpen] = useState(() => localStorage.getItem(OPEN) === "1");
  const { pieces, steps } = breakdown(how);
  const toggle = () => { setOpen(!open); if (open) localStorage.removeItem(OPEN); else localStorage.setItem(OPEN, "1"); };
  return (
    <div className="conjugated">
      <button type="button" aria-expanded={open} onClick={toggle}>
        <span className="pieces">
          {pieces.map((p, i) => <span key={i}><b lang={language}>{p.text}</b><small>{p.name || "\u00a0"}</small></span>)}
        </span>
        <RowMark d={ICON.more} />
      </button>
      <Unfold open={open} className="changes">
        <ol>
          {steps.map((s, i) => (
            <li key={i}>
              <p><b lang={language}>{s.same}{s.changed && <em>{s.changed}</em>}</b> {s.name}</p>
              {s.why && <p className="why">{s.why}{s.irregular && <span> {s.irregular}</span>}</p>}
            </li>
          ))}
        </ol>
      </Unfold>
    </div>
  );
}
