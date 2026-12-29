"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { languageName } from "@/lib/languages";
import type { Choices } from "@/lib/media";
import { CATALOG } from "@/lib/sources/catalog";
import type { SubtitleFile } from "@/lib/sources/types";
import { C } from "@/lib/theme";
import type { Transcript } from "@/lib/transcripts";
import { api } from "./api";
import { Icon, ICON } from "./Icon";
import { Filling, Soon } from "./Lively";
import { Timing } from "./Timing";
import { Action, Actions, RemoveTool } from "./Tools";
import { Notice } from "./ui";
import { useAction } from "./useAction";

/** Fixing the timing of a transcript, or using another file. */
export function SubtitleOptions({ connection, item, language, transcript, shift, matching, onShift, onMatch, onChange }: {
  connection: string; item: string; language: string; transcript: Transcript | null; shift: number;
  /** Waiting for the person to tap the line they hear. */
  matching: boolean;
  onShift: (shift: number) => void; onMatch: (on: boolean) => void; onChange: (transcript: Transcript | null) => void;
}) {
  const [choices, setChoices] = useState<Choices | null>();
  const [choicesError, setChoicesError] = useState<string | null>(null);
  const picker = useRef<HTMLInputElement>(null);
  const { busy, error, run } = useAction();
  const target = `c=${connection}&id=${item}&language=${language}`;

  useEffect(() => {
    api<{ choices: Choices | null }>(`subtitles?${target}`).then((r) => setChoices(r.choices), (err: Error) => { setChoices([]); setChoicesError(err.message); });
  }, [target]);

  const reset = () => void run(async () => onChange((await api<{ transcript: Transcript | null }>("transcript/reset", { body: { c: connection, id: item, language } })).transcript));
  const upload = (file: File) => void run(async () => onChange((await api<{ transcript: Transcript }>(`transcript/file?${target}&name=${encodeURIComponent(file.name)}`, { raw: file })).transcript));
  const choose = (file: SubtitleFile) => void run(async () => onChange((await api<{ transcript: Transcript }>("transcript/shared", { body: { c: connection, id: item, language, ...file } })).transcript));

  return (
    <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: 12 }}>
      {transcript && (
        <Timing shift={shift} onShift={onShift} matching={matching} onMatch={onMatch} hint={"Play the video, and tap each line's time as it\u00a0starts."} />
      )}
      <section>
        <input ref={picker} type="file" hidden onChange={(e) => { const file = e.target.files?.[0]; if (file) upload(file); e.target.value = ""; }} />
        <div style={transcript ? { display: "flex", alignItems: "center", gap: 10 } : undefined}>
          <div style={{ flex: 1, minWidth: 0 }}>
            <h3 style={{ fontSize: 16, minHeight: transcript ? undefined : 42, display: "flex", alignItems: "center", paddingRight: transcript ? 0 : 46 }}>{transcript ? "Another file" : "Add subtitles"}</h3>
            {transcript?.origin && <p className="one-line" style={{ fontSize: 13, color: C.muted }}>Now: {transcript.origin}</p>}
          </div>
          <Actions tools={transcript?.picked && transcript.origin && <RemoveTool of={transcript.origin} disabled={busy} onRemove={reset} />}>
            <Action icon={ICON.import} disabled={busy} onClick={() => picker.current?.click()}>{busy ? "Syncing" : "Choose file"}</Action>
          </Actions>
        </div>
        {error && <div style={{ marginTop: 8 }}><Notice tone="error">{error}</Notice></div>}
      </section>
      {choicesError ? <Notice tone="error">{choicesError}</Notice> : choices === undefined ? <Soon><Filling size={48} /></Soon> : choices?.length === 0 && (
        <p style={{ fontSize: 14, color: C.muted }}><Link href="/sources">Connect {language === "ja" ? "Jimaku or\u00a0SubDL" : "SubDL"}</Link> to find {languageName(language)} subtitles{"\u00a0"}automatically.</p>
      )}
      {choices?.map(({ type, files, error: problem }) => (
        <section key={type}>
          <h3 style={{ fontSize: 16, minHeight: 32, display: "flex", alignItems: "center" }}>From {CATALOG.find((c) => c.type === type)?.label}</h3>
          {problem ? <Notice tone="error">{problem}</Notice> : files.length === 0 ? <p style={{ fontSize: 14, color: C.muted }}>No subtitles found.</p> : (
            <ul className="rows">
              {files.map((f) => {
                const on = f.name === transcript?.origin;
                return (
                  <li key={f.url}>
                    <button type="button" className="tap-row row-button" disabled={busy} onClick={() => choose(f)} aria-current={on || undefined} style={{ gridTemplateColumns: "minmax(0, 1fr) auto", gap: 10, minHeight: 40, alignItems: "center", fontSize: 14, color: on ? C.good : undefined }}>
                      <span className="one-line">{f.name}</span>
                      {on && <Icon d={ICON.check} size={16} weight={2.6} />}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      ))}
    </div>
  );
}
