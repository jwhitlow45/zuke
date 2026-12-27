"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { BookTile } from "@/lib/books";
import type { Playable } from "@/lib/player";
import type { Saved } from "@/lib/saved";
import type { Song } from "@/lib/songs";
import { plural } from "@/lib/format";
import { languageName } from "@/lib/languages";
import { isTimed } from "@/lib/subtitles";
import { C } from "@/lib/theme";
import type { Line, Transcript } from "@/lib/transcripts";
import { findLink, pageForLink } from "@/lib/youtubeIds";
import { api } from "../api";
import { Back } from "../Back";
import { LyricsOptions } from "../LyricsOptions";
import { MissingLyrics, type Changed } from "../PasteLyrics";
import { putAway } from "../places";
import { Reader } from "../Reader";
import { SaveVideo } from "../SaveTool";
import { Share, useShares } from "../shares";
import { FullScreenButton } from "../Screen";
import { clearStage, inCorner, useInCorner, useTurn, useWhere } from "../Stage";
import { useShift } from "../Timing";
import { ICON } from "../Icon";
import { Action, Steps } from "../Tools";
import { Card, Notice, PageTitle } from "../ui";
import { useAction } from "../useAction";
import { choose } from "../usePlaylist";
import { isPhone, useLockedSound, useNowPlaying, type Screen } from "../useLockedSound";
import { useViewing } from "../useViewing";
import { ViewingStatus } from "../ViewingStatus";
import { Books } from "./Books";
import { Shelves } from "./Library";
import { note, noteLeaving } from "../leaving";
import type { InPlaylist } from "./Playing";
import { SavedShelf } from "./Saved";
import { SongPlaying } from "./Song";

/** The part of YouTube's player API used here. The player exists before the rest of its methods do. */
type Player = { destroy(): void } & Partial<{ getCurrentTime(): number; getDuration(): number; getPlayerState(): number; seekTo(seconds: number, allowAhead: boolean): void; playVideo(): void; pauseVideo(): void; isMuted(): boolean; mute(): void; unMute(): void; getPlaybackRate(): number; loadVideoById(video: { videoId: string; startSeconds: number }): void; cueVideoById(video: { videoId: string; startSeconds: number }): void }>;
type YouTubeApi = { Player: new (element: HTMLElement, options: object) => Player };
declare global {
  interface Window {
    YT?: YouTubeApi;
    onYouTubeIframeAPIReady?: () => void;
  }
}

/** Set while the player is muted by Zuke. Kept in the browser as well, because YouTube can remember being muted after iOS has closed the page. */
const SILENCED_KEY = "zuke-youtube-silenced";
/** The player says that it is still muted for a moment after it was told not to be. */
const UNMUTING_MS = 3_000;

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

/** How long a video is open before its sound is looked up, so that skipping through several asks YouTube for none of them. Finding it can take ten seconds more, and the phone may be locked right after the video starts. */
const SETTLED_MS = 2_000;
/** Twice as long after each refusal, since YouTube refuses more the more it is asked. */
const ASK_AGAIN_MS = 60_000, ASK_AT_MOST = 6;

/** From the owner of a video, who took it down or does not let it play on other sites. */
const WITHHELD = [100, 101, 150];
/** Seconds before the end at which the next video of a playlist is asked about, so that its transcript is there when it starts. */
const AHEAD = 60;

/** The videos whose sound the server has, for a phone that locks. */
const haveSound = new Set<string>();
const finding = new Map<string, Promise<boolean>>();
/** Whether there is a sound for a video, once the server knows. Fails when YouTube did not say. */
export function findSound(video: string, language: string): Promise<boolean> {
  if (haveSound.has(video)) return Promise.resolve(true);
  const asked = finding.get(video);
  if (asked) return asked;
  const found = api<{ ready: boolean }>(`youtube/${video}/ready?language=${language}`)
    .then(({ ready }) => { if (ready) haveSound.add(video); return ready; }).finally(() => finding.delete(video));
  finding.set(video, found);
  return found;
}
export const soundOf = (video: string, language: string, from: number) => `/api/youtube/${video}/sound.m3u8?${new URLSearchParams({ language, from: String(from) })}`;

/** In a playlist, the player stays and `video` changes. */
export function Watch({ video, startAt, background, inPlaylist }: { video: Playable & { guessed?: boolean }; startAt: number; background: boolean; inPlaylist?: InPlaylist }) {
  const { id: videoId, title, channel, language, music, tracked } = video;
  const item = `youtube:${videoId}`, href = inPlaylist?.href ?? `/watch?v=${videoId}`, next = inPlaylist?.next;
  const around = useRef(inPlaylist);
  around.current = inPlaylist;
  const holder = useRef<HTMLDivElement>(null);
  const player = useRef<Player | null>(null);
  /** The video that belongs on the player, and the one it was last told of. */
  const wanted = useRef(videoId), told = useRef("");
  wanted.current = videoId;
  const [trouble, setTrouble] = useState<{ video: string; text: string } | null>(null);
  const problem = trouble?.video === videoId ? trouble.text : null;
  const [found, setFound] = useState<{ video: string; transcript: Transcript | null; error: string | null } | null>(null);
  const transcript = found?.video === videoId ? found.transcript : undefined, transcriptError = found?.error ?? null;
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
  // The player says nothing from the moment it is told of another video until it has got to it.
  const state = () => player.current?.getPlayerState?.() ?? UNSTARTED;
  /** Where it was told to go, until it says it is there. */
  const landing = useRef<{ to: number; until: number } | null>(null);
  const now = () => {
    const at = player.current?.getCurrentTime?.() ?? 0;
    const { to, until } = landing.current ?? { to: at, until: 0 };
    if (Math.abs(at - to) < 2 || Date.now() > until) landing.current = null;
    return landing.current ? to : at;
  };

  const silenced = useRef(false), unmutedAt = useRef(0);
  const unmute = () => {
    if (!player.current?.unMute || !(silenced.current || localStorage.getItem(SILENCED_KEY))) return;
    silenced.current = false;
    localStorage.removeItem(SILENCED_KEY);
    unmutedAt.current = Date.now();
    player.current.unMute();
  };

  const ready = haveSound.has(videoId);
  const [asked, setAsked] = useState({ video: videoId, times: 0 });
  const times = asked.video === videoId ? asked.times : 0;
  const has = useRef(false);
  /** Or can still have it. */
  has.current = ready || (background && times < ASK_AT_MOST);
  const stops = useRef(() => {});
  const setHeard = useRef<(playing: boolean) => void>(() => {});
  const start = useRef(() => {});
  const screen = useMemo<Screen>(() => ({
    framed: true,
    leaves: () => has.current,
    heard: () => (Date.now() - unmutedAt.current < UNMUTING_MS || !player.current?.isMuted?.()) && ![UNSTARTED, CUED, ENDED].includes(state()),
    time: now,
    rate: () => player.current?.getPlaybackRate?.() ?? 1,
    over: () => state() === ENDED,
    stopped: () => state() !== PLAYING && state() !== BUFFERING,
    stop: () => {
      player.current?.pauseVideo?.();
      // The lock screen prefers a stopped video to a sound, and passes over muted ones. See `screenOf`.
      silenced.current = true;
      localStorage.setItem(SILENCED_KEY, "1");
      player.current?.mute?.();
      setTimeout(() => note(`YouTube ${player.current?.isMuted?.() ? "muted" : "not muted"}`), 1_000);
    },
    go: (to) => {
      unmute();
      landing.current = { to, until: Date.now() + 5_000 };
      // The sound went on to another video while the phone was locked.
      if (told.current !== wanted.current) player.current?.cueVideoById?.({ videoId: told.current = wanted.current, startSeconds: to });
      else player.current?.seekTo?.(to, true);
      jump.current(to);
    },
    onStop: (then) => { stops.current = then; return () => { stops.current = () => {}; }; },
  }), []);
  const sound = useLockedSound(screen, {
    source: (from) => (haveSound.has(videoId) ? soundOf(videoId, language, from) : null),
    // YouTube often refuses once and then answers.
    coming: () => findSound(videoId, language).catch(() => findSound(videoId, language)),
    setPlaying: (playing) => setHeard.current(playing), resume: () => start.current(),
    next: () => inPlaylist?.nextSound() ?? null, ended: inPlaylist && (() => inPlaylist.onOver(item)),
    note: background ? note : undefined,
  });
  useEffect(() => (background && isPhone() ? noteLeaving(() => wanted.current) : undefined), [background]);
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
    id: videoId, href, startAt, fromStart: inPlaylist?.fromStart, tracked, controls,
    clock: () => {
      const alone = sound.time();
      // Until it has played, the player says zero wherever it is about to start.
      if (alone === null && (state() === UNSTARTED || state() === CUED)) return null;
      return { position: alone ?? now(), length: (told.current === videoId && player.current?.getDuration?.()) || video.seconds };
    },
    describe: () => ({ video: videoId, language, subtitles: transcript === null ? "none" : undefined }),
  });
  const { playing, setPlaying, position, move, place } = viewing;
  jump.current = move;
  setHeard.current = setPlaying;
  match.current = matching ? (line) => { changeShift((controls.time() ?? 0) - transcript!.lines[line]!.start); setMatching(false); } : null;

  useEffect(() => {
    if (!background || ready || (times > 0 && !playing) || times >= ASK_AT_MOST || !isPhone()) return;
    const timer = setTimeout(() => {
      const ask = (times: number) => setAsked({ video: videoId, times });
      findSound(videoId, language).then(() => ask(ASK_AT_MOST), () => ask(times + 1));
    }, times ? ASK_AGAIN_MS * 2 ** (times - 1) : SETTLED_MS);
    return () => clearTimeout(timer);
  }, [background, ready, playing, times, videoId, language]);
  const open = useWhere() !== "away";
  useNowPlaying(open && (ready || (has.current && isPhone())), { title, artist: channel, picture: `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg` }, { play: controls.play, pause: controls.pause, to: controls.go, time: controls.time });

  const ending = playing && next !== undefined && video.seconds > AHEAD && position > video.seconds - AHEAD;
  useEffect(() => { if (ending) around.current?.onEnding(ready); }, [ending, next?.item, ready]);
  /** The one that started by itself, after another. */
  const byItself = useRef<string | null>(null);

  /** Whether it is this one that starts by itself. Asked once, so that it does not start again later. */
  const startsNow = useCallback(() => {
    const starts = around.current?.starts;
    if (!starts?.current || starts.current !== `youtube:${wanted.current}`) return false;
    starts.current = null;
    byItself.current = wanted.current;
    return true;
  }, []);

  const waits = useTurn() === "waits";
  /** Brings the player to the video that belongs on it. Not while the sound plays alone, which it could cut short. */
  const show = useCallback(() => {
    if (waits || !player.current?.loadVideoById || sound.element()) return;
    const starts = startsNow();
    if (told.current === wanted.current) { if (starts) controls.play(); return; }
    const plays = starts || controls.wanted();
    const what = { videoId: told.current = wanted.current, startSeconds: Math.floor(place()) };
    landing.current = null;
    starting.current = plays;
    if (plays) player.current.loadVideoById(what);
    else player.current.cueVideoById!(what);
  }, [waits, sound, controls, place, startsNow]);
  const latestShow = useRef(show);
  latestShow.current = show;
  // After the viewing has found the place of this one.
  useEffect(() => {
    if (!waits) sound.adopt();
    if (sound.element()) startsNow();
    show();
  }, [videoId, waits, sound, show, startsNow]);

  useEffect(() => {
    let gone = false;
    // YouTube replaces the element it is given, so React must not own that one.
    const target = document.createElement("div");
    holder.current?.replaceChildren(target);
    const fail = (text: string) => setTrouble({ video: wanted.current, text });
    loadYouTube().then(
      (YT) => {
        if (gone) return;
        player.current = new YT.Player(target, {
          videoId: told.current = wanted.current, width: "100%", height: "100%", host: "https://www.youtube-nocookie.com",
          playerVars: { playsinline: 1, rel: 0, cc_load_policy: 0, fs: 0, origin: location.origin, start: Math.floor(place()) || undefined },
          events: {
            // A line tapped while the player was loading, or another video.
            onReady: () => { unmute(); if (told.current !== wanted.current) latestShow.current(); else if (startsNow() || starting.current) controls.seek(place()); },
            onStateChange: (e: { data: number }) => {
              note(`YouTube ${e.data}`);
              if ([ENDED, PLAYING, PAUSED].includes(e.data)) starting.current = false;
              if (e.data === PLAYING) {
                // Never two at once. The sound goes on by itself while the phone is locked.
                if (sound.element()) return void player.current?.pauseVideo?.();
                unmute();
                sound.started();
              }
              if (sound.element()) return;
              setHeard.current(e.data === PLAYING);
              if (e.data === PAUSED || e.data === ENDED) stops.current();
              if (e.data === ENDED || e.data === PLAYING) around.current?.onOver(e.data === ENDED ? `youtube:${told.current}` : null);
            },
            onError: (e: { data: number }) => {
              const withheld = WITHHELD.includes(e.data);
              fail(withheld ? "The owner of this video does not allow it to play on other sites. Watch it on YouTube and log the link instead." : "YouTube could not play this video.");
              if (withheld && byItself.current === told.current) around.current?.onOver(`youtube:${told.current}`);
            },
          },
        });
      },
      (err: Error) => fail(err.message),
    );
    return () => { gone = true; player.current?.destroy(); player.current = null; };
  }, [place, controls, sound, startsNow]);

  useEffect(() => {
    setMatching(false);
    // Asked for once it is known in which language.
    if (video.guessed) return;
    let gone = false;
    setFound(null);
    api<{ transcript: Transcript | null }>(`transcript?video=${videoId}&language=${language}`).then((r) => { if (!gone) setFound({ video: videoId, transcript: r.transcript, error: null }); }, (err: Error) => { if (!gone) setFound({ video: videoId, transcript: null, error: err.message }); });
    return () => { gone = true; };
  }, [videoId, language, video.guessed]);

  const cite = useCallback((line: Line) => ({ title, url: `https://www.youtube.com/watch?v=${videoId}${timed ? `&t=${Math.floor(line.start)}s` : ""}`, image_url: `https://i.ytimg.com/vi/${videoId}/mqdefault.jpg` }), [title, videoId, timed]);

  // Nothing tells where in the video a line without a time is sung.
  const heard = useMemo(() => (timed ? { youtube: videoId } : undefined), [videoId, timed]);
  /** Not for a video that has taken the place of this one in the meantime. */
  const changed = (to: Changed) => { setMatching(false); setFound((f) => (f?.video === videoId ? { video: videoId, transcript: to.transcript, error: to.problem ?? null } : f)); };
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
            <Back href={inPlaylist?.back ?? "/watch"} />
            <h1 className="clamp" title={title} style={{ fontSize: 17, overflowWrap: "anywhere", flex: 1 }}>{title}</h1>
            <SaveVideo />
            <FullScreenButton />
          </div>
          <div className="under-title">
            <span className="one-line">{channel}</span>
            {inPlaylist && <Steps place={inPlaylist.place} previous={inPlaylist.previous && { title: inPlaylist.previous.title, go: inPlaylist.onPrevious }} next={next && { title: next.title, go: inPlaylist.onNext }} />}
            <ViewingStatus viewing={viewing} uncounted={tracked ? null : `${languageName(language)}, not\u00a0counted`} waiting={"Logs after\u00a030s"} />
          </div>
        </>
      }
      lines={transcript === undefined ? undefined : lines}
      missing={(openField) => (takesLyrics ? <MissingLyrics key={videoId} of={of} language={language} problem={transcriptError} onChange={changed} openField={openField} /> : transcriptError ?? `This video has no ${languageName(language)} transcript.`)}
      note={transcript?.automatic ? "Automatic" : !transcript?.origin ? undefined : timed ? "Lyrics" : "Lyrics without\u00a0times"} automatic={transcript?.automatic}
      words={textLanguage === "ja" ? `video=${videoId}` : undefined}
      options={(takesLyrics || transcript?.origin) && <LyricsOptions key={videoId} of={of} language={language} transcript={transcript ?? null} onChange={changed} shift={shift} onShift={changeShift} matching={matching} onMatch={setMatching} hint={"Play the video, and tap each line's time as it\u00a0starts."} />}
      onOptionsClose={() => setMatching(false)} onReading={inPlaylist?.onReading} keep={{ item, title, by: channel, seconds: video.seconds, kept: video.kept }}
      language={textLanguage} position={position} playing={playing} controls={controls} cite={cite} heard={heard} corner={{ title, href }}
    />
  );
}

type Listed = { song: Song | null; saved: Saved; recent: { video: string; title: string; series: string | null }[]; books: BookTile[]; words: number; /** Whether there is an app with flashcards to study here. */ cards: boolean; libraries: number; search: string };

/** The Library page itself. Being here puts an open video away, unless it went on in the corner. */
export function WatchHome(listed: Listed) {
  const cornered = useInCorner();
  // Asked again rather than taken from the last drawing, which was before the video left its own page.
  useEffect(() => { if (!inCorner()) { clearStage(); putAway(); } }, [cornered]);
  return <WatchList {...listed} />;
}

/** What is on the Library page, which also shows from under a video as it is pulled down. */
export function WatchList({ song, saved, recent, books, words, cards, libraries, search }: Listed) {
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
            const link = findLink(text), page = link && pageForLink(link);
            // Anything else leads to the Log page.
            const opens = page?.startsWith("/watch?") ? page : null;
            if (!opens && (link || !libraries)) throw new Error("Paste a link to a YouTube video or\u00a0playlist.");
            const video = opens && new URLSearchParams(opens.slice("/watch".length)).get("v");
            if (video) choose(`youtube:${video}`);
            router.push(opens ?? `/watch?q=${encodeURIComponent(text.trim())}`);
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
        {!search && <SavedShelf saved={saved} />}
        {!search && books.length > 0 && <Books books={books} />}
        {!search && recent.length > 0 && (
          <Card title={libraries ? "From YouTube" : "Watched recently"}>
            <ul className="tiles">
              {recent.map((r) => (
                <li key={r.video}>
                  <Link href={`/watch?v=${r.video}`} prefetch={false} className="row-link">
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
