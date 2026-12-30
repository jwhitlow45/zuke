"use client";

import { useEffect, useState } from "react";

/** The name of something, to be changed in place. It counts once the field is left, and an empty one brings back the name from before. */
export function NameField({ label, name, max, onName }: { label: string; name: string; max: number; onName: (name: string) => void }) {
  const [text, setText] = useState(name);
  useEffect(() => setText(name), [name]);
  const done = () => { const to = text.trim(); setText(to || name); if (to && to !== name) onName(to); };
  return (
    <form style={{ flex: 1, minWidth: 0 }} onSubmit={(e) => { e.preventDefault(); (document.activeElement as HTMLElement | null)?.blur(); }}>
      <input className="field" aria-label={label} maxLength={max} autoComplete="off" enterKeyHint="done" value={text} onChange={(e) => setText(e.target.value)} onBlur={done} />
    </form>
  );
}
