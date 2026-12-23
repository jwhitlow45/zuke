"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import type { Category } from "@/lib/categories";
import { clock, duration, plural } from "@/lib/format";
import { languageName } from "@/lib/languages";
import type { LinkInfo } from "@/lib/links";
import { C } from "@/lib/theme";
import { wallClock } from "@/lib/time";
import { api } from "../api";
import { EntryForm, emptyDraft, type Draft } from "../EntryForm";
import { Icon, ICON } from "../Icon";
import { Tiny } from "../Lively";
import { Card, Notice, PageTitle } from "../ui";
import { useAction } from "../useAction";
import { newSession } from "../useViewing";

export type Recent = { title: string; series: string | null; category: Category; language: string; seconds: number; subtitle_language: string | null; url: string | null; place: string | null };

const TIMER_KEY = "zuke-timer";
type Timed = { started: number; stopped?: number };

function readTimer(): Timed | null {
  try {
    const saved = JSON.parse(localStorage.getItem(TIMER_KEY) ?? "null") as Timed | number | null;
    return typeof saved === "number" ? { started: saved } : saved;
  } catch {
    return null;
  }
}
const writeTimer = (timer: Timed | null) => (timer ? localStorage.setItem(TIMER_KEY, JSON.stringify(timer)) : localStorage.removeItem(TIMER_KEY));
const minutesOf = (t: Timed) => Math.max(1, Math.round(((t.stopped ?? Date.now()) - t.started) / 60_000));

/**
 * Kept in the browser's storage, so it survives closing the tab or locking the
 * phone. A stopped one stays there until its time is logged, since leaving the
 * page in between would otherwise lose it.
 */
function Timer({ onStop, onDiscard }: { onStop: (timer: Timed) => void; onDiscard: () => void }) {
  const [timer, setTimer] = useState<Timed | null>(null);
  const [now, setNow] = useState(0);
  const change = (next: Timed | null) => { writeTimer(next); setTimer(next); setNow(Date.now()); };
  const stopped = useRef(onStop);
  stopped.current = onStop;
  useEffect(() => {
    const saved = readTimer();
    setTimer(saved);
    if (saved?.stopped) stopped.current(saved);
    setNow(Date.now());
    const tick = setInterval(() => setNow(Date.now()), 1000);
    // Another tab started, stopped, or logged it. Saving does the same in this one.
    const follow = (e: StorageEvent) => { if (e.key === TIMER_KEY || e.key === null) setTimer(readTimer()); };
    addEventListener("storage", follow);
    return () => { clearInterval(tick); removeEventListener("storage", follow); };
  }, []);
  if (!timer) return <button type="button" className="button small" onClick={() => change({ started: Date.now() })}><Icon d={ICON.timer} size={16} />Start a timer</button>;
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
      {/* Says the time is still going, even when the seconds are out of sight. */}
      {!timer.stopped && <span aria-hidden className="live-dot" />}
      <strong role="timer" style={{ fontSize: 20, marginRight: 6, fontVariantNumeric: "tabular-nums", letterSpacing: "-0.02em" }}>{timer.stopped ? duration(minutesOf(timer) * 60) : clock((now - timer.started) / 1000)}</strong>
      {!timer.stopped && (
        <button type="button" className="button small primary" onClick={() => { const done = { ...timer, stopped: Date.now() }; change(done); onStop(done); }}>
          <svg width="13" height="13" viewBox="0 0 24 24" aria-hidden style={{ flex: "none" }}><rect x="4" y="4" width="16" height="16" rx="3" fill="currentColor" /></svg>
          Stop
        </button>
      )}
      <button type="button" className="button small quiet" onClick={() => { change(null); if (timer.stopped) onDiscard(); }}>Discard</button>
    </div>
  );
}

function Episodes({ info, onUse }: { info: LinkInfo; onUse: (count: number) => void }) {
  const [count, setCount] = useState(1);
  // One entry holds a day at most.
  const most = Math.min(info.episodes ?? 999, info.seconds ? Math.floor(86_400 / info.seconds) : 999);
  const pick = (n: number) => {
    const next = Math.max(1, Math.min(most, n));
    setCount(next);
    onUse(next);
  };
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
      <span style={{ fontWeight: 600, fontSize: 14, flex: 1 }}>Episodes watched{info.episodes ? ` (of\u00a0${info.episodes})` : ""}</span>
      <button type="button" className="button small" aria-label="One fewer" onClick={() => pick(count - 1)}>−</button>
      <strong style={{ minWidth: 24, textAlign: "center", fontVariantNumeric: "tabular-nums" }}>{count}</strong>
      <button type="button" className="button small" aria-label="One more" onClick={() => pick(count + 1)}>+</button>
    </div>
  );
}

/** What a link or an earlier entry fills in, but the person may have chosen first. */
const CHOICES = ["category", "kindChosen", "language", "subtitle_language", "when", "notes"] as const;

export function Log({ languages, places, timezone, recent, shared }: { languages: string[]; places: string[]; timezone: string; recent: Recent[]; shared: string | null }) {
  const router = useRouter();
  const blank = emptyDraft(languages[0] ?? "ja");
  const [link, setLink] = useState(shared ?? "");
  const [info, setInfo] = useState<LinkInfo | null>(null);
  const [draft, setDraft] = useState<Draft>(blank);
  // Changing the key remounts the form, which is what loads a new draft into it.
  const [version, setVersion] = useState(0);
  const [saved, setSaved] = useState<string | null>(null);
  const { busy, error, setError, run } = useAction();

  /** The form as it stands, and the parts of it somebody entered by hand. Nothing filled in later may wipe those. */
  const typed = useRef(draft);
  const own = useRef<Partial<Draft>>({});
  const timed = useRef(false);
  const timedFrom = useRef("");
  // The same thing sent again after a lost answer carries the same id, so it is not logged twice.
  const attempt = useRef({ id: "", text: "" });
  // Remounting the timer makes it look at the storage again.
  const [timers, setTimers] = useState(0);

  const load = (next: Draft) => {
    typed.current = next;
    setDraft(next);
    setVersion((v) => v + 1);
    setSaved(null);
  };
  const fill = (next: Partial<Draft>, keep: readonly (keyof Draft)[]) => {
    const entered = { ...own.current, ...Object.fromEntries(Object.entries(typed.current).filter(([key, value]) => value !== draft[key as keyof Draft] && (key !== "category" || typed.current.kindChosen))) };
    own.current = Object.fromEntries(Object.entries(entered).filter(([key]) => (keep as string[]).includes(key) || (key === "minutes" && timed.current)));
    load({ ...blank, ...next, ...own.current, source: next.source ?? (timed.current ? "timer" : undefined), estimated: next.estimated && !own.current.minutes });
  };
  const stopTimer = (timer: Timed) => {
    timed.current = true;
    timedFrom.current = wallClock(new Date(timer.started), timezone);
    fill({ ...typed.current, source: typed.current.source ?? "timer" }, Object.keys(blank) as (keyof Draft)[]);
    const minutes = (own.current.minutes = String(minutesOf(timer)));
    // An entry belongs to the day it began, and by the time this one is logged it may be past midnight.
    const when = (own.current.when ||= timedFrom.current);
    load({ ...typed.current, minutes, when, estimated: false });
  };
  const discardTimer = () => {
    timed.current = false;
    delete own.current.minutes;
    const when = typed.current.when === timedFrom.current ? "" : typed.current.when;
    if (!when) delete own.current.when;
    load({ ...typed.current, minutes: "", when, source: typed.current.source === "timer" ? undefined : typed.current.source });
  };

  const minutes = (seconds: number | null) => (seconds ? String(Math.round((seconds / 60) * 10) / 10) : "");
  const fromInfo = (i: LinkInfo, patch: Partial<Draft> = {}): Partial<Draft> => ({
    title: i.title, series: i.series ?? "", category: i.category, url: i.url,
    // A page that only describes a show leaves the place to whoever watched it.
    site: i.site ?? (typed.current.site === draft.site ? "" : typed.current.site),
    source: i.source, media_ref: i.mediaRef, estimated: true, minutes: minutes(i.seconds),
    language: i.language ?? blank.language, ...patch, whole: patch.minutes ?? minutes(i.seconds),
  });

  const look = (address: string) =>
    run(async () => {
      // Minutes entered for the last link say nothing about this one.
      const keep = info ? CHOICES : ([...CHOICES, "minutes"] as const);
      setInfo(null);
      const found = await api<LinkInfo>("link", { body: { url: address } });
      setInfo(found);
      if (found.kind === "single") fill(fromInfo(found), keep);
      if (found.kind === "episodes") fill(fromInfo(found, { title: `${found.title}, 1 episode` }), keep);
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
      <PageTitle aside={<Timer key={timers} onStop={stopTimer} onDiscard={discardTimer} />}>Log</PageTitle>
      {saved && (
        <div style={{ marginBottom: 12 }}>
          <Notice tone="good"><Tiny />{saved} <Link href="/">See{"\u00a0"}today</Link></Notice>
        </div>
      )}
      <div className="columns two beside" style={{ alignItems: "start" }}>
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
                <Episodes key={info.url} info={info} onUse={(n) => fill(fromInfo(info, { title: `${info.title}, ${plural(n, "episode")}`, minutes: minutes((info.seconds ?? 0) * n) }), [...CHOICES, "title", "series", "url"])} />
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
              <ul style={{ marginTop: 14, maxHeight: 340, overflowY: "auto" }}>
                {info.choices.map((c, i) => (
                  <li key={i} style={{ borderTop: `1px solid ${C.line}` }}>
                    <button
                      type="button"
                      style={{ width: "100%", border: 0, background: "none", textAlign: "left", padding: "10px 2px", display: "flex", gap: 12, minHeight: 44 }}
                      onClick={() => (info.kind === "playlist" && c.url ? (setLink(c.url), void look(c.url)) : fill(fromInfo(info, { title: c.title, series: info.title, minutes: minutes(c.seconds), url: c.url ?? info.url }), CHOICES))}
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
            <div className="scroll-x chips" role="group" aria-label="Log again">
              {recent.map((r, i) => (
                <button
                  type="button" key={i} className="shortcut"
                  onClick={() => { setInfo(null); fill({ title: r.title, series: r.series ?? "", category: r.category, language: r.language, minutes: String(Math.round(r.seconds / 60)), subtitle_language: r.subtitle_language ?? "", url: r.url ?? "", site: r.place ?? "" }, ["when", "notes"]); }}
                >
                  <span className="badge"><Icon d={ICON.again} size={16} /></span>
                  <strong className="one-line">{r.series ?? r.title}</strong>
                  <small className="one-line">{[duration(r.seconds), languages.length > 1 && r.language ? languageName(r.language) : null, r.place].filter(Boolean).join(" · ")}</small>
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
            places={places}
            timezone={timezone}
            submitLabel="Log it"
            onChange={(d) => { typed.current = d; }}
            onSubmit={async (body) => {
              const text = JSON.stringify(body);
              if (attempt.current.text !== text) attempt.current = { id: newSession(), text };
              await api("entries", { body: { ...body, form: attempt.current.id } });
              attempt.current = { id: "", text: "" };
              if (timed.current) { writeTimer(null); setTimers((n) => n + 1); }
              timed.current = false;
              own.current = {};
              setError(null);
              setInfo(null);
              setLink("");
              load(blank);
              setSaved(`Logged ${duration(Number(body.seconds))} of ${String(body.title)}.`);
              window.scrollTo({ top: 0 });
              // Drops the shared link from the address, so a reload cannot look it up again.
              if (shared) router.replace("/log");
              router.refresh();
            }}
          />
        </Card>
        <p style={{ fontSize: 14, color: C.muted }}>Lots to add? <Link href="/import">Import a file</Link> from YouTube, Netflix, or a{"\u00a0"}spreadsheet.</p>
      </div>
    </>
  );
}
