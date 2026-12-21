"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { clock, duration } from "@/lib/format";
import type { LookupResult } from "@/lib/dictionary";
import { languageName } from "@/lib/languages";
import { C } from "@/lib/theme";
import type { Line, Transcript } from "@/lib/transcripts";
import { youtubeIds } from "@/lib/youtubeIds";
import { api } from "../api";
import { Card, Empty, Field, Notice, PageTitle } from "../ui";
import { useAction } from "../useAction";

/** The part of YouTube's player API used here. */
type Player = { getCurrentTime(): number; seekTo(seconds: number, allowAhead: boolean): void; playVideo(): void; pauseVideo(): void; destroy(): void };
type YouTubeApi = { Player: new (element: HTMLElement, options: object) => Player };
declare global {
  interface Window {
    YT?: YouTubeApi;
    onYouTubeIframeAPIReady?: () => void;
  }
}

let loading: Promise<YouTubeApi> | undefined;
const loadYouTube = () =>
  (loading ??= new Promise((resolve, reject) => {
    if (window.YT?.Player) return resolve(window.YT);
    window.onYouTubeIframeAPIReady = () => resolve(window.YT!);
    const script = document.createElement("script");
    script.src = "https://www.youtube.com/iframe_api";
    script.onerror = () => { loading = undefined; reject(new Error("YouTube's player could not be loaded. An ad blocker may be in the way.")); };
    document.head.append(script);
  }));

const PLAYING = 1;
const REPORT_EVERY = 15;

/** Splits a line into tappable words. Browsers know where Japanese words break well enough to tap one. */
function words(text: string, segmenter: Intl.Segmenter | null): { text: string; index: number; isWord: boolean }[] {
  if (!segmenter) return [{ text, index: 0, isWord: true }];
  return [...segmenter.segment(text)].map((s) => ({ text: s.segment, index: s.index, isWord: Boolean(s.isWordLike) && !/^[\p{Script=Latin}\p{N}]+$/u.test(s.segment) }));
}

type Picked = { line: number; index: number };

const TranscriptLine = memo(function TranscriptLine({ line, number, current, picked, segmenter, onSeek, onPick, lookup, language }: {
  line: Line; number: number; current: boolean; picked: Picked | null; segmenter: Intl.Segmenter | null; lookup: boolean; language: string;
  onSeek: (seconds: number) => void; onPick: (line: number, index: number) => void;
}) {
  const parts = useMemo(() => words(line.text, segmenter), [line.text, segmenter]);
  return (
    <li data-line={number} style={{ display: "grid", gridTemplateColumns: "auto minmax(0,1fr)", alignItems: "start", gap: 12, padding: "8px 14px 8px 10px", background: current ? C.accentWash : undefined, borderRadius: 10 }}>
      <button type="button" onClick={() => onSeek(line.start)} aria-label={`Play from ${clock(line.start)}`} style={{ border: 0, background: "none", color: C.muted, fontSize: 13, minWidth: 44, minHeight: 32, padding: 0, fontVariantNumeric: "tabular-nums" }}>
        {clock(line.start)}
      </button>
      <p lang={language} style={{ fontSize: 19, lineHeight: 1.7 }}>
        {lookup
          ? parts.map((p) =>
              p.isWord ? (
                <span key={p.index} role="button" tabIndex={0} className="word" data-active={picked?.index === p.index} onClick={() => onPick(number, p.index)} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onPick(number, p.index); } }}>
                  {p.text}
                </span>
              ) : (
                <span key={p.index}>{p.text}</span>
              ),
            )
          : line.text}
      </p>
    </li>
  );
});

const POS: Record<string, string> = { n: "noun", pn: "pronoun", "adj-i": "い adjective", "adj-na": "な adjective", "adj-no": "の adjective", adv: "adverb", prt: "particle", conj: "conjunction", int: "interjection", exp: "expression", vs: "する verb", ctr: "counter", aux: "auxiliary", "aux-v": "auxiliary verb", pref: "prefix", suf: "suffix", num: "number", vt: "transitive", vi: "intransitive", vk: "irregular verb", cop: "copula" };
const posName = (p: string) => POS[p] ?? (p.startsWith("v1") ? "ichidan verb" : p.startsWith("v5") ? "godan verb" : p.startsWith("vs-") ? "irregular verb" : null);
const NOTES: Record<string, string> = { uk: "usually written in kana", col: "colloquial", sl: "slang", arch: "archaic", hon: "honorific", hum: "humble", pol: "polite", vulg: "vulgar", derog: "derogatory", abbr: "abbreviation", fam: "familiar", fem: "feminine", male: "masculine", dated: "dated", form: "formal", obs: "obsolete", rare: "rare", "on-mim": "onomatopoeia", id: "idiom", net: "internet slang", chn: "children's language" };

function Definition({ results, ready }: { results: LookupResult[] | null; ready: boolean }) {
  if (!ready) return <Empty>The dictionary is still downloading. It takes about a minute the first time.</Empty>;
  if (!results) return <Empty>Looking it up</Empty>;
  if (results.length === 0) return <Empty>Not in the dictionary. Names often are not.</Empty>;
  return (
    <ol style={{ display: "grid", gap: 18 }}>
      {results.map((r) => (
        <li key={r.id}>
          <div style={{ display: "flex", flexWrap: "wrap", alignItems: "baseline", gap: "2px 12px" }}>
            <strong lang="ja" style={{ fontSize: 26, letterSpacing: 0 }}>{r.kanji[0] ?? r.kana[0]}</strong>
            {r.kanji.length > 0 && <span lang="ja" style={{ fontSize: 17, color: C.muted }}>{r.kana.join("、")}</span>}
            {r.common && <span style={{ fontSize: 13, color: C.good, fontWeight: 600 }}>common</span>}
          </div>
          {r.steps.length > 0 && <p style={{ fontSize: 14, color: C.muted }}><span lang="ja">{r.matched}</span>: {r.steps.join(", ")}</p>}
          <ol style={{ listStyle: "decimal", paddingLeft: 22, marginTop: 6, display: "grid", gap: 6 }}>
            {r.senses.slice(0, 6).map((s, i) => (
              <li key={i}>
                {s.glosses.join("; ")}
                <span style={{ display: "block", fontSize: 13, color: C.muted }}>{[...new Set([...s.pos.map(posName), ...s.notes.map((n) => NOTES[n] ?? (n.length > 6 ? n : null))])].filter(Boolean).join(", ")}</span>
              </li>
            ))}
          </ol>
        </li>
      ))}
    </ol>
  );
}

export function Watch({ videoId, title, channel, language, tracked }: { videoId: string; title: string; channel: string; language: string; tracked: boolean }) {
  const holder = useRef<HTMLDivElement>(null);
  const player = useRef<Player | null>(null);
  const list = useRef<HTMLUListElement>(null);
  const state = useRef(-1);
  const played = useRef(0);
  const [seconds, setSeconds] = useState(0);
  const [position, setPosition] = useState(0);
  const [problem, setProblem] = useState<string | null>(null);
  const [untracked, setUntracked] = useState<string | null>(null);
  const [transcript, setTranscript] = useState<Transcript | null | undefined>(undefined);
  const [transcriptError, setTranscriptError] = useState<string | null>(null);
  const [picked, setPicked] = useState<Picked | null>(null);
  const [definition, setDefinition] = useState<{ ready: boolean; results: LookupResult[] | null }>({ ready: true, results: null });
  const canLookUp = language === "ja";
  const segmenter = useMemo(() => (typeof Intl.Segmenter === "function" ? new Intl.Segmenter(language, { granularity: "word" }) : null), [language]);

  useEffect(() => {
    let gone = false;
    // YouTube replaces the element it is given, so React must not own that one.
    const target = document.createElement("div");
    holder.current?.replaceChildren(target);
    loadYouTube().then(
      (YT) => {
        if (gone) return;
        player.current = new YT.Player(target, {
          videoId, width: "100%", height: "100%", host: "https://www.youtube-nocookie.com",
          playerVars: { playsinline: 1, rel: 0, cc_load_policy: 0, origin: location.origin },
          events: {
            onStateChange: (e: { data: number }) => { state.current = e.data; },
            onError: (e: { data: number }) => setProblem(e.data === 101 || e.data === 150 ? "The owner of this video does not allow it to play on other sites. Watch it on YouTube and log the link instead." : "YouTube could not play this video."),
          },
        });
      },
      (err: Error) => setProblem(err.message),
    );
    return () => { gone = true; player.current?.destroy(); player.current = null; };
  }, [videoId]);

  // Counts only while the video is really playing, and reports the running total.
  useEffect(() => {
    if (!tracked) return;
    // randomUUID needs https, and this often runs on plain http at home.
    const session = Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, "0")).join("");
    const started = Date.now();
    let last = performance.now();
    let reported = 0;
    played.current = 0;
    const report = (leaving: boolean) => {
      if (played.current - reported < 1) return;
      reported = played.current;
      const body = { video: videoId, session, started, seconds: played.current, language };
      if (leaving) navigator.sendBeacon("/api/watch", new Blob([JSON.stringify(body)], { type: "application/json" }));
      else api<{ tracked: boolean; reason?: string }>("watch", { body }).then((r) => setUntracked(r.tracked ? null : (r.reason ?? null)), () => { reported = 0; });
    };
    const tick = setInterval(() => {
      const now = performance.now();
      // Capped, so a laptop waking from sleep does not count the night.
      if (state.current === PLAYING) played.current += Math.min(3, (now - last) / 1000);
      last = now;
      setSeconds(Math.floor(played.current));
      if (played.current - reported >= REPORT_EVERY) report(false);
    }, 1000);
    const hide = () => document.visibilityState === "hidden" && report(true);
    document.addEventListener("visibilitychange", hide);
    return () => { clearInterval(tick); document.removeEventListener("visibilitychange", hide); report(true); };
  }, [videoId, language, tracked]);

  useEffect(() => {
    const timer = setInterval(() => player.current?.getCurrentTime && setPosition(player.current.getCurrentTime()), 250);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    setTranscript(undefined);
    setTranscriptError(null);
    api<{ transcript: Transcript | null }>(`transcript?video=${videoId}&language=${language}`).then((r) => setTranscript(r.transcript), (err: Error) => { setTranscript(null); setTranscriptError(err.message); });
  }, [videoId, language]);

  const lines = transcript?.lines ?? [];
  const current = lines.findLastIndex((l) => l.start <= position + 0.15);

  // Follows along, but holds still while a word is open.
  useEffect(() => {
    if (picked || current < 0) return;
    const box = list.current;
    const row = box?.querySelector<HTMLElement>(`[data-line="${current}"]`);
    // Moves only this box. scrollIntoView would also drag the page on a phone.
    if (box && row) box.scrollTo({ top: row.offsetTop - box.clientHeight / 3, behavior: "smooth" });
  }, [current, picked]);

  const seek = useCallback((to: number) => { player.current?.seekTo(to, true); player.current?.playVideo(); setPosition(to); }, []);
  const latest = useRef(0);
  const pick = useCallback((line: number, index: number) => {
    player.current?.pauseVideo();
    setPicked({ line, index });
    setDefinition({ ready: true, results: null });
    const request = ++latest.current;
    const text = transcript!.lines[line]!.text.slice(index, index + 20);
    // A slow answer for an earlier word must not replace the one just tapped.
    api<{ ready: boolean; results: LookupResult[] }>(`lookup?text=${encodeURIComponent(text)}`).then((r) => { if (request === latest.current) setDefinition(r); }, () => { if (request === latest.current) setDefinition({ ready: true, results: [] }); });
  }, [transcript]);
  const close = useCallback((resume: boolean) => { setPicked(null); if (resume) player.current?.playVideo(); }, []);

  useEffect(() => {
    const key = (e: KeyboardEvent) => e.key === "Escape" && close(false);
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [close]);

  return (
    <>
      <div className="watch">
        <div>
          <div style={{ aspectRatio: "16 / 9", borderRadius: 18, overflow: "hidden", background: "#000" }} ref={holder} />
          {problem && <div style={{ marginTop: 12 }}><Notice tone="error">{problem} <Link href={`/log?url=${encodeURIComponent(`https://youtu.be/${videoId}`)}`}>Log it</Link></Notice></div>}
          <h1 className="clamp" title={title} style={{ fontSize: 17, marginTop: 10, overflowWrap: "anywhere" }}>{title}</h1>
          <div style={{ display: "flex", justifyContent: "space-between", gap: 12, fontSize: 14, color: C.muted }}>
            <span className="one-line">{channel}</span>
            <span role="status" style={{ flex: "none", maxWidth: "70%", ...(tracked && !untracked && seconds >= 30 ? { color: C.good, fontWeight: 600 } : null) }}>
              {!tracked ? `${languageName(language)}, not counted` : (untracked ?? (seconds >= 30 ? `${duration(seconds)} logged` : "Logs after 30s"))}
            </span>
          </div>
          {picked && (
            <aside className="sheet" aria-label="Dictionary" style={{ background: C.surface, border: `1px solid ${C.lineStrong}`, padding: "14px 18px 20px", boxShadow: "0 -8px 40px rgb(0 0 0 / .22)" }}>
              <div style={{ position: "sticky", top: -14, margin: "0 -18px 12px", padding: "10px 18px", background: C.surface, display: "flex", gap: 8 }}>
                <button type="button" className="button small" style={{ flex: 1 }} onClick={() => close(true)}>Keep watching</button>
                <button type="button" className="button small" onClick={() => close(false)}>Close</button>
              </div>
              <Definition {...definition} />
            </aside>
          )}
        </div>
        <Card title="Transcript" aside={transcript ? <span style={{ fontSize: 13, color: C.muted }}>{transcript.automatic ? "Automatic, may have mistakes" : "Written by the uploader"}</span> : undefined} style={{ padding: "12px 6px 6px 12px" }}>
          {transcript === undefined ? <Empty>Loading the transcript</Empty> : transcript === null ? (
            <Empty>{transcriptError ?? `This video has no ${languageName(language)} transcript.`}</Empty>
          ) : (
            <ul ref={list} className="transcript" style={{ position: "relative" }}>
              {lines.map((l, i) => <TranscriptLine key={i} line={l} number={i} current={i === current} picked={picked?.line === i ? picked : null} segmenter={segmenter} lookup={canLookUp} language={language} onSeek={seek} onPick={pick} />)}
            </ul>
          )}
        </Card>
      </div>
    </>
  );
}

export function WatchHome({ recent }: { recent: { video: string; title: string; series: string | null }[] }) {
  const router = useRouter();
  const [link, setLink] = useState("");
  const { error, run } = useAction();
  return (
    <>
      <PageTitle note="Videos played here log themselves. Tap a Japanese word in the transcript to look it up.">Watch</PageTitle>
      <div className="columns">
        <Card>
          <form style={{ display: "grid", gap: 10 }} onSubmit={(e) => { e.preventDefault(); void run(async () => {
            const id = youtubeIds(/https?:\/\/\S+/.exec(link)?.[0] ?? "")?.video;
            if (!id) throw new Error("Paste a link to a YouTube video.");
            router.push(`/watch?v=${id}`);
          }); }}>
            <div style={{ display: "flex", gap: 8 }}>
              <input className="field" inputMode="url" aria-label="YouTube link" placeholder="Paste a YouTube link" value={link} onChange={(e) => setLink(e.target.value)} required />
              <button className="button primary">Watch</button>
            </div>
            {error && <Notice tone="error">{error}</Notice>}
          </form>
        </Card>
        {recent.length > 0 && (
          <Card title="Watched recently">
            <ul style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(150px, 1fr))", gap: 16 }}>
              {recent.map((r) => (
                <li key={r.video}>
                  <Link href={`/watch?v=${r.video}`} className="row-link">
                    <img src={`https://i.ytimg.com/vi/${r.video}/mqdefault.jpg`} alt="" loading="lazy" width={320} height={180} style={{ width: "100%", height: "auto", borderRadius: 10, display: "block", background: C.sunken }} />
                    <span className="clamp" style={{ fontSize: 14, fontWeight: 600, lineHeight: 1.35, marginTop: 6 }}>{r.title}</span>
                    <span style={{ fontSize: 13, color: C.muted }}>{r.series}</span>
                  </Link>
                </li>
              ))}
            </ul>
          </Card>
        )}
      </div>
    </>
  );
}
