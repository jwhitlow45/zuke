"use client";

import type Hls from "hls.js";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { clock, duration } from "@/lib/format";
import { languageName } from "@/lib/languages";
import type { Shelf, Viewing } from "@/lib/media";
import type { LibraryItem } from "@/lib/sources/types";
import { C } from "@/lib/theme";
import type { Line, Transcript } from "@/lib/transcripts";
import { api } from "../api";
import { Back } from "../Back";
import { Filling, Quiet, Soon } from "../Lively";
import { Reader } from "../Reader";
import { SubtitleOptions } from "../SubtitleOptions";
import { Card, Notice } from "../ui";
import { newSession, useViewing } from "../useViewing";

/** Videos from Plex, Jellyfin, and Emby: finding one, and playing it. */

const link = (connection: string, item: LibraryItem) => `/watch?c=${connection}&${item.kind === "show" ? "show" : "id"}=${item.id}`;

function Picture({ connection, item }: { connection: string; item: LibraryItem }) {
  const share = item.seconds && !item.watched ? Math.min(1, item.position / item.seconds) : 0;
  return (
    <span className="picture">
      {/* Decoration beside a title, so a missing one leaves a plain box and no broken image. */}
      <img src={`/api/media/${connection}/image/${item.kind}/${item.id}`} alt="" loading="lazy" width={320} height={180} onError={(e) => { e.currentTarget.style.visibility = "hidden"; }} />
      {share > 0 && <span className="picture-place" style={{ width: `${Math.max(4, share * 100)}%` }} />}
    </span>
  );
}

function Tile({ connection, item }: { connection: string; item: LibraryItem }) {
  return (
    <Link href={link(connection, item)} className="row-link">
      <Picture connection={connection} item={item} />
      <span className="clamp" style={{ fontSize: 14, fontWeight: 600, lineHeight: 1.35, marginTop: 6 }}>{item.series ?? item.title}</span>
      <span className="one-line" style={{ display: "block", fontSize: 13, color: C.muted }}>{item.series ? item.title : item.kind === "show" ? "Series" : item.seconds ? duration(item.seconds) : ""}</span>
    </Link>
  );
}

/** What is on the person's servers: what they are in the middle of, or what matches a search. */
export function Shelves({ search, several }: { search: string; several: boolean }) {
  const [shelves, setShelves] = useState<Shelf[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let gone = false;
    setShelves(null);
    setError(null);
    api<{ shelves: Shelf[] }>(`library?q=${encodeURIComponent(search)}`).then((r) => { if (!gone) setShelves(r.shelves); }, (err: Error) => { if (!gone) setError(err.message); });
    return () => { gone = true; };
  }, [search]);
  if (error) return <Notice tone="error">{error}</Notice>;
  if (!shelves) return <Soon><Filling label={search ? "Searching" : undefined} size={56} /></Soon>;
  const working = shelves.filter((s) => !s.error);
  const found = working.filter((s) => s.items.length > 0);
  // Servers on one machine tend to be down together, for one reason.
  const down = Map.groupBy(shelves.filter((s) => s.error), (s) => s.error!);
  return (
    <>
      {found.map((s) => (
        <Card key={s.id} title={search ? (several ? s.name : undefined) : "Continue watching"} aside={!search && several && <span style={{ fontSize: 13, color: C.muted }}>{s.name}</span>}>
          <ul className={search ? "tiles" : "tiles scroll-x row"}>
            {s.items.map((i) => <li key={i.id}><Tile connection={s.id} item={i} /></li>)}
          </ul>
        </Card>
      ))}
      {search && working.length > 0 && found.length === 0 && <Card><Quiet>Nothing in your library matches {`"${search}"`}.</Quiet></Card>}
      {down.size > 0 && <Notice tone="error">{[...down].map(([why, servers]) => <span key={why} style={{ display: "block" }}>{servers.map((s) => s.name).join(" and ")}: {why}</span>)}</Notice>}
    </>
  );
}

function Row({ connection, item }: { connection: string; item: LibraryItem }) {
  return (
    <Link href={link(connection, item)} className="row-link tap-row episode">
      <Picture connection={connection} item={item} />
      {/* The season is named above the list already. */}
      <span className="clamp" style={{ fontWeight: 600, lineHeight: 1.35 }}>{item.title.replace(/^S\d+E0*(\d+) /, "$1. ")}</span>
      <span style={{ fontSize: 13, color: item.watched ? C.good : C.muted, whiteSpace: "nowrap" }}>{item.watched ? "Watched" : item.position > 0 && item.seconds ? `${duration(item.seconds - item.position)}\u00a0left` : item.seconds ? duration(item.seconds) : null}</span>
    </Link>
  );
}

export function Episodes({ connection, items }: { connection: string; items: LibraryItem[] }) {
  const seasons = [...new Set(items.map((i) => i.season))];
  const next = items.find((i) => i.position > 0 && !i.watched) ?? items[items.findLastIndex((i) => i.watched) + 1] ?? items[0];
  const [season, setSeason] = useState(next?.season ?? seasons[0]);
  if (items.length === 0) return <Card><Quiet>There are no episodes here.</Quiet></Card>;
  return (
    <>
      <div style={{ display: "flex", alignItems: "center", marginBottom: 10 }}>
        <Back href="/watch" />
        <h1 className="clamp" style={{ fontSize: 22, overflowWrap: "anywhere" }}>{items[0]!.series}</h1>
      </div>
      <div className="columns">
        {next && next !== items[0] && <Card title="Up next"><ul className="episodes"><li><Row connection={connection} item={next} /></li></ul></Card>}
        <Card>
          {seasons.length > 1 && (
            <div className="scroll-x chips" style={{ marginBottom: 14 }} role="group" aria-label="Season">
              {seasons.map((s) => <button type="button" key={s} className="chip" aria-pressed={s === season} onClick={() => setSeason(s)}>{s ?? "Other"}</button>)}
            </div>
          )}
          <ul className="episodes">{items.filter((i) => i.season === season).map((i) => <li key={i.id}><Row connection={connection} item={i} /></li>)}</ul>
        </Card>
      </div>
    </>
  );
}

const HEVC = 'video/mp4; codecs="hvc1.1.6.L120.90"';
const NATIVE = "application/vnd.apple.mpegurl";
/** Safari plays these streams better by itself: only then do its full screen, picture in picture, and lock screen buttons work. */
const isApple = () => /apple/i.test(navigator.vendor);

export function LibraryWatch({ connection, viewing, startAt }: { connection: string; viewing: Viewing; startAt: number }) {
  const { item, audio, next } = viewing;
  const [chosen, setChosen] = useState(viewing.chosen);
  const track = audio[chosen]!;
  const video = useRef<HTMLVideoElement>(null);
  const stream = useRef("");
  const loaded = useRef(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [transcript, setTranscript] = useState<Transcript | null | undefined>(undefined);
  const [transcriptError, setTranscriptError] = useState<string | null>(null);
  const [restarts, setRestarts] = useState(0);

  const [shift, setShift] = useState(0);
  const [options, setOptions] = useState(false);
  const [matching, setMatching] = useState(false);

  const jump = useRef<(to: number) => void>(() => {});
  const match = useRef<((line: number) => void) | null>(null);
  const controls = useMemo(() => ({
    seek: (to: number) => { if (match.current) return match.current(to); if (video.current) { video.current.currentTime = to; void video.current.play().catch(() => {}); } jump.current(to); },
    play: () => void video.current?.play().catch(() => {}),
    pause: () => video.current?.pause(),
  }), []);
  const { playing, setPlaying, seconds, position, move, untracked, place, restart } = useViewing({
    id: `${connection}:${item.id}`, href: `/watch?c=${connection}&id=${item.id}`, startAt, elsewhere: { position: item.position, at: viewing.playedAt ?? 0 }, tracked: track.counted, controls, keepsPlace: true,
    clock: () => (loaded.current && video.current ? { position: video.current.currentTime, length: Number.isFinite(video.current.duration) ? video.current.duration : (item.seconds ?? 0) } : null),
    describe: () => ({ connection, item: item.id, audio: track.id, stream: stream.current, subtitles: transcript ? transcript.language : "none" }),
  });
  jump.current = move;
  // Tapping a line while matching says "this is being spoken now", and moves every line by the difference.
  match.current = matching ? (line) => { const now = video.current?.currentTime; if (now !== undefined) changeShift(shift + now - line); setMatching(false); } : null;

  // Whether to carry on playing once a new stream is ready, after changing the audio or losing the old one.
  const carryOn = useRef(false);
  const failures = useRef<number[]>([]);
  useEffect(() => {
    const el = video.current!;
    const session = newSession();
    stream.current = session;
    loaded.current = false;
    let gone = false;
    let hls: Hls | null = null;
    // A video this browser said it could play and then could not is converted instead.
    const hevc = failures.current.length === 0 && (el.canPlayType(HEVC) !== "" || (window.MediaSource?.isTypeSupported(HEVC) ?? false));
    const path = `media/${connection}/play/${item.id}?${new URLSearchParams({ stream: session, audio: track.id, hevc: hevc ? "1" : "0" })}`;
    const from = place();

    const fail = () => {
      if (gone) return;
      gone = true;
      const now = Date.now();
      failures.current = [...failures.current.filter((t) => now - t < 60_000), now];
      // Servers drop a stream that was paused for long, so a fresh one is the usual cure.
      if (failures.current.length <= 2) { carryOn.current ||= !el.paused; setRestarts((n) => n + 1); return; }
      // Asked once more, only to hear the reason, which a video element does not give.
      api(path).then(() => {}, (err: Error) => setProblem(err.message.startsWith("The server answered with status 200") ? "This browser could not play the video." : err.message));
    };
    const ready = () => {
      if (gone || loaded.current) return;
      if (from > 1 && Math.abs(el.currentTime - from) > 1) el.currentTime = from;
      loaded.current = true;
      if (carryOn.current) { carryOn.current = false; void el.play().catch(() => {}); }
    };
    el.addEventListener("loadedmetadata", ready);
    el.addEventListener("error", fail);
    if (isApple() || !window.MediaSource) {
      if (el.canPlayType(NATIVE)) el.src = `/api/${path}`;
      else setProblem("This browser cannot play streams.");
    } else {
      import("hls.js/light").then(({ default: Light }) => {
        if (gone) return;
        hls = new Light({ startPosition: from > 1 ? from : -1, maxBufferLength: 40, fragLoadPolicy: { default: { maxTimeToFirstByteMs: 30_000, maxLoadTimeMs: 120_000, timeoutRetry: null, errorRetry: { maxNumRetry: 2, retryDelayMs: 1000, maxRetryDelayMs: 4000 } } } });
        hls.on(Light.Events.ERROR, (_, data) => { if (data.fatal) fail(); });
        hls.loadSource(`/api/${path}`);
        hls.attachMedia(el);
      }, () => setProblem("The player could not be loaded. Reload the page."));
    }
    return () => {
      gone = true;
      el.removeEventListener("loadedmetadata", ready);
      el.removeEventListener("error", fail);
      hls?.destroy();
      el.removeAttribute("src");
      el.load();
      // Tells the server to stop converting, which it would otherwise keep doing for minutes.
      navigator.sendBeacon("/api/watch", new Blob([JSON.stringify({ connection, item: item.id, stream: session, session, started: Date.now(), seconds: 0, state: "stopped" })], { type: "application/json" }));
    };
  }, [connection, item.id, track.id, restarts, place]);

  const language = track.language;
  const show = (t: Transcript | null) => { setTranscript(t); setShift(t?.shift ?? 0); };
  const saving = useRef<ReturnType<typeof setTimeout>>(undefined);
  const changeShift = (to: number) => {
    const next = Math.round(to * 10) / 10;
    setShift(next);
    clearTimeout(saving.current);
    saving.current = setTimeout(() => void api("transcript/shift", { body: { c: connection, id: item.id, language, shift: next } }).catch(() => {}), 600);
  };
  const lines = useMemo(() => (shift ? transcript?.lines.map((l) => ({ ...l, start: Math.max(0, l.start + shift), end: Math.max(0, l.end + shift) })) : transcript?.lines) ?? null, [transcript, shift]);
  useEffect(() => {
    setTranscript(undefined);
    setTranscriptError(null);
    let gone = false;
    api<{ transcript: Transcript | null }>(`transcript?c=${connection}&id=${item.id}&language=${language}`).then((r) => { if (!gone) show(r.transcript); }, (err: Error) => { if (!gone) { setTranscript(null); setTranscriptError(err.message); } });
    return () => { gone = true; };
  }, [connection, item.id, language]);

  const name = item.series ? `${item.series} ${item.title}` : item.title;
  const cite = useCallback((line: Line) => ({ title: name, url: `${location.origin}/watch?c=${connection}&id=${item.id}&t=${Math.floor(line.start)}`, image_url: null }), [connection, item.id, name]);
  const resumes = !playing && seconds === 0 && position > 5;

  return (
    <Reader
      video={
        <video
          ref={video} playsInline controls preload="metadata" poster={`/api/media/${connection}/image/video/${item.id}`} style={{ width: "100%", aspectRatio: "16 / 9", borderRadius: 18, background: "#000", display: "block" }}
          onPlaying={() => setPlaying(true)} onPause={() => setPlaying(false)} onWaiting={() => setPlaying(false)} onEnded={() => setPlaying(false)}
        />
      }
      about={
        <>
          {problem && <div style={{ marginBottom: 10 }}><Notice tone="error">{problem}</Notice></div>}
          <div style={{ display: "flex", alignItems: "center" }}>
            <Back href={item.show ? `/watch?c=${connection}&show=${item.show}` : "/watch"} always />
            <h1 className="clamp" title={name} style={{ fontSize: 17, overflowWrap: "anywhere", flex: 1 }}>{item.title}</h1>
            {next && <Link href={link(connection, next)} className="button small" title={next.title} style={{ flex: "none", marginLeft: 8 }}>Next</Link>}
          </div>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, fontSize: 14, color: C.muted }}>
            {audio.length > 1 ? (
              <span className="plain-select"><select aria-label="Audio" value={chosen} onChange={(e) => { carryOn.current = playing; restart(); setChosen(Number(e.target.value)); }}>
                {audio.map((a, i) => <option key={a.id} value={i}>{a.label}</option>)}
              </select></span>
            ) : <span className="one-line">{item.series ?? (item.seconds ? duration(item.seconds) : "")}</span>}
            <span role="status" title={track.reason} style={{ flex: "none", maxWidth: "70%", ...(track.counted && !untracked && seconds >= 30 ? { color: C.good, fontWeight: 600 } : null) }}>
              {!track.counted ? "Not counted" : (untracked ?? (seconds >= 30 ? `${duration(seconds)} logged` : resumes ? `Continues at\u00a0${clock(position)}` : "Logs after\u00a030s"))}
            </span>
          </div>
        </>
      }
      lines={transcript === undefined ? undefined : lines}
      missing={<>{transcriptError ?? `This has no ${languageName(language)} subtitles.`} <button type="button" className="link" onClick={() => setOptions(true)}>Add{"\u00a0"}some</button></>}
      tools={
        <button type="button" className="round" aria-label="Subtitle options" aria-expanded={options} onClick={() => setOptions(!options)}>
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M12 7v5l3 2M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18" /></svg>
        </button>
      }
      panel={options ? {
        label: "Subtitle options", onClose: () => { setOptions(false); setMatching(false); },
        content: <SubtitleOptions connection={connection} item={item.id} language={language} transcript={transcript ?? null} shift={shift} matching={matching} onShift={changeShift} onMatch={setMatching} onChange={(t) => { show(t); setTranscriptError(null); }} />,
      } : null}
      language={language} position={position} playing={playing} controls={controls} cite={cite}
    />
  );
}
