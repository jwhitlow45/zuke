"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { plural } from "@/lib/format";
import { languageName } from "@/lib/languages";
import { C } from "@/lib/theme";
import type { Line, Transcript } from "@/lib/transcripts";
import { findLink, pageForLink, youtubeIds } from "@/lib/youtubeIds";
import { api } from "../api";
import { Back } from "../Back";
import { putAway } from "../places";
import { Reader } from "../Reader";
import { FullScreenButton } from "../Screen";
import { clearStage, inCorner, useInCorner } from "../Stage";
import { ICON } from "../Icon";
import { Action } from "../Tools";
import { Card, Notice, PageTitle } from "../ui";
import { useAction } from "../useAction";
import { useViewing } from "../useViewing";
import { ViewingStatus } from "../ViewingStatus";
import { Shelves } from "./Library";

/** The part of YouTube's player API used here. The player exists before the rest of its methods do. */
type Player = { destroy(): void } & Partial<{ getCurrentTime(): number; getDuration(): number; getPlayerState(): number; seekTo(seconds: number, allowAhead: boolean): void; playVideo(): void; pauseVideo(): void }>;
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

const UNSTARTED = -1, ENDED = 0, PLAYING = 1, PAUSED = 2, BUFFERING = 3, CUED = 5;

export function Watch({ videoId, title, channel, language, tracked, startAt }: { videoId: string; title: string; channel: string; language: string; tracked: boolean; startAt: number }) {
  const holder = useRef<HTMLDivElement>(null);
  const player = useRef<Player | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [transcript, setTranscript] = useState<Transcript | null | undefined>(undefined);
  const [transcriptError, setTranscriptError] = useState<string | null>(null);

  const jump = useRef<(to: number) => void>(() => {});
  /** Asked to play, and not heard back yet. The player may not even have loaded. */
  const starting = useRef(false);
  const state = () => player.current?.getPlayerState?.() ?? UNSTARTED;
  const controls = useMemo(() => {
    const play = () => { starting.current = true; player.current?.playVideo?.(); };
    return {
      seek: (to: number) => { player.current?.seekTo?.(to, true); jump.current(to); play(); },
      play,
      pause: () => { starting.current = false; player.current?.pauseVideo?.(); },
      wanted: () => starting.current || state() === PLAYING || state() === BUFFERING,
      time: () => {
        const now = player.current?.getPlayerState?.();
        return now === undefined || now === UNSTARTED || now === CUED ? null : (player.current?.getCurrentTime?.() ?? null);
      },
    };
  }, []);
  const viewing = useViewing({
    id: videoId, href: `/watch?v=${videoId}`, startAt, tracked, controls,
    // Until it has played, the player says zero wherever it is about to start.
    clock: () => (state() === UNSTARTED || state() === CUED ? null : { position: player.current?.getCurrentTime?.() ?? 0, length: player.current?.getDuration?.() ?? 0 }),
    describe: () => ({ video: videoId, language, subtitles: transcript === null ? "none" : undefined }),
  });
  const { playing, setPlaying, position, move, place } = viewing;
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
          playerVars: { playsinline: 1, rel: 0, cc_load_policy: 0, fs: 0, origin: location.origin, start: Math.floor(place()) || undefined },
          events: {
            // A line tapped while the player was loading.
            onReady: () => { if (starting.current) controls.seek(place()); },
            onStateChange: (e: { data: number }) => {
              if ([ENDED, PLAYING, PAUSED].includes(e.data)) starting.current = false;
              setPlaying(e.data === PLAYING);
            },
            onError: (e: { data: number }) => setProblem(e.data === 101 || e.data === 150 ? "The owner of this video does not allow it to play on other sites. Watch it on YouTube and log the link instead." : "YouTube could not play this video."),
          },
        });
      },
      (err: Error) => setProblem(err.message),
    );
    return () => { gone = true; player.current?.destroy(); player.current = null; };
  }, [videoId, place, setPlaying, controls]);

  useEffect(() => {
    setTranscript(undefined);
    setTranscriptError(null);
    api<{ transcript: Transcript | null }>(`transcript?video=${videoId}&language=${language}`).then((r) => setTranscript(r.transcript), (err: Error) => { setTranscript(null); setTranscriptError(err.message); });
  }, [videoId, language]);

  const cite = useCallback((line: Line) => ({ title, url: `https://www.youtube.com/watch?v=${videoId}&t=${Math.floor(line.start)}s`, image_url: `https://i.ytimg.com/vi/${videoId}/mqdefault.jpg` }), [title, videoId]);

  const heard = useMemo(() => ({ youtube: videoId }), [videoId]);

  return (
    <Reader
      video={<div className="screen-video" ref={holder} />}
      drawOver={false}
      about={
        <>
          {problem && <div style={{ marginBottom: 10 }}><Notice tone="error">{problem} <Link href={`/log?url=${encodeURIComponent(`https://youtu.be/${videoId}`)}`}>Log it</Link></Notice></div>}
          <div style={{ display: "flex", alignItems: "center" }}>
            <Back href="/watch" always />
            <h1 className="clamp" title={title} style={{ fontSize: 17, overflowWrap: "anywhere", flex: 1 }}>{title}</h1>
            <FullScreenButton />
          </div>
          <div style={{ display: "flex", justifyContent: "space-between", gap: 12, fontSize: 14, color: C.muted }}>
            <span className="one-line">{channel}</span>
            <ViewingStatus viewing={viewing} uncounted={tracked ? null : `${languageName(language)}, not\u00a0counted`} waiting={"Logs after\u00a030s"} />
          </div>
        </>
      }
      lines={transcript === undefined ? undefined : (transcript?.lines ?? null)}
      missing={transcriptError ?? `This video has no ${languageName(language)} transcript.`}
      note={transcript?.automatic ? "Automatic" : undefined} automatic={transcript?.automatic}
      language={language} position={position} playing={playing} controls={controls} cite={cite} heard={heard} corner={{ title, href: `/watch?v=${videoId}` }}
    />
  );
}

type Listed = { recent: { video: string; title: string; series: string | null }[]; words: number; libraries: number; search: string };

/** The Watch page itself. Being here puts an open video away, unless it went on in the corner. */
export function WatchHome(listed: Listed) {
  const cornered = useInCorner();
  // Asked again rather than taken from the last drawing, which was before the video left its own page.
  useEffect(() => { if (!inCorner()) { clearStage(); putAway(); } }, [cornered]);
  return <WatchList {...listed} />;
}

/** What is on the Watch page, which also shows from under a video as it is pulled down. */
export function WatchList({ recent, words, libraries, search }: Listed) {
  const router = useRouter();
  const [text, setText] = useState(search);
  useEffect(() => setText(search), [search]);
  const { error, run } = useAction();
  return (
    <>
      <PageTitle note={search ? undefined : "Videos played here log themselves. Tap a word in the transcript to look it up."} back={search ? "/watch" : undefined} aside={words > 0 && <Action icon={ICON.words} href="/words">{plural(words, "word")}</Action>}>Watch</PageTitle>
      <div className="columns">
        <Card>
          <form style={{ display: "grid", gap: 10 }} onSubmit={(e) => { e.preventDefault(); void run(async () => {
            const link = findLink(text);
            const video = link && youtubeIds(link)?.video;
            if (!video && (link || !libraries)) throw new Error("Paste a link to a YouTube video.");
            router.push(video ? pageForLink(link) : `/watch?q=${encodeURIComponent(text.trim())}`);
          }); }}>
            <div style={{ display: "flex", gap: 8 }}>
              <input className="field" type={libraries ? "search" : "text"} inputMode={libraries ? undefined : "url"} autoCapitalize={libraries ? undefined : "none"} aria-label={libraries ? "Title or YouTube link" : "YouTube link"} placeholder={libraries ? "A title, or a YouTube link" : "Paste a YouTube link"} value={text} onChange={(e) => setText(e.target.value)} required />
              <button className="button primary">{libraries ? "Find" : "Watch"}</button>
            </div>
            {error && <Notice tone="error">{error}</Notice>}
          </form>
        </Card>
        {libraries > 0 && <Shelves search={search} several={libraries > 1} />}
        {!search && recent.length > 0 && (
          <Card title={libraries ? "From YouTube" : "Watched recently"}>
            <ul className="tiles">
              {recent.map((r) => (
                <li key={r.video}>
                  <Link href={`/watch?v=${r.video}`} className="row-link">
                    <span className="picture"><img src={`https://i.ytimg.com/vi/${r.video}/mqdefault.jpg`} alt="" loading="lazy" width={320} height={180} /></span>
                    <span className="clamp" style={{ fontSize: 14, fontWeight: 600, lineHeight: 1.35, marginTop: 6 }}>{r.title}</span>
                    <span className="one-line" style={{ display: "block", fontSize: 13, color: C.muted }}>{r.series}</span>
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
