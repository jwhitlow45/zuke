"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { duration, plural } from "@/lib/format";
import { languageName } from "@/lib/languages";
import { C } from "@/lib/theme";
import type { Line, Transcript } from "@/lib/transcripts";
import { youtubeIds } from "@/lib/youtubeIds";
import { api } from "../api";
import { Back } from "../Back";
import { isSameViewing, keepPlace, placeIn, putAway } from "../places";
import { Reader } from "../Reader";
import { Card, Notice, PageTitle } from "../ui";
import { useAction } from "../useAction";

/** The part of YouTube's player API used here. */
type Player = { getCurrentTime(): number; getDuration(): number; seekTo(seconds: number, allowAhead: boolean): void; playVideo(): void; pauseVideo(): void; destroy(): void };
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

export function Watch({ videoId, title, channel, language, tracked, startAt }: { videoId: string; title: string; channel: string; language: string; tracked: boolean; startAt: number }) {
  const holder = useRef<HTMLDivElement>(null);
  const player = useRef<Player | null>(null);
  const played = useRef(0);
  const live = useRef(false);
  const [playing, setPlaying] = useState(false);
  const [seconds, setSeconds] = useState(0);
  const [position, setPosition] = useState(0);
  const [problem, setProblem] = useState<string | null>(null);
  const [untracked, setUntracked] = useState<string | null>(null);
  const [transcript, setTranscript] = useState<Transcript | null | undefined>(undefined);
  const [transcriptError, setTranscriptError] = useState<string | null>(null);

  const place = useRef({ session: "", started: 0, position: 0 });
  useEffect(() => {
    const left = placeIn(videoId);
    const again = left && isSameViewing(left);
    // randomUUID needs https, and this often runs on plain http at home.
    const session = again ? left.session : Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, "0")).join("");
    place.current = { session, started: again ? left.started : Date.now(), position: startAt || left?.position || 0 };
    played.current = again ? left.played : 0;
    setPosition(place.current.position);
  }, [videoId, startAt]);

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
          playerVars: { playsinline: 1, rel: 0, cc_load_policy: 0, origin: location.origin, start: Math.floor(place.current.position) || undefined },
          events: {
            onStateChange: (e: { data: number }) => { live.current = e.data === PLAYING; setPlaying(live.current); },
            onError: (e: { data: number }) => setProblem(e.data === 101 || e.data === 150 ? "The owner of this video does not allow it to play on other sites. Watch it on YouTube and log the link instead." : "YouTube could not play this video."),
          },
        });
      },
      (err: Error) => setProblem(err.message),
    );
    return () => { gone = true; player.current?.destroy(); player.current = null; };
  }, [videoId, startAt]);

  // Counts only while the video is really playing, and reports the running total.
  useEffect(() => {
    if (!tracked) return;
    const { session, started } = place.current;
    let last = performance.now();
    let reported = played.current;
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
      if (live.current) played.current += Math.min(3, (now - last) / 1000);
      last = now;
      setSeconds(Math.floor(played.current));
      if (played.current - reported >= REPORT_EVERY) report(false);
    }, 1000);
    const hide = () => document.visibilityState === "hidden" && report(true);
    document.addEventListener("visibilitychange", hide);
    return () => { clearInterval(tick); document.removeEventListener("visibilitychange", hide); report(true); };
  }, [videoId, language, tracked]);

  useEffect(() => {
    const keep = () => {
      const { session, started, position } = place.current;
      if (position > 0) keepPlace(videoId, { href: `/watch?v=${videoId}`, position, session, started, played: played.current });
    };
    let ticks = 0;
    const timer = setInterval(() => {
      const now = player.current?.getCurrentTime?.();
      // Zero until the video has loaded, which must not erase the place it is about to continue from.
      if (!now) return;
      // Within the last few seconds it is finished, and starts over next time.
      place.current.position = now > player.current!.getDuration() - 5 ? 0.1 : now;
      setPosition(now);
      if (live.current && ++ticks % 8 === 0) keep();
    }, 250);
    document.addEventListener("visibilitychange", keep);
    return () => { clearInterval(timer); document.removeEventListener("visibilitychange", keep); keep(); };
  }, [videoId]);

  useEffect(() => {
    setTranscript(undefined);
    setTranscriptError(null);
    api<{ transcript: Transcript | null }>(`transcript?video=${videoId}&language=${language}`).then((r) => setTranscript(r.transcript), (err: Error) => { setTranscript(null); setTranscriptError(err.message); });
  }, [videoId, language]);

  const controls = useMemo(() => ({
    seek: (to: number) => { player.current?.seekTo(to, true); player.current?.playVideo(); setPosition(to); },
    play: () => player.current?.playVideo(),
    pause: () => player.current?.pauseVideo(),
  }), []);
  const cite = useCallback((line: Line) => ({ title, url: `https://www.youtube.com/watch?v=${videoId}&t=${Math.floor(line.start)}s`, image_url: `https://i.ytimg.com/vi/${videoId}/mqdefault.jpg` }), [title, videoId]);

  return (
    <Reader
      video={<div style={{ aspectRatio: "16 / 9", borderRadius: 18, overflow: "hidden", background: "#000" }} ref={holder} />}
      about={
        <>
          {problem && <div style={{ marginBottom: 10 }}><Notice tone="error">{problem} <Link href={`/log?url=${encodeURIComponent(`https://youtu.be/${videoId}`)}`}>Log it</Link></Notice></div>}
          <div style={{ display: "flex", alignItems: "center" }}>
            <Back href="/watch" always />
            <h1 className="clamp" title={title} style={{ fontSize: 17, overflowWrap: "anywhere" }}>{title}</h1>
          </div>
          <div style={{ display: "flex", justifyContent: "space-between", gap: 12, fontSize: 14, color: C.muted }}>
            <span className="one-line">{channel}</span>
            <span role="status" style={{ flex: "none", maxWidth: "70%", ...(tracked && !untracked && seconds >= 30 ? { color: C.good, fontWeight: 600 } : null) }}>
              {!tracked ? `${languageName(language)}, not counted` : (untracked ?? (seconds >= 30 ? `${duration(seconds)} logged` : "Logs after\u00a030s"))}
            </span>
          </div>
        </>
      }
      lines={transcript === undefined ? undefined : (transcript?.lines ?? null)}
      missing={transcriptError ?? `This video has no ${languageName(language)} transcript.`}
      note={transcript?.automatic ? "Automatic" : undefined}
      language={language} position={position} playing={playing} controls={controls} cite={cite}
    />
  );
}

export function WatchHome({ recent, words }: { recent: { video: string; title: string; series: string | null }[]; words: number }) {
  const router = useRouter();
  const [link, setLink] = useState("");
  const { error, run } = useAction();
  useEffect(putAway, []);
  return (
    <>
      <PageTitle note="Videos played here log themselves. Tap a word in the transcript to look it up." aside={words > 0 && <Link href="/words" className="button small">{plural(words, "word")}</Link>}>Watch</PageTitle>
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
