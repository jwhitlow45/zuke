"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import type { SubtitleFile } from "@/lib/sources/jimaku";
import { C } from "@/lib/theme";
import type { Transcript } from "@/lib/transcripts";
import { api } from "./api";
import { Filling, Soon } from "./Lively";
import { Notice } from "./ui";
import { useAction } from "./useAction";

const STEP = 0.5;
const signed = (seconds: number) => (Math.abs(seconds) < 0.05 ? "In time" : `${seconds > 0 ? "+" : "\u2212"}${Math.abs(seconds).toFixed(1)}s`);

/** Fixing the timing of a transcript, or using another file. */
export function SubtitleOptions({ connection, item, language, transcript, shift, matching, onShift, onMatch, onChange }: {
  connection: string; item: string; language: string; transcript: Transcript | null; shift: number;
  /** Waiting for the person to tap the line they hear. */
  matching: boolean;
  onShift: (shift: number) => void; onMatch: (on: boolean) => void; onChange: (transcript: Transcript | null) => void;
}) {
  const [files, setFiles] = useState<SubtitleFile[] | null | undefined>(undefined);
  const [filesError, setFilesError] = useState<string | null>(null);
  const picker = useRef<HTMLInputElement>(null);
  const { busy, error, run } = useAction();
  const target = `c=${connection}&id=${item}&language=${language}`;
  const japanese = language === "ja";

  useEffect(() => {
    if (!japanese) return;
    api<{ files: SubtitleFile[] | null }>(`subtitles?c=${connection}&id=${item}`).then((r) => setFiles(r.files), (err: Error) => { setFiles([]); setFilesError(err.message); });
  }, [connection, item, japanese]);

  const reset = () => void run(async () => onChange((await api<{ transcript: Transcript | null }>("transcript/reset", { body: { c: connection, id: item, language } })).transcript));
  const upload = (file: File) => void run(async () => onChange((await api<{ transcript: Transcript }>(`transcript/file?${target}&name=${encodeURIComponent(file.name)}`, { raw: file })).transcript));
  const choose = (file: SubtitleFile) => void run(async () => onChange((await api<{ transcript: Transcript }>("transcript/shared", { body: { c: connection, id: item, language, ...file } })).transcript));

  return (
    <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: 12 }}>
      {transcript && (
        <section>
          <h3 style={{ fontSize: 16, minHeight: 42, display: "flex", alignItems: "center", paddingRight: 46 }}>Timing</h3>
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <button type="button" className="button small" aria-label="Show the lines half a second earlier" onClick={() => onShift(shift - STEP)}>Earlier</button>
            <span role="status" style={{ minWidth: 62, textAlign: "center", fontSize: 14, fontVariantNumeric: "tabular-nums", color: C.muted }}>{signed(shift)}</span>
            <button type="button" className="button small" aria-label="Show the lines half a second later" onClick={() => onShift(shift + STEP)}>Later</button>
            <button type="button" className="button small" aria-pressed={matching} onClick={() => onMatch(!matching)} style={{ marginLeft: "auto" }}>By ear</button>
          </div>
          {matching && <p style={{ fontSize: 14, color: C.muted, marginTop: 6 }}>Play the video, and tap each line's time as it{"\u00a0"}starts.</p>}
        </section>
      )}
      <section>
        <input ref={picker} type="file" hidden onChange={(e) => { const file = e.target.files?.[0]; if (file) upload(file); e.target.value = ""; }} />
        <div style={transcript ? { display: "flex", alignItems: "center", gap: 10 } : undefined}>
          <div style={{ flex: 1, minWidth: 0 }}>
            <h3 style={{ fontSize: 16, minHeight: transcript ? undefined : 42, display: "flex", alignItems: "center", paddingRight: transcript ? 0 : 46 }}>{transcript ? "Another file" : "Add subtitles"}</h3>
            {transcript?.origin && (
              <p style={{ display: "flex", gap: 8, fontSize: 13, color: C.muted }}>
                <span className="one-line">Now: {transcript.origin}</span>
                <button type="button" className="link" disabled={busy} onClick={reset} style={{ flex: "none" }}>Remove</button>
              </p>
            )}
          </div>
          <button type="button" className="button small" disabled={busy} onClick={() => picker.current?.click()} style={{ flex: "none" }}>{busy ? "Fitting it" : "Choose file"}</button>
        </div>
        {error && <div style={{ marginTop: 8 }}><Notice tone="error">{error}</Notice></div>}
      </section>
      {japanese && (
        <section>
          <h3 style={{ fontSize: 16, minHeight: 32, display: "flex", alignItems: "center" }}>From Jimaku</h3>
          {files === undefined ? <Soon><Filling size={48} /></Soon> : filesError ? <Notice tone="error">{filesError}</Notice> : files === null ? (
            <p style={{ fontSize: 14, color: C.muted }}><Link href="/sources">Connect Jimaku</Link> and Zuke finds Japanese subtitles by{"\u00a0"}itself.</p>
          ) : files.length === 0 ? <p style={{ fontSize: 14, color: C.muted }}>It has nothing for this one.</p> : (
            <ul>
              {files.map((f) => (
                <li key={f.url} style={{ borderTop: `1px solid ${C.line}` }}>
                  <button type="button" disabled={busy} onClick={() => choose(f)} aria-current={f.name === transcript?.origin || undefined} className="one-line" style={{ display: "block", width: "100%", padding: "10px 0", border: 0, background: "none", color: f.name === transcript?.origin ? C.good : C.text, fontSize: 14, textAlign: "left" }}>{f.name}</button>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
    </div>
  );
}
