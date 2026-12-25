"use client";

import type { ReactNode } from "react";
import { isTimed } from "@/lib/subtitles";
import { C } from "@/lib/theme";
import type { Transcript } from "@/lib/transcripts";
import { Timing } from "./Timing";

/** What there is to set about lyrics, and where they are from. `children` is said after that. */
export function LyricsOptions({ transcript, shift, onShift, matching, onMatch, hint, children }: {
  transcript: Transcript; shift: number; onShift: (shift: number) => void; matching: boolean; onMatch: (on: boolean) => void; hint: string; children?: ReactNode;
}) {
  return (
    <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: 12 }}>
      {isTimed(transcript.lines) && <Timing shift={shift} onShift={onShift} matching={matching} onMatch={onMatch} hint={hint} />}
      <p style={{ fontSize: 14, color: C.muted, paddingBottom: 4 }}>Lyrics from <a href="https://lrclib.net" target="_blank" rel="noreferrer">LRCLIB</a>, where people share{"\u00a0"}them.{children}</p>
    </div>
  );
}
