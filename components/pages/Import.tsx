"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { plural } from "@/lib/format";
import { C } from "@/lib/theme";
import { api } from "../api";
import { ICON } from "../Icon";
import { Action } from "../Tools";
import { More } from "../Unfold";
import { Card, Field, Notice } from "../ui";
import { useAction } from "../useAction";

type Reply = { added?: number; queued?: number; profiles?: string[]; review?: boolean };

const KINDS = {
  takeout: {
    title: "YouTube history", accept: ".zip,.json,application/zip,application/json", dated: true,
    summary: "Phones and TVs included.",
    help: "YouTube does not record watch time, so each video counts at full length. Videos in other languages are left out.",
    steps: ["Open takeout.google.com and deselect everything except YouTube.", "Under Multiple formats, change History to JSON.", "Create the export, then choose the zip file it\u00a0makes."],
  },
  netflix: {
    title: "Netflix history", accept: ".zip,.csv,application/zip,text/csv", dated: true,
    summary: "With real watch times.",
    help: "Netflix leaves out the audio language, so Zuke asks once per show.",
    steps: ["On netflix.com, open Account, then Security, then Personal info access.", "Request your data. Netflix can take up to 30 days.", "Choose the zip file it\u00a0makes."],
  },
  spotify: {
    title: "Spotify history", accept: ".zip,.json,application/zip,application/json", dated: true,
    summary: "Podcasts, and songs\u00a0too.",
    help: "Spotify leaves out the language, so Zuke asks once per podcast. Songs count only when the title, artist, or album has Japanese, Korean, Thai, Greek, or Hebrew\u00a0characters.",
    steps: ["On spotify.com, open Account, then Account privacy.", "Request Extended streaming history. It can take up to 30\u00a0days.", "Choose the zip file it\u00a0makes."],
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
        <Action icon={file ? ICON.edit : ICON.import} disabled={busy} onClick={() => input.current?.click()} aria-label={`Choose a file: ${k.title}`}>{file ? "Change" : "Choose file"}</Action>
      </div>
      {!file && !result && (
        <More label={kind === "csv" ? "What it should contain" : "How to get the file"} style={{ fontSize: 14, margin: "-8px 0 -4px" }}>
          <ol className="steps" style={{ marginTop: 2 }}>{k.steps.map((s) => <li key={s}>{s}</li>)}</ol>
          <p style={{ color: C.muted, marginTop: 6 }}>{k.help}</p>
        </More>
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
          {kind === "spotify" && <label style={{ display: "flex", alignItems: "center", gap: 10, minHeight: 32 }}><input type="checkbox" checked={songs} onChange={(e) => setSongs(e.target.checked)} />Count songs{"\u00a0"}too</label>}
          <button className="button primary" disabled={busy}>{busy ? "Importing" : "Import"}</button>
        </>
      )}
      {error && <Notice tone="error">{error}</Notice>}
      {result?.queued !== undefined && <Notice tone="good">{plural(result.queued, "video")} queued. Zuke checks about 20 a minute, so a long history can take hours. It keeps going after leaving this page.</Notice>}
      {result?.added !== undefined && <Notice tone="good">Added {plural(result.added, "entry", "entries")}. {result.review && <Link href="/review">Say which ones count</Link>}</Notice>}
    </form>
  );
}

const kinds = Object.keys(KINDS) as (keyof typeof KINDS)[];

export function Import({ waiting, failed }: { waiting: number; failed: { title: string | null; url: string; error: string }[] }) {
  return (
    <div className="columns">
      {waiting > 0 && <Notice>{plural(waiting, "video")} still being checked.</Notice>}
      <Card>
        <ul className="rows first-plain" style={{ marginBlock: -12 }}>
          {kinds.map((kind) => (
            <li key={kind} style={{ paddingBlock: 12 }}><Importer kind={kind} /></li>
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
