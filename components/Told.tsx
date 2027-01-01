"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { hearers } from "./hearers";

/** One line at the bottom of the page about what was just done from a menu that is gone by then, with a way back. */

type News = { text: string; failed?: boolean; undo?: () => Promise<void>; /** Stays until something else is said. */ waits?: boolean };

const { listen, tell } = hearers();
let news: (News & { at: number }) | null = null;
export const tellThat = (of: News | null) => { news = of && { ...of, at: performance.now() }; tell(); };

const STAYS = 8000;

export function Told() {
  const now = useSyncExternalStore(listen, () => news, () => null);
  const [read, setRead] = useState(false), busy = useRef(false);
  // The one before can go without a word about the finger on it.
  useEffect(() => setRead(false), [now]);
  useEffect(() => {
    if (!now || read || now.waits) return;
    const timer = setTimeout(() => { if (news === now) tellThat(null); }, STAYS);
    return () => clearTimeout(timer);
  }, [now, read]);
  const undo = async (of: News) => {
    if (busy.current) return;
    busy.current = true;
    try { await of.undo!(); } finally { busy.current = false; }
  };
  return (
    <div role="status">
      {now && (
        // Long enough for whoever reads it slowly, or is on the way to its button.
        <p key={now.at} className="update told" data-failed={now.failed || undefined} onPointerEnter={() => setRead(true)} onPointerLeave={() => setRead(false)} onFocus={() => setRead(true)} onBlur={() => setRead(false)}>
          <span>{now.text}</span>
          {now.undo && <button type="button" className="link" onClick={() => void undo(now)}>Undo</button>}
        </p>
      )}
    </div>
  );
}
