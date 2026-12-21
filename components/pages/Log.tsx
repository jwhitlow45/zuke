"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import type { Category } from "@/lib/categories";
import { clock, duration, plural } from "@/lib/format";
import { languageName } from "@/lib/languages";
import type { LinkInfo } from "@/lib/links";
import { C } from "@/lib/theme";
import { api } from "../api";
import { EntryForm, emptyDraft, type Draft } from "../EntryForm";
import { Tiny } from "../Lively";
import { Card, Notice, PageTitle } from "../ui";
import { useAction } from "../useAction";

export type Recent = { title: string; series: string | null; category: Category; language: string; seconds: number; subtitle_language: string | null; url: string | null };

const TIMER_KEY = "zuke-timer";

/** Kept in the browser's storage, so it survives closing the tab or locking the phone. */
function Timer({ onStop }: { onStop: (minutes: number) => void }) {
  const [started, setStarted] = useState<number | null>(null);
  const [now, setNow] = useState(0);
  useEffect(() => {
    const saved = Number(localStorage.getItem(TIMER_KEY));
    if (saved > 0) setStarted(saved);
    setNow(Date.now());
    const tick = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(tick);
  }, []);
  const stop = (save: boolean) => {
    localStorage.removeItem(TIMER_KEY);
    if (save && started) onStop(Math.max(1, Math.round((Date.now() - started) / 60_000)));
    setStarted(null);
  };
  if (!started) {
    return (
      <button type="button" className="button small" onClick={() => { const t = Date.now(); localStorage.setItem(TIMER_KEY, String(t)); setStarted(t); setNow(t); }}>
        Start a timer
      </button>
    );
  }
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
      <strong role="timer" style={{ fontSize: 20, marginRight: 6, fontVariantNumeric: "tabular-nums", letterSpacing: "-0.02em" }}>{clock((now - started) / 1000)}</strong>
      <button type="button" className="button small primary" onClick={() => stop(true)}>Stop</button>
      <button type="button" className="button small quiet" onClick={() => stop(false)}>Discard</button>
    </div>
  );
}

function Episodes({ info, onUse }: { info: LinkInfo; onUse: (count: number) => void }) {
  const [count, setCount] = useState(1);
  const pick = (n: number) => {
    const next = Math.min(info.episodes ?? 999, Math.max(1, n));
    setCount(next);
    onUse(next);
  };
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
      <span style={{ fontWeight: 600, fontSize: 14, flex: 1 }}>Episodes watched{info.episodes ? ` (of ${info.episodes})` : ""}</span>
      <button type="button" className="button small" aria-label="One fewer" onClick={() => pick(count - 1)}>−</button>
      <strong style={{ minWidth: 24, textAlign: "center", fontVariantNumeric: "tabular-nums" }}>{count}</strong>
      <button type="button" className="button small" aria-label="One more" onClick={() => pick(count + 1)}>+</button>
    </div>
  );
}

export function Log({ languages, recent, shared }: { languages: string[]; recent: Recent[]; shared: string | null }) {
  const router = useRouter();
  const blank = emptyDraft(languages[0] ?? "ja");
  const [link, setLink] = useState(shared ?? "");
  const [info, setInfo] = useState<LinkInfo | null>(null);
  const [draft, setDraft] = useState<Draft>(blank);
  // Changing the key remounts the form, which is what loads a new draft into it.
  const [version, setVersion] = useState(0);
  const [saved, setSaved] = useState<string | null>(null);
  const { busy, error, setError, run } = useAction();

  const fill = (next: Partial<Draft>) => {
    setDraft({ ...blank, ...next });
    setVersion((v) => v + 1);
    setSaved(null);
  };

  const minutes = (seconds: number | null) => (seconds ? String(Math.round((seconds / 60) * 10) / 10) : "");
  const fromInfo = (i: LinkInfo, patch: Partial<Draft> = {}): Partial<Draft> => ({
    title: i.title, series: i.series ?? "", category: i.category, url: i.url, source: i.source, media_ref: i.mediaRef, estimated: true, minutes: minutes(i.seconds),
    language: i.language ?? blank.language, ...patch,
  });

  const look = (address: string) =>
    run(async () => {
      setInfo(null);
      const found = await api<LinkInfo>("link", { body: { url: address } });
      setInfo(found);
      if (found.kind === "single") fill(fromInfo(found));
      if (found.kind === "episodes") fill(fromInfo(found, { title: `${found.title}, 1 episode` }));
    });

  // A link shared from another app is looked up right away. The ref keeps
  // React's development double run from asking twice.
  const looked = useRef(false);
  useEffect(() => {
    if (shared && !looked.current) {
      looked.current = true;
      void look(shared);
    }
  });

  const other = info?.language && !languages.includes(info.language) ? info.language : null;

  return (
    <>
      <PageTitle aside={<Timer onStop={(m) => fill({ minutes: String(m), source: "timer" })} />}>Log</PageTitle>
      {saved && (
        <div style={{ marginBottom: 16 }}>
          <Notice tone="good"><Tiny />{saved} <Link href="/">See{"\u00a0"}today</Link></Notice>
        </div>
      )}
      <div className="columns two" style={{ alignItems: "start" }}>
        <div className="columns">
          <Card>
            <form style={{ display: "grid", gap: 10 }} onSubmit={(e) => { e.preventDefault(); setSaved(null); void look(link); }}>
              <div style={{ display: "flex", gap: 8 }}>
                <input className="field" inputMode="url" aria-label="Link to look up" aria-describedby="link-help" placeholder="Paste a link" value={link} onChange={(e) => setLink(e.target.value)} autoComplete="off" required />
                <button className="button primary" style={{ flex: "none" }} disabled={busy || !link.trim()}>{busy ? "Looking" : "Look up"}</button>
              </div>
              <p id="link-help" style={{ fontSize: 13, color: C.muted, marginTop: -4 }}>YouTube, podcasts, AniList, Niconico, and more</p>
              {error && <Notice tone="error">{error}</Notice>}
              {info?.note && <Notice>{info.note}</Notice>}
              {other && <Notice>This looks like it is in {languageName(other)}, which is not one of your languages.</Notice>}
            </form>

            {info?.kind === "episodes" && (
              <div style={{ marginTop: 16 }}>
                <Episodes key={info.url} info={info} onUse={(n) => fill(fromInfo(info, { title: `${info.title}, ${plural(n, "episode")}`, minutes: minutes((info.seconds ?? 0) * n) }))} />
              </div>
            )}

            {info?.kind === "playlist" && info.playlistId && (
              <div style={{ marginTop: 16, display: "grid", gap: 12 }}>
                <p><strong>{info.title}</strong>: {plural(info.choices?.length ?? 0, "video")}, {duration(info.seconds ?? 0)}</p>
                <button
                  type="button" className="button" disabled={busy}
                  onClick={() => run(async () => { const r = await api<{ queued: number }>("import/playlist", { body: { playlist: info.playlistId } }); setInfo(null); setLink(""); setSaved(`${plural(r.queued, "video")} queued. They appear over the next few minutes, without any in other languages.`); })}
                >
                  I watched all of these today
                </button>
              </div>
            )}
            {(info?.kind === "playlist" || info?.kind === "choices") && info.choices && (
              <ul style={{ marginTop: 14, maxHeight: 340, overflowY: "auto", borderTop: `1px solid ${C.line}` }}>
                {info.choices.map((c, i) => (
                  <li key={i} style={{ borderBottom: `1px solid ${C.line}` }}>
                    <button
                      type="button"
                      style={{ width: "100%", border: 0, background: "none", textAlign: "left", padding: "10px 2px", display: "flex", gap: 12, minHeight: 44 }}
                      onClick={() => (info.kind === "playlist" && c.url ? (setLink(c.url), void look(c.url)) : fill(fromInfo(info, { title: c.title, series: info.title, minutes: minutes(c.seconds), url: c.url ?? info.url })))}
                    >
                      <span style={{ flex: 1 }}>{c.title}</span>
                      <span style={{ color: C.muted }}>{c.seconds ? duration(c.seconds) : ""}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </Card>
          {recent.length > 0 && (
            <div className="scroll-x" role="group" aria-label="Log again" style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <span style={{ fontSize: 13, color: C.muted, flex: "none" }}>Again:</span>
              {recent.map((r, i) => (
                <button
                  type="button" key={i} className="chip" style={{ flex: "none", maxWidth: 220 }}
                  onClick={() => { setInfo(null); fill({ title: r.title, series: r.series ?? "", category: r.category, language: r.language, minutes: String(Math.round(r.seconds / 60)), subtitle_language: r.subtitle_language ?? "", url: r.url ?? "" }); }}
                >
                  <span className="one-line">{r.series ?? r.title}</span>
                </button>
              ))}
            </div>
          )}
        </div>

        <Card title="Details">
          <EntryForm
            key={version}
            draft={draft}
            languages={languages}
            submitLabel="Log it"
            onSubmit={async (body) => {
              await api("entries", { body });
              setError(null);
              setInfo(null);
              setLink("");
              fill({});
              setSaved(`Logged ${duration(Number(body.seconds))} of ${String(body.title)}.`);
              window.scrollTo({ top: 0 });
              // Drops the shared link from the address, so a reload cannot look it up again.
              if (shared) router.replace("/log");
              router.refresh();
            }}
          />
        </Card>
      </div>
      <p style={{ marginTop: 12, fontSize: 14, color: C.muted }}>
        Lots to add? <Link href="/import">Import a file</Link> from YouTube, Netflix, or a spreadsheet.
      </p>
    </>
  );
}
