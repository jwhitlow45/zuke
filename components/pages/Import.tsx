"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { plural } from "@/lib/format";
import { C } from "@/lib/theme";
import { api } from "../api";
import { Card, Field, Notice } from "../ui";
import { useAction } from "../useAction";

type Reply = { added?: number; queued?: number; profiles?: string[]; review?: boolean };

const KINDS = {
  takeout: {
    title: "YouTube history", accept: ".zip,.json,application/zip,application/json", dated: true,
    summary: "Phones and TVs included.",
    help: "YouTube does not record how long you watched, so each video counts at full length. Videos in other languages are left out.",
    steps: ["Open takeout.google.com and deselect everything except YouTube.", "Under Multiple formats, change History to JSON.", "Create the export, then choose the zip file it gives\u00a0you."],
  },
  netflix: {
    title: "Netflix history", accept: ".zip,.csv,application/zip,text/csv", dated: true,
    summary: "With real watch times.",
    help: "Netflix leaves out the audio language, so you are asked once per show.",
    steps: ["On netflix.com, open Account, then Security, then Personal info access.", "Request your data. Netflix can take up to 30 days.", "Choose the zip file it gives\u00a0you."],
  },
  spotify: {
    title: "Spotify history", accept: ".zip,.json,application/zip,application/json", dated: true,
    summary: "Podcasts, and songs\u00a0too.",
    help: "Spotify leaves out the language, so you are asked once per podcast. Songs count only when their names are written in a language you are learning.",
    steps: ["On spotify.com, open Account, then Account privacy.", "Request Extended streaming history. It can take up to 30\u00a0days.", "Choose the zip file it gives\u00a0you."],
  },
  csv: {
    title: "Spreadsheet", accept: ".csv,text/csv", dated: false,
    summary: "A CSV file, such as an export from Zuke.",
    help: "Only title and minutes are required.",
    steps: ["Make the first line name the columns: date, title, minutes, category, language, series, url, subtitles, notes.", "Save it as CSV."],
  },
} as const;

/** One line until a file is chosen. Everything about that file comes after, in the order it is needed. */
function Importer({ kind }: { kind: keyof typeof KINDS }) {
  const k = KINDS[kind];
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [songs, setSongs] = useState(false);
  const [since, setSince] = useState("");
  const [profiles, setProfiles] = useState<string[] | null>(null);
  const [profile, setProfile] = useState("");
  const [result, setResult] = useState<Reply | null>(null);
  const { busy, error, setError, run } = useAction();
  const choose = (chosen: File | undefined) => {
    if (!chosen) return;
    setResult(null); setProfiles(null); setProfile(""); setError(null); setFile(chosen);
  };
  return (
    <form
      style={{ display: "grid", gap: 10 }}
      onSubmit={(e) => {
        e.preventDefault();
        void run(async () => {
          setResult(null);
          const params = new URLSearchParams({ ...(since && { since }), ...(profile && { profile }), ...(songs && { songs: "1" }) });
          const reply = await api<Reply>(`import/${kind}?${params}`, { raw: file ?? "" });
          if (reply.profiles) return setProfiles(reply.profiles);
          setResult(reply);
          setFile(null);
          // The number beside History counts what is waiting there.
          router.refresh();
        });
      }}
    >
      <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
        <div style={{ flex: 1, minWidth: 0 }}>
          <strong>{k.title}</strong>
          <p style={{ color: C.muted, fontSize: 14, lineHeight: 1.4, overflowWrap: "anywhere" }}>{file?.name ?? k.summary}</p>
        </div>
        {/* The browser's own file box shows a second button and its own words, so it stays hidden behind this one. */}
        <input ref={input} type="file" accept={k.accept} hidden onChange={(e) => { choose(e.target.files?.[0]); e.target.value = ""; }} />
        <button type="button" className="button small" disabled={busy} onClick={() => input.current?.click()} aria-label={`Choose a file: ${k.title}`}>{file ? "Change" : "Choose file"}</button>
      </div>
      {!file && !result && (
        <details style={{ fontSize: 14, marginTop: -6 }}>
          <summary style={{ color: C.accent, fontWeight: 600 }}>{kind === "csv" ? "What it should contain" : "How to get the file"}</summary>
          <ol style={{ listStyle: "decimal", paddingLeft: 20, marginTop: 6, display: "grid", gap: 4 }}>{k.steps.map((s) => <li key={s}>{s}</li>)}</ol>
          <p style={{ color: C.muted, marginTop: 6 }}>{k.help}</p>
        </details>
      )}
      {file && (
        <>
          {k.dated && <Field label="Only from this date on (optional)"><input className="field" type="date" value={since} onChange={(e) => setSince(e.target.value)} /></Field>}
          {profiles && (
            <Field label="Whose viewing is this?">
              <select className="field" value={profile} onChange={(e) => setProfile(e.target.value)} required>
                <option value="" disabled>Choose a profile</option>
                {profiles.map((p) => <option key={p}>{p}</option>)}
              </select>
            </Field>
          )}
          {kind === "spotify" && <label style={{ display: "flex", alignItems: "center", gap: 10, minHeight: 32 }}><input type="checkbox" style={{ width: 20, height: 20, accentColor: C.accent }} checked={songs} onChange={(e) => setSongs(e.target.checked)} />Count songs{"\u00a0"}too</label>}
          <button className="button primary" disabled={busy}>{busy ? "Importing" : "Import"}</button>
        </>
      )}
      {error && <Notice tone="error">{error}</Notice>}
      {result?.queued !== undefined && <Notice tone="good">{plural(result.queued, "video")} queued. Zuke checks about 20 a minute, so a long history can take hours. You can leave this page.</Notice>}
      {result?.added !== undefined && <Notice tone="good">Added {plural(result.added, "entry", "entries")}. {result.review && <Link href="/review">Say which ones count</Link>}</Notice>}
    </form>
  );
}

export function Import({ waiting, failed }: { waiting: number; failed: { title: string | null; url: string; error: string }[] }) {
  return (
    <div className="columns">
      {waiting > 0 && <Notice>{plural(waiting, "video")} still being checked.</Notice>}
      <Card>
        <ul>
          {(Object.keys(KINDS) as (keyof typeof KINDS)[]).map((kind, i) => (
            <li key={kind} style={{ borderTop: i ? `1px solid ${C.line}` : 0, padding: i ? "12px 0" : "0 0 12px" }}><Importer kind={kind} /></li>
          ))}
        </ul>
      </Card>
      {failed.length > 0 && (
        <Card title="Could not be read">
          <ul style={{ display: "grid", gap: 8 }}>{failed.map((f) => <li key={f.url}><a href={f.url} target="_blank" rel="noreferrer">{f.title || f.url}</a> <span style={{ color: C.muted }}>{f.error}</span></li>)}</ul>
        </Card>
      )}
    </div>
  );
}
