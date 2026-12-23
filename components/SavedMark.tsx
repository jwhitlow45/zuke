"use client";

import { useEffect, useState } from "react";
import { Pouring } from "./Lively";

const SAVED = "zuke-saved", SHOWN = 2100;

/** For whatever saves by itself, without a button that could say so. */
export const showSaved = () => window.dispatchEvent(new Event(SAVED));

/** One mark for every page, over the end of its title, so nothing has to keep room for it: what this person fills, filling up and getting a check. It stays in view on a page that is scrolled. */
export function SavedMark() {
  // Counts up, so saving again while it shows starts it over.
  const [times, setTimes] = useState(0);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const show = () => {
      setTimes((n) => n + 1);
      clearTimeout(timer);
      timer = setTimeout(() => setTimes(0), SHOWN);
    };
    window.addEventListener(SAVED, show);
    return () => { clearTimeout(timer); window.removeEventListener(SAVED, show); };
  }, []);
  return (
    <div role="status">
      {times > 0 && (
        <span key={times} className="saved-mark" style={{ animationDuration: `${SHOWN}ms` }}>
          <Pouring size={25} />
          <svg viewBox="0 0 24 24" width="19" height="19" aria-hidden className="saved-check"><circle cx="12" cy="12" r="12" fill="var(--good)" /><path d="M6.5 12.6l3.7 3.7 7.3-7.8" pathLength="1" fill="none" stroke="var(--surface)" strokeWidth="3.2" strokeLinecap="round" strokeLinejoin="round" /></svg>
          <span className="sr-only">Saved</span>
        </span>
      )}
    </div>
  );
}
