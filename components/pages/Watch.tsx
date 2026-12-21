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
import { putAway } from "../places";
import { Reader } from "../Reader";
import { clearStage } from "../Stage";
import { Card, Notice, PageTitle } from "../ui";
import { useAction } from "../useAction";
import { useViewing } from "../useViewing";
import { Shelves } from "./Library";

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

export function Watch({ videoId, title, channel, language, tracked, startAt }: { videoId: string; title: string; channel: string; language: string; tracked: boolean; startAt: number }) {
  const holder = useRef<HTMLDivElement>(null);
  const player = useRef<Player | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [transcript, setTranscript] = useState<Transcript | null | undefined>(undefined);
  const [transcriptError, setTranscriptError] = useState<string | null>(null);

  const jump = useRef<(to: number) => void>(() => {});
  const controls = useMemo(() => ({
    seek: (to: number) => { player.current?.seekTo(to, true); player.current?.playVideo(); jump.current(to); },
    play: () => player.current?.playVideo(),
    pause: () => player.current?.pauseVideo(),
  }), []);
  const { playing, setPlaying, seconds, position, move, untracked, place } = useViewing({
    id: videoId, href: `/watch?v=${videoId}`, startAt, tracked, controls,
    // The player exists before its methods do.
    clock: () => (player.current?.getCurrentTime ? { position: player.current.getCurrentTime() ?? 0, length: player.current.getDuration() ?? 0 } : null),
    describe: () => ({ video: videoId, language }),
  });
  jump.current = move;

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
          playerVars: { playsinline: 1, rel: 0, cc_load_policy: 0, origin: location.origin, start: Math.floor(place()) || undefined },
          events: {
            onStateChange: (e: { data: number }) => setPlaying(e.data === PLAYING),
            onError: (e: { data: number }) => setProblem(e.data === 101 || e.data === 150 ? "The owner of this video does not allow it to play on other sites. Watch it on YouTube and log the link instead." : "YouTube could not play this video."),
          },
        });
      },
      (err: Error) => setProblem(err.message),
    );
    return () => { gone = true; player.current?.destroy(); player.current = null; };
  }, [videoId, place, setPlaying]);

  useEffect(() => {
    setTranscript(undefined);
    setTranscriptError(null);
    api<{ transcript: Transcript | null }>(`transcript?video=${videoId}&language=${language}`).then((r) => setTranscript(r.transcript), (err: Error) => { setTranscript(null); setTranscriptError(err.message); });
  }, [videoId, language]);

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

export function WatchHome({ recent, words, libraries, search }: { recent: { video: string; title: string; series: string | null }[]; words: number; libraries: number; search: string }) {
  const router = useRouter();
  const [text, setText] = useState(search);
  useEffect(() => setText(search), [search]);
  const { error, run } = useAction();
  useEffect(() => { clearStage(); putAway(); }, []);
  return (
    <>
      <PageTitle note={search ? undefined : "Videos played here log themselves. Tap a word in the transcript to look it up."} back={search ? "/watch" : undefined} aside={words > 0 && <Link href="/words" className="button small">{plural(words, "word")}</Link>}>Watch</PageTitle>
      <div className="columns">
        <Card>
          <form style={{ display: "grid", gap: 10 }} onSubmit={(e) => { e.preventDefault(); void run(async () => {
            const link = /https?:\/\/\S+/.exec(text)?.[0];
            const id = youtubeIds(link ?? "")?.video;
            if (!id && (link || !libraries)) throw new Error("Paste a link to a YouTube video.");
            router.push(id ? `/watch?v=${id}` : `/watch?q=${encodeURIComponent(text.trim())}`);
          }); }}>
            <div style={{ display: "flex", gap: 8 }}>
              <input className="field" type={libraries ? "search" : "url"} aria-label={libraries ? "Title or YouTube link" : "YouTube link"} placeholder={libraries ? "A title, or a YouTube link" : "Paste a YouTube link"} value={text} onChange={(e) => setText(e.target.value)} required />
              <button className="button primary">{libraries ? "Find" : "Watch"}</button>
            </div>
            {error && <Notice tone="error">{error}</Notice>}
          </form>
        </Card>
        {libraries > 0 && <Shelves search={search} several={libraries > 1} />}
        {!search && recent.length > 0 && (
          <Card title={libraries ? "From YouTube" : "Watched recently"}>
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
