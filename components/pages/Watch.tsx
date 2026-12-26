"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { BookTile } from "@/lib/books";
import type { Song } from "@/lib/songs";
import { plural } from "@/lib/format";
import { languageName } from "@/lib/languages";
import { isTimed } from "@/lib/subtitles";
import { C } from "@/lib/theme";
import type { Line, Transcript } from "@/lib/transcripts";
import { findLink, pageForLink, youtubeIds } from "@/lib/youtubeIds";
import { api } from "../api";
import { Back } from "../Back";
import { LyricsOptions } from "../LyricsOptions";
import { MissingLyrics, type Changed } from "../PasteLyrics";
import { putAway } from "../places";
import { Reader } from "../Reader";
import { Share, useShares } from "../shares";
import { FullScreenButton } from "../Screen";
import { clearStage, inCorner, useInCorner, useWhere } from "../Stage";
import { useShift } from "../Timing";
import { ICON } from "../Icon";
import { Action } from "../Tools";
import { Card, Notice, PageTitle } from "../ui";
import { useAction } from "../useAction";
import { isPhone, useLockedSound, useNowPlaying, type Screen } from "../useLockedSound";
import { useViewing } from "../useViewing";
import { ViewingStatus } from "../ViewingStatus";
import { Books } from "./Books";
import { Shelves } from "./Library";
import { SongPlaying } from "./Song";

/** The part of YouTube's player API used here. The player exists before the rest of its methods do. */
type Player = { destroy(): void } & Partial<{ getCurrentTime(): number; getDuration(): number; getPlayerState(): number; seekTo(seconds: number, allowAhead: boolean): void; playVideo(): void; pauseVideo(): void; isMuted(): boolean; getPlaybackRate(): number }>;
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

/** How long a video plays before its sound is looked up, so that skipping through several asks YouTube for none of them. */
const SETTLED_MS = 2_000;
/** Twice as long after each refusal, since YouTube refuses more the more it is asked. */
const ASK_AGAIN_MS = 60_000, ASK_AT_MOST = 6;

/** `music` is whether it was filed under music, so that its transcript can be the words of a song. */
export function Watch({ videoId, title, channel, language, music, tracked, startAt, background }: { videoId: string; title: string; channel: string; language: string; music: boolean; tracked: boolean; startAt: number; background: boolean }) {
  const holder = useRef<HTMLDivElement>(null);
  const player = useRef<Player | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [transcript, setTranscript] = useState<Transcript | null | undefined>(undefined);
  const [transcriptError, setTranscriptError] = useState<string | null>(null);
  const of = { v: videoId };
  const { shift, lines, change: changeShift } = useShift(transcript, of);
  const timed = !transcript || isTimed(transcript.lines);
  /** Pasted lyrics can be in another language than Zuke took the video to be in. */
  const textLanguage = transcript?.language ?? language;
  const [matching, setMatching] = useState(false);
  // Tapping a line while matching says "this is being sung now", and moves every line by the difference.
  const match = useRef<((line: number) => void) | null>(null);

  const jump = useRef<(to: number) => void>(() => {});
  /** Asked to play, and not heard back yet. The player may not even have loaded. */
  const starting = useRef(false);
  const state = () => player.current?.getPlayerState?.() ?? UNSTARTED;
  /** Where it was told to go, until it says it is there. */
  const landing = useRef<{ to: number; until: number } | null>(null);
  const now = () => {
    const at = player.current?.getCurrentTime?.() ?? 0;
    const { to, until } = landing.current ?? { to: at, until: 0 };
    if (Math.abs(at - to) < 2 || Date.now() > until) landing.current = null;
    return landing.current ? to : at;
  };

  /** Whether the server has the sound of this video, for a phone that locks. */
  const [ready, setReady] = useState(false);
  const [asked, setAsked] = useState(0);
  const has = useRef(false);
  has.current = ready;
  const stops = useRef(() => {});
  const setHeard = useRef<(playing: boolean) => void>(() => {});
  const start = useRef(() => {});
  const screen = useMemo<Screen>(() => ({
    framed: true,
    leaves: () => has.current,
    heard: () => !player.current?.isMuted?.() && ![UNSTARTED, CUED, ENDED].includes(state()),
    time: now,
    rate: () => player.current?.getPlaybackRate?.() ?? 1,
    over: () => state() === ENDED,
    stopped: () => state() !== PLAYING && state() !== BUFFERING,
    stop: () => player.current?.pauseVideo?.(),
    go: (to) => { landing.current = { to, until: Date.now() + 5_000 }; player.current?.seekTo?.(to, true); jump.current(to); },
    onStop: (then) => { stops.current = then; return () => { stops.current = () => {}; }; },
  }), []);
  const sound = useLockedSound(screen, {
    source: (from) => (has.current ? `/api/youtube/${videoId}/sound.m3u8?${new URLSearchParams({ language, from: String(from) })}` : null),
    setPlaying: (playing) => setHeard.current(playing), resume: () => start.current(),
  });
  const controls = useMemo(() => {
    const play = () => {
      if (sound.takes()) return sound.play();
      sound.unlock();
      starting.current = true;
      player.current?.playVideo?.();
    };
    start.current = play;
    const go = (to: number) => {
      if (sound.element()) { sound.seek(to); jump.current(to); }
      else screen.go(to);
    };
    return {
      go,
      seek: (to: number, line?: number) => {
        if (match.current && line !== undefined) return match.current(line);
        go(to);
        play();
      },
      play,
      pause: () => { starting.current = false; sound.pause(); player.current?.pauseVideo?.(); },
      wanted: () => { const el = sound.element(); return el ? !el.paused && !el.ended : starting.current || state() === PLAYING || state() === BUFFERING; },
      time: () => sound.time() ?? (state() === UNSTARTED || state() === CUED ? null : now()),
    };
  }, [sound, screen]);
  const viewing = useViewing({
    id: videoId, href: `/watch?v=${videoId}`, startAt, tracked, controls,
    // Until it has played, the player says zero wherever it is about to start.
    clock: () => (state() === UNSTARTED || state() === CUED ? null : { position: sound.time() ?? now(), length: player.current?.getDuration?.() ?? 0 }),
    describe: () => ({ video: videoId, language, subtitles: transcript === null ? "none" : undefined }),
  });
  const { playing, setPlaying, position, move, place } = viewing;
  jump.current = move;
  setHeard.current = setPlaying;
  match.current = matching ? (line) => { changeShift((controls.time() ?? 0) - transcript!.lines[line]!.start); setMatching(false); } : null;

  useEffect(() => {
    if (!background || ready || !playing || asked >= ASK_AT_MOST || !isPhone()) return;
    const timer = setTimeout(() => {
      const again = () => setAsked((n) => n + 1);
      api<{ ready: boolean }>(`youtube/${videoId}/ready?language=${language}`).then((r) => (r.ready ? setReady(true) : setAsked(ASK_AT_MOST)), again);
    }, asked ? ASK_AGAIN_MS * 2 ** (asked - 1) : SETTLED_MS);
    return () => clearTimeout(timer);
  }, [background, ready, playing, asked, videoId, language]);
  const open = useWhere() !== "away";
  useNowPlaying(open && ready, { title, artist: channel, picture: `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg` }, { play: controls.play, pause: controls.pause, to: controls.go, time: controls.time });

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
              if (e.data === PLAYING) {
                // Never two at once. The sound goes on by itself while the phone is locked.
                if (sound.element()) return void player.current?.pauseVideo?.();
                sound.started();
              }
              if (sound.element()) return;
              setPlaying(e.data === PLAYING);
              if (e.data === PAUSED) stops.current();
            },
            onError: (e: { data: number }) => setProblem(e.data === 101 || e.data === 150 ? "The owner of this video does not allow it to play on other sites. Watch it on YouTube and log the link instead." : "YouTube could not play this video."),
          },
        });
      },
      (err: Error) => setProblem(err.message),
    );
    return () => { gone = true; player.current?.destroy(); player.current = null; };
  }, [videoId, place, setPlaying, controls, sound]);

  useEffect(() => {
    setTranscript(undefined);
    setTranscriptError(null);
    api<{ transcript: Transcript | null }>(`transcript?video=${videoId}&language=${language}`).then((r) => setTranscript(r.transcript), (err: Error) => { setTranscript(null); setTranscriptError(err.message); });
  }, [videoId, language]);

  const cite = useCallback((line: Line) => ({ title, url: `https://www.youtube.com/watch?v=${videoId}${timed ? `&t=${Math.floor(line.start)}s` : ""}`, image_url: `https://i.ytimg.com/vi/${videoId}/mqdefault.jpg` }), [title, videoId, timed]);

  // Nothing tells where in the video a line without a time is sung.
  const heard = useMemo(() => (timed ? { youtube: videoId } : undefined), [videoId, timed]);
  const changed = (to: Changed) => { setMatching(false); setTranscript(to.transcript); setTranscriptError(to.problem ?? null); };
  /** Captions somebody wrote for the video are better than any lyrics. */
  const takesLyrics = music && transcript !== undefined && !(transcript && !transcript.automatic && !transcript.origin);

  return (
    <Reader
      video={<div className="screen-video" ref={holder} />}
      drawOver={false}
      about={
        <>
          {problem && <div style={{ marginBottom: 10 }}><Notice tone="error">{problem} <Link href={`/log?url=${encodeURIComponent(`https://youtu.be/${videoId}`)}`}>Log it</Link></Notice></div>}
          <div style={{ display: "flex", alignItems: "center" }}>
            <Back href="/watch" />
            <h1 className="clamp" title={title} style={{ fontSize: 17, overflowWrap: "anywhere", flex: 1 }}>{title}</h1>
            <FullScreenButton />
          </div>
          <div className="under-title">
            <span className="one-line">{channel}</span>
            <ViewingStatus viewing={viewing} uncounted={tracked ? null : `${languageName(language)}, not\u00a0counted`} waiting={"Logs after\u00a030s"} />
          </div>
        </>
      }
      lines={transcript === undefined ? undefined : lines}
      missing={(openField) => (takesLyrics ? <MissingLyrics of={of} language={language} problem={transcriptError} onChange={changed} openField={openField} /> : transcriptError ?? `This video has no ${languageName(language)} transcript.`)}
      note={transcript?.automatic ? "Automatic" : !transcript?.origin ? undefined : timed ? "Lyrics" : "Lyrics without\u00a0times"} automatic={transcript?.automatic}
      words={textLanguage === "ja" ? `video=${videoId}` : undefined}
      options={(takesLyrics || transcript?.origin) && <LyricsOptions of={of} language={language} transcript={transcript ?? null} onChange={changed} shift={shift} onShift={changeShift} matching={matching} onMatch={setMatching} hint={"Play the video, and tap each line's time as it\u00a0starts."} />}
      onOptionsClose={() => setMatching(false)}
      language={textLanguage} position={position} playing={playing} controls={controls} cite={cite} heard={heard} corner={{ title, href: `/watch?v=${videoId}` }}
    />
  );
}

type Listed = { song: Song | null; recent: { video: string; title: string; series: string | null }[]; books: BookTile[]; words: number; /** Whether there is an app with flashcards to study here. */ cards: boolean; libraries: number; search: string };

/** The Library page itself. Being here puts an open video away, unless it went on in the corner. */
export function WatchHome(listed: Listed) {
  const cornered = useInCorner();
  // Asked again rather than taken from the last drawing, which was before the video left its own page.
  useEffect(() => { if (!inCorner()) { clearStage(); putAway(); } }, [cornered]);
  return <WatchList {...listed} />;
}

/** What is on the Library page, which also shows from under a video as it is pulled down. */
export function WatchList({ song, recent, books, words, cards, libraries, search }: Listed) {
  const router = useRouter();
  const [text, setText] = useState(search);
  useEffect(() => setText(search), [search]);
  const { error, run } = useAction();
  const shares = useShares(recent.map((r) => `youtube:${r.video}`));
  return (
    <>
      <PageTitle note={search || words > 0 ? undefined : "Videos and books opened here are logged automatically. Tap a word to look it\u00a0up."} back={search ? "/watch" : undefined} aside={(words > 0 || cards) && <span className="library-links">{cards && <Action icon={ICON.deck} href="/cards">Flashcards</Action>}{words > 0 && <Action icon={ICON.words} href="/words">{plural(words, "word")}</Action>}</span>}>Library</PageTitle>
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
        {!search && <SongPlaying first={song} />}
        {libraries > 0 && <Shelves search={search} several={libraries > 1} />}
        {!search && books.length > 0 && <Books books={books} />}
        {!search && recent.length > 0 && (
          <Card title={libraries ? "From YouTube" : "Watched recently"}>
            <ul className="tiles">
              {recent.map((r) => (
                <li key={r.video}>
                  <Link href={`/watch?v=${r.video}`} className="row-link">
                    <span className="picture"><img src={`https://i.ytimg.com/vi/${r.video}/mqdefault.jpg`} alt="" loading="lazy" width={320} height={180} /><Share of={shares.get(`youtube:${r.video}`)} /></span>
                    <span className="clamp" style={{ fontSize: 14, fontWeight: 600, lineHeight: 1.35, marginTop: 6 }}>{r.title}</span>
                    <span className="one-line" style={{ display: "block", fontSize: 13, color: C.muted }}>{r.series}</span>
                  </Link>
                </li>
              ))}
            </ul>
          </Card>
        )}
        {!search && !books.length && <Books books={books} />}
      </div>
    </>
  );
}
