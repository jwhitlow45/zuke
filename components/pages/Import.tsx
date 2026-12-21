"use client";

import Link from "next/link";
import { useState } from "react";
import { plural } from "@/lib/format";
import { C } from "@/lib/theme";
import { api } from "../api";
import { Card, Field, Notice } from "../ui";
import { useAction } from "../useAction";

type Reply = { added?: number; queued?: number; profiles?: string[]; review?: boolean };

const KINDS = {
  takeout: {
    title: "YouTube history", accept: ".json,application/json", dated: true,
    help: "Includes videos watched on phones and TVs. YouTube does not record how long you watched, so each one counts at full length. Videos in other languages are left out.",
    steps: ["Open takeout.google.com and deselect everything except YouTube.", "Under Multiple formats, change History to JSON.", "Create the export, then choose watch-history.json from the download."],
  },
  netflix: {
    title: "Netflix history", accept: ".csv,text/csv", dated: true,
    help: "Includes real watch times, but not the audio language, so you are asked once per show.",
    steps: ["On netflix.com, open Account, then Security, then Personal info access.", "Request your data. Netflix can take up to 30 days.", "Choose ViewingActivity.csv from the CONTENT_INTERACTION folder."],
  },
  csv: {
    title: "Spreadsheet", accept: ".csv,text/csv", dated: false,
    help: "A CSV file whose first line names the columns: date, title, minutes, category, language, series, url, subtitles, notes. Only title and minutes are required.",
    steps: [],
  },
} as const;

function Importer({ kind }: { kind: keyof typeof KINDS }) {
  const k = KINDS[kind];
  const [text, setText] = useState<string | null>(null);
  const [since, setSince] = useState("");
  const [profiles, setProfiles] = useState<string[] | null>(null);
  const [profile, setProfile] = useState("");
  const [result, setResult] = useState<Reply | null>(null);
  const { busy, error, run } = useAction();
  return (
    <Card title={k.title}>
      <form
        style={{ display: "grid", gap: 10 }}
        onSubmit={(e) => {
          e.preventDefault();
          void run(async () => {
            setResult(null);
            const params = new URLSearchParams({ ...(since && { since }), ...(profile && { profile }) });
            const reply = await api<Reply>(`import/${kind}?${params}`, { raw: text ?? "" });
            if (reply.profiles) setProfiles(reply.profiles);
            else setResult(reply);
          });
        }}
      >
        <p style={{ color: C.muted, fontSize: 15 }}>{k.help}</p>
        {k.steps.length > 0 && (
          <details>
            <summary style={{ color: C.accent, fontWeight: 600 }}>How to get the file</summary>
            <ol style={{ listStyle: "decimal", paddingLeft: 20, marginTop: 8, display: "grid", gap: 6 }}>{k.steps.map((s) => <li key={s}>{s}</li>)}</ol>
          </details>
        )}
        <Field label="File">
          <input className="field" type="file" accept={k.accept} required onChange={(e) => { const file = e.target.files?.[0]; setResult(null); setProfiles(null); setProfile(""); void file?.text().then(setText); }} />
        </Field>
        {k.dated && <Field label="Only from this date on (optional)"><input className="field" type="date" value={since} onChange={(e) => setSince(e.target.value)} /></Field>}
        {profiles && (
          <Field label="Whose viewing is this?">
            <select className="field" value={profile} onChange={(e) => setProfile(e.target.value)} required>
              <option value="" disabled>Choose a profile</option>
              {profiles.map((p) => <option key={p}>{p}</option>)}
            </select>
          </Field>
        )}
        {error && <Notice tone="error">{error}</Notice>}
        {result?.queued !== undefined && <Notice tone="good">{plural(result.queued, "video")} queued. Zuke checks about 20 a minute, so a long history can take hours. You can leave this page.</Notice>}
        {result?.added !== undefined && <Notice tone="good">Added {plural(result.added, "entry", "entries")}. {result.review && <Link href="/review">Say which ones count</Link>}</Notice>}
        <button className="button primary" disabled={busy || !text}>{busy ? "Importing" : "Import"}</button>
      </form>
    </Card>
  );
}

export function Import({ waiting, failed }: { waiting: number; failed: { title: string | null; url: string; error: string }[] }) {
  return (
    <div className="columns">
      {waiting > 0 && <Notice>{plural(waiting, "video")} still being checked.</Notice>}
      <div className="columns two" style={{ alignItems: "start" }}>
        <Importer kind="takeout" />
        <div className="columns"><Importer kind="netflix" /><Importer kind="csv" /></div>
      </div>
      {failed.length > 0 && (
        <Card title="Could not be read">
          <ul style={{ display: "grid", gap: 8 }}>{failed.map((f) => <li key={f.url}><a href={f.url} target="_blank" rel="noreferrer">{f.title || f.url}</a> <span style={{ color: C.muted }}>{f.error}</span></li>)}</ul>
        </Card>
      )}
    </div>
  );
}
