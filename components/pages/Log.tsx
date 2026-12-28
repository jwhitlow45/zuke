"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { Category } from "@/lib/categories";
import { clock, duration, plural } from "@/lib/format";
import { languageName } from "@/lib/languages";
import type { LinkInfo } from "@/lib/links";
import { C } from "@/lib/theme";
import { wallClock } from "@/lib/time";
import { api } from "../api";
import { EntryForm, emptyDraft, type Draft } from "../EntryForm";
import { focusOnPage, lost } from "../focus";
import { Icon, ICON } from "../Icon";
import { Tiny } from "../Lively";
import { forgetForm, formLeft, keepForm } from "../tabs";
import { isTimer, onLogWish, readTimer, writeTimer, type Timed, type Wish } from "../timer";
import { Action, Stepper } from "../Tools";
import { Card, Notice, PageTitle } from "../ui";
import { useAction } from "../useAction";
import { newSession } from "../useViewing";

export type Recent = { title: string; series: string | null; category: Category; language: string; seconds: number; subtitle_language: string | null; url: string | null; place: string | null };

const minutesOf = (t: Timed) => Math.max(1, Math.round(((t.stopped ?? Date.now()) - t.started) / 60_000));

/** A stopped one is kept until its time is logged, since leaving the page in between would otherwise lose it. */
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
    // Another tab started, stopped, or logged it. Saving does the same in this one.
    const follow = (e: StorageEvent) => { if (isTimer(e.key)) { setTimer(readTimer()); setNow(Date.now()); } };
    addEventListener("storage", follow);
    return () => removeEventListener("storage", follow);
  }, []);
  const running = timer !== null && !timer.stopped;
  useEffect(() => {
    if (!running) return;
    const tick = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(tick);
  }, [running]);
  if (!timer) return <Action icon={ICON.timer} onClick={() => change({ started: Date.now() })}>Start a timer</Action>;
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
      <Action style={{ marginLeft: 8 }} onClick={() => { change(null); if (timer.stopped) onDiscard(); }}>Discard</Action>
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
      <Stepper label="Episodes watched" less="One fewer" more="One more" onLess={count > 1 ? () => pick(count - 1) : undefined} onMore={count < most ? () => pick(count + 1) : undefined}>{count}</Stepper>
    </div>
  );
}

/** What a link or an earlier entry fills in, but the person may have chosen first. */
const CHOICES = ["category", "kindChosen", "language", "subtitle_language", "when", "notes"] as const;

/** All of it, so it reads the same after a visit to another page. */
type Kept = { link: string; info: LinkInfo | null; typed: Draft; own: Partial<Draft>; timedFrom: string | null; attempt: { id: string; text: string } };

export function Log({ account, languages, places, timezone, recent, shared }: { account: string; languages: string[]; places: string[]; timezone: string; recent: Recent[]; shared: string | null }) {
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
  /** What was last put into the form, which tells what was entered since. */
  const loaded = useRef(draft);
  const own = useRef<Partial<Draft>>({});
  const timed = useRef(false);
  const timedFrom = useRef("");
  // The same thing sent again after a lost answer carries the same id, so it is not logged twice.
  const attempt = useRef({ id: "", text: "" });
  // Remounting the timer makes it look at the storage again.
  const [timers, setTimers] = useState(0);

  const load = (next: Draft) => {
    typed.current = next;
    loaded.current = next;
    setDraft(next);
    setVersion((v) => v + 1);
    setSaved(null);
  };
  const entered = (): Partial<Draft> => ({ ...own.current, ...Object.fromEntries(Object.entries(typed.current).filter(([key, value]) => value !== loaded.current[key as keyof Draft] && (key !== "category" || typed.current.kindChosen))) });
  const fill = (next: Partial<Draft>, keep: readonly (keyof Draft)[]) => {
    own.current = Object.fromEntries(Object.entries(entered()).filter(([key]) => (keep as string[]).includes(key) || (key === "minutes" && timed.current)));
    load({ ...blank, ...next, ...own.current, source: next.source ?? (timed.current ? "timer" : undefined), estimated: next.estimated && !own.current.minutes });
  };
  const stopTimer = (timer: Timed) => {
    const from = wallClock(new Date(timer.started), timezone);
    // Already in the form that was kept, where the minutes may have been changed by hand since.
    if (timed.current && timedFrom.current === from) return;
    timed.current = true;
    timedFrom.current = from;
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
    site: i.site ?? entered().site ?? "",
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

  const keep = () => {
    if (!link && !info && JSON.stringify(typed.current) === JSON.stringify(blank)) forgetForm(account);
    else keepForm(account, { link, info, typed: typed.current, own: entered(), timedFrom: timed.current ? timedFrom.current : null, attempt: attempt.current } satisfies Kept);
  };
  // Before the first look at the page, and before the timer adds its time. A link that was just shared starts over.
  useLayoutEffect(() => {
    const left = shared ? null : formLeft<Kept>(account);
    if (!left) return;
    own.current = left.own;
    timed.current = left.timedFrom !== null;
    timedFrom.current = left.timedFrom ?? "";
    attempt.current = left.attempt;
    setLink(left.link);
    setInfo(left.info);
    load(left.typed);
  }, []);
  const granted = useRef<(wish: Wish) => void>(() => {});
  granted.current = (wish) => {
    if ("minutes" in wish) {
      own.current = { ...entered(), minutes: String(wish.minutes) };
      return load({ ...typed.current, minutes: String(wish.minutes), estimated: false });
    }
    const running = readTimer();
    // Looks at the storage as it is made anew, and hands a stopped one over.
    writeTimer(wish.timer === "stop" && running ? { stopped: wish.at, ...running } : running ?? { started: wish.at });
    setTimers((n) => n + 1);
  };
  useEffect(() => onLogWish((wish) => granted.current(wish)), []);
  const opened = useRef(false);
  useEffect(() => {
    // The first time it is still empty, and what was kept shows right after.
    if (opened.current) keep();
    opened.current = true;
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
          <Notice tone="good"><Tiny />{saved} <Link href="/today">See{"\u00a0"}today</Link></Notice>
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
              <ul className="rows scroll-list" style={{ marginTop: 14, maxHeight: 340 }}>
                {info.choices.map((c, i) => (
                  <li key={i}>
                    <button
                      type="button" className="tap-row row-button" style={{ gridTemplateColumns: "minmax(0, 1fr) auto", gap: 12, minHeight: 44, alignItems: "center" }}
                      onClick={() => (info.kind === "playlist" && c.url ? (setLink(c.url), void look(c.url)) : fill(fromInfo(info, { title: c.title, series: info.title, minutes: minutes(c.seconds), url: c.url ?? info.url }), CHOICES))}
                    >
                      <span style={{ overflowWrap: "anywhere" }}>{c.title}</span>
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
            onChange={(d) => { typed.current = d; if (opened.current) keep(); }}
            onSubmit={async (body) => {
              const text = JSON.stringify(body);
              if (attempt.current.text !== text) attempt.current = { id: newSession(), text };
              keep();
              await api("entries", { body: { ...body, form: attempt.current.id } });
              // Also when somebody went to another page meanwhile, where nothing below reaches the form.
              forgetForm(account);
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
              // The button went with the form it was in.
              requestAnimationFrame(() => { if (lost()) focusOnPage(); });
              // Drops the shared link from the address, so a reload cannot look it up again.
              if (shared) router.replace("/log");
              router.refresh();
            }}
          />
        </Card>
        <p style={{ fontSize: 14, color: C.muted }}>To log many at once, <Link href="/import">import</Link> your YouTube, Netflix, or Spotify history, or a{"\u00a0"}spreadsheet.</p>
      </div>
    </>
  );
}
