"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { C } from "@/lib/theme";
import type { Transcript } from "@/lib/transcripts";
import { api, beacon } from "./api";
import { Stepper } from "./Tools";

/** Moving lines in time that did not come with what plays, such as subtitles from another file, or lyrics. */

const STEP = 0.5;
const signed = (seconds: number) => (Math.abs(seconds) < 0.05 ? "In time" : `${seconds > 0 ? "+" : "\u2212"}${Math.abs(seconds).toFixed(1)}s`);

/** The lines of a transcript where they were moved to. `of` is how the server finds it. */
export function useShift(transcript: Transcript | null | undefined, of: Record<string, string>) {
  const [moved, setMoved] = useState<{ transcript: Transcript; to: number } | null>(null);
  const shift = moved && moved.transcript === transcript ? moved.to : (transcript?.shift ?? 0);
  /** A change on its way to the server, sent once the tapping stops. */
  const unsaved = useRef<{ timer: ReturnType<typeof setTimeout>; body: object } | null>(null);
  const change = (to: number) => {
    if (!transcript) return;
    const next = Math.round(to * 10) / 10;
    setMoved({ transcript, to: next });
    clearTimeout(unsaved.current?.timer);
    const body = { ...of, language: transcript.language, shift: next };
    unsaved.current = { body, timer: setTimeout(() => { unsaved.current = null; void api("transcript/shift", { body }).catch(() => {}); }, 600) };
  };
  const send = useCallback(() => {
    if (!unsaved.current) return;
    clearTimeout(unsaved.current.timer);
    beacon("transcript/shift", unsaved.current.body);
    unsaved.current = null;
  }, []);
  // Before another transcript takes its place, whose changes would push this one out.
  useEffect(() => send, [transcript, send]);
  useEffect(() => {
    // Closing a tab and closing an app on a phone each send only one of these.
    window.addEventListener("pagehide", send);
    document.addEventListener("visibilitychange", send);
    return () => { window.removeEventListener("pagehide", send); document.removeEventListener("visibilitychange", send); };
  }, [send]);
  const lines = useMemo(() => (shift ? transcript?.lines.map((l) => ({ ...l, start: Math.max(0, l.start + shift), end: Math.max(0, l.end + shift) })) : transcript?.lines) ?? null, [transcript, shift]);
  return { shift, lines, change };
}

export function Timing({ shift, onShift, matching, onMatch, hint }: {
  shift: number; onShift: (shift: number) => void;
  /** Waiting for the person to tap the line they hear. */
  matching: boolean; onMatch: (on: boolean) => void;
  /** What to do while it waits. */
  hint: string;
}) {
  return (
    <section>
      <h3 style={{ fontSize: 16, minHeight: 42, display: "flex", alignItems: "center", paddingRight: "var(--close-room, 46px)" }}>Timing</h3>
      <div style={{ display: "flex", alignItems: "center", flexWrap: "wrap", gap: 12 }}>
        <Stepper label="Timing" less="Show the lines half a second earlier" more="Show the lines half a second later" onLess={() => onShift(shift - STEP)} onMore={() => onShift(shift + STEP)}>{signed(shift)}</Stepper>
        {/* Beside the stepper when there is room. On a narrow phone it takes a row of its own, laid out like a setting. */}
        <label className="switch-row" style={{ flex: "1 1 170px", gap: 10, fontSize: 15 }}>
          Sync by tapping
          <input type="checkbox" role="switch" className="switch" checked={matching} onChange={(e) => onMatch(e.target.checked)} />
        </label>
      </div>
      {matching && <p style={{ fontSize: 14, color: C.muted, marginTop: 6 }}>{hint}</p>}
    </section>
  );
}
