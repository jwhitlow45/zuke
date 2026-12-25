"use client";

import type { ReactNode } from "react";
import { languageName } from "@/lib/languages";
import type { Transcript } from "@/lib/transcripts";
import { api } from "./api";
import { useAction } from "./useAction";

/** Lyrics from the clipboard, for songs nobody has shared the words of. */

/** A song on Spotify, or a video on YouTube. */
export type LyricsOf = { s: string } | { v: string };
/** Lyrics as they are after a change. Without any, `problem` can say why. */
export type Changed = { language: string; transcript: Transcript | null; problem?: string };

/** Nothing where Zuke may not read it, which is anywhere but https and localhost, or wherever somebody says no. */
const onClipboard = async () => (await navigator.clipboard?.readText?.().catch(() => "")) ?? "";

/** `onNothing` offers a field to paste into instead. */
export function usePaste(of: LyricsOf, language: string, onChange: (changed: Changed) => void, onNothing: () => void) {
  const { busy, error, setError, run } = useAction();
  const send = async (text: string) => {
    const { transcript } = await api<{ transcript: Transcript }>("transcript/paste", { body: { ...of, language, text } });
    onChange({ language: transcript.language, transcript });
  };
  return {
    busy, error, setError, run,
    save: (text: string) => void run(() => send(text)),
    // Nothing may come before the clipboard is read, which browsers allow only in the tap itself.
    paste: () => void run(async () => { const text = await onClipboard(); await (text.trim() ? send(text) : onNothing()); }),
  };
}

/** What stands where the lyrics would be. `problem` is why they could not be looked for, and `again` tries once more. */
export function MissingLyrics({ of, language, problem, again, onChange, openField }: {
  of: LyricsOf; language: string; problem?: string | null; again?: () => void; onChange: (changed: Changed) => void; openField: () => void;
}) {
  const { busy, error, paste } = usePaste(of, language, onChange, openField);
  const link = (name: ReactNode, onClick: () => void) => <button type="button" className="link" disabled={busy} onClick={onClick}>{name}</button>;
  if (error) return <><span role="alert">{error}</span> {link(<>Try{"\u00a0"}again</>, paste)}</>;
  if (problem) return <>{problem} {again && <>{link(<>Try{"\u00a0"}again</>, again)} or </>}{link(<>{again ? "paste" : "Paste"}{"\u00a0"}lyrics</>, paste)}</>;
  return <>No {languageName(language)} lyrics for this{"\u00a0"}song. {link(<>Paste{"\u00a0"}some</>, paste)}</>;
}
