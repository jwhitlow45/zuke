"use client";

import { useState } from "react";
import { FORMS, IRREGULAR, type Conjugation, type Irregular, type Step } from "@/lib/conjugationForms";

const OPEN = "zuke-conjugation-steps";

/** Any word can be said this way, so these do not make it an irregular one. */
const EVERYDAY: Irregular[] = ["n", "ra-dropped"];

/** How much of what a step replaces it puts right back: the 来 of 来る, which stays as it is though it is read differently. */
function unchanged({ cut, sound }: Step): number {
  let same = 0;
  while (same < sound.length && cut[same] === sound[same]) same++;
  return same;
}

/** What happened to the letters: "く becomes か, plus ない." */
function change(step: Step): string {
  const same = unchanged(step);
  const cut = step.cut.slice(same), sound = step.sound.slice(same), { add } = step;
  if (!cut) return `Add\u00a0${sound + add}.`;
  if (sound) return `${cut}\u00a0becomes\u00a0${sound}${add && `, plus\u00a0${add}`}.`;
  return add ? `${cut}\u00a0becomes\u00a0${add}.` : `${cut}\u00a0comes\u00a0off.`;
}

/**
 * How the word in the text is made from the one in the dictionary: its pieces
 * side by side, and on a tap every step on the way. Stays open for the next
 * word once opened, since whoever is learning the steps wants them each time.
 */
export function Conjugated({ how, language }: { how: Conjugation; language: string }) {
  // Only drawn once a lookup has answered, so never on the server.
  const [open, setOpen] = useState(() => localStorage.getItem(OPEN) === "1");
  // Only the first step changes the word itself. What comes after is at work on endings.
  const note = how.steps[0]!.note;
  const irregular = note && !EVERYDAY.includes(note);
  const toggle = () => { setOpen(!open); if (open) localStorage.removeItem(OPEN); else localStorage.setItem(OPEN, "1"); };
  return (
    <div className="conjugated">
      <button type="button" aria-expanded={open} onClick={toggle}>
        <span className="pieces">
          {how.pieces.map((p, i) => (
            <span key={i}><b lang={language}>{p.text}</b><small>{p.form ? FORMS[p.form].name : irregular ? "irregular" : "\u00a0"}</small></span>
          ))}
        </span>
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M6 9l6 6 6-6" /></svg>
      </button>
      <div className="changes" inert={!open}>
        <ol>
          <li><p><b lang={language}>{how.term}</b> dictionary form</p></li>
          {how.steps.map((s, i) => {
            const form: { name: string; means?: string } = FORMS[s.form];
            const from = s.from + unchanged(s);
            return (
              <li key={i}>
                <p><b lang={language}>{s.text.slice(0, from)}<em>{s.text.slice(from)}</em></b> {form.name}</p>
                <p className="why">{form.means && `${form.means} `}{change(s)}{s.note && <span> {IRREGULAR[s.note]}</span>}</p>
              </li>
            );
          })}
        </ol>
      </div>
    </div>
  );
}
