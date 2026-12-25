"use client";

import { useEffect, useState, type CSSProperties, type ReactNode } from "react";
import { isTimed } from "@/lib/subtitles";
import { C } from "@/lib/theme";
import type { Transcript } from "@/lib/transcripts";
import { api } from "./api";
import { calm } from "./calm";
import { ICON } from "./Icon";
import { usePaste, type Changed, type LyricsOf } from "./PasteLyrics";
import { Timing } from "./Timing";
import { Action, RemoveTool } from "./Tools";
import { useFocusFirst } from "./useFocusFirst";

/** Its buttons stay at the top however long the words beside them are, and what is under it takes the place of what was there, so nothing moves from under a finger. */
const ROW: CSSProperties = { display: "flex", alignItems: "start", gap: 10, minHeight: 40 }, WORDS: CSSProperties = { flex: 1, minWidth: 0, alignSelf: "center" };
/** Said in the row itself. Under it, the edge of the menu or the keyboard of a phone could hide it. */
const Problem = ({ children }: { children: ReactNode }) => <p role="alert" style={{ ...WORDS, fontSize: 14, lineHeight: 1.35, color: C.danger }}>{children}</p>;

/** For where the clipboard is not to be had. `alone` is when nothing else is in the menu, whose closing button then needs room beside it. */
function PasteField({ alone, busy, error, onEdit, onSave }: { alone: boolean; busy: boolean; error: string | null; onEdit: () => void; onSave: (text: string) => void }) {
  const [text, setText] = useState("");
  const form = useFocusFirst();
  // Opened at the lower edge of the menu, it would be out of sight.
  useEffect(() => {
    const box = form.current!.closest(".sheet-body");
    if (!box) return;
    const field = form.current!.getBoundingClientRect(), menu = box.getBoundingClientRect();
    const by = Math.min(field.bottom + 12 - menu.bottom, field.top - menu.top);
    if (by > 0) box.scrollBy({ top: by, behavior: calm() ? "instant" : "smooth" });
  }, [form]);
  return (
    <form ref={form} onSubmit={(e) => { e.preventDefault(); onSave(text); }}>
      {/* The button is above the field because the keyboard of a phone covers what is below. */}
      <div style={{ ...ROW, paddingRight: alone ? "var(--close-room, 46px)" : undefined }}>
        {error ? <Problem>{error}</Problem> : <h3 style={{ ...WORDS, fontSize: 16 }}>Paste lyrics</h3>}
        <button className="button small primary" disabled={busy || !text.trim()}>Save</button>
      </div>
      <textarea className="field" aria-label="Lyrics" placeholder={"Plain text, or LRC with\u00a0times"} rows={4} autoCapitalize="none" spellCheck={false} value={text} onChange={(e) => { setText(e.target.value); onEdit(); }} style={{ display: "block", marginTop: 8 }} />
    </form>
  );
}

/** Where lyrics are from. Automatic captions stand in for them on a video. */
function From({ transcript: { automatic, picked } }: { transcript: Transcript }) {
  if (automatic) return <>Automatic captions from{"\u00a0"}YouTube.</>;
  if (picked) return <>Pasted{"\u00a0"}lyrics.</>;
  return <>Lyrics from <a href="https://lrclib.net" target="_blank" rel="noreferrer">LRCLIB</a>, where people share{"\u00a0"}them.</>;
}

/** What there is to set about lyrics, and where they are from. `children` is said at the end. Without a transcript, there is only a field to paste one into. */
export function LyricsOptions({ of, language, transcript, onChange, shift, onShift, matching, onMatch, hint, children }: {
  of: LyricsOf; language: string; transcript: Transcript | null; onChange: (changed: Changed) => void;
  shift: number; onShift: (shift: number) => void; matching: boolean; onMatch: (on: boolean) => void; hint: string; children?: ReactNode;
}) {
  const [typing, setTyping] = useState(false);
  const { busy, error, setError, run, save, paste } = usePaste(of, language, (changed) => { setTyping(false); onChange(changed); }, () => setTyping(true));
  const reset = () => void run(async () => onChange(await api<Changed>("transcript/reset", { body: { ...of, language } })));
  const timed = Boolean(transcript && isTimed(transcript.lines)), pasted = Boolean(transcript?.origin && transcript.picked);
  if (typing || !transcript) return <PasteField alone={!transcript} busy={busy} error={error} onEdit={() => setError(null)} onSave={save} />;
  return (
    <div>
      <div style={ROW}>
        {error ? <Problem>{error}</Problem> : <p style={{ ...WORDS, fontSize: 13, color: C.muted }}><From transcript={transcript} /></p>}
        {/* Before the other button, which then stays where it was tapped. */}
        {pasted && <RemoveTool of="Pasted lyrics" disabled={busy} onRemove={reset} />}
        <Action icon={ICON.import} disabled={busy} onClick={paste}>{transcript.automatic ? "Paste lyrics" : "Paste others"}</Action>
      </div>
      {pasted && !timed && <p style={{ fontSize: 13, color: C.muted, paddingBottom: 4 }}>This text has no times, so it does not follow the{"\u00a0"}song. Text from an LRC{"\u00a0"}file{"\u00a0"}does.</p>}
      {timed && !transcript.automatic && <Timing shift={shift} onShift={onShift} matching={matching} onMatch={onMatch} hint={hint} />}
      {children && <p style={{ marginTop: 8, fontSize: 14, color: C.muted }}>{children}</p>}
    </div>
  );
}
