"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { addressOf, youtubeItem } from "@/lib/items";
import type { Playable } from "@/lib/player";
import { languageName } from "@/lib/languages";
import { isTimed } from "@/lib/subtitles";
import type { Line, Transcript } from "@/lib/transcripts";
import { AboutVideo } from "../AboutVideo";
import { api } from "../api";
import { Back } from "../Back";
import { keepText, textOf } from "../kept";
import { ListenPlayer, turnWith } from "../Listening";
import { LyricsOptions } from "../LyricsOptions";
import { MissingLyrics, type Changed } from "../PasteLyrics";
import { AutoplayRow } from "../Playback";
import { Reader } from "../Reader";
import { nextSpeed, toggle, usePlayerKeys } from "../playerKeys";
import { useListening, useShown, useTurn, useWhere } from "../Stage";
import { useShift } from "../Timing";
import { useTicking } from "../ticking";
import { Notice } from "../ui";
import { isPhone, stepsWith, useLockedSound, useNowPlaying, type Screen } from "../useLockedSound";
import { subtitlesOn, useViewing } from "../useViewing";
import { ViewingStatus } from "../ViewingStatus";
import { note, noteLeaving } from "../leaving";
import type { InPlaylist } from "./Playing";

/** The part of YouTube's player API used here. The player exists before the rest of its methods do. */
type Player = { destroy(): void } & Partial<{ getCurrentTime(): number; getDuration(): number; getVideoLoadedFraction(): number; getPlayerState(): number; seekTo(seconds: number, allowAhead: boolean): void; playVideo(): void; pauseVideo(): void; isMuted(): boolean; mute(): void; unMute(): void; getPlaybackRate(): number; setPlaybackRate(rate: number): void; loadVideoById(video: { videoId: string; startSeconds: number }): void; cueVideoById(video: { videoId: string; startSeconds: number }): void }>;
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
/** Three times as long after each refusal, since YouTube refuses more the more it is asked. */
const ASK_AGAIN_MS = 4 * 60_000, ASK_AT_MOST = 4;

/**
 * After a phone showed something else for a while, YouTube's player can say
 * that it loads and never get anything. It is told to start over then, and when
 * that does nothing either, a new player takes its place. That is the last
 * resort, because an iPhone lets a new one start only by a tap in it. This long
 * without anything new before each of them.
 */
const STUCK_MS = [2_500, 4_000, 8_000], PAUSED_MS = 300;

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

/** The video with all there is to know about it, as soon as the server has asked. */
function useDetails(video: Playable): Playable {
  const [details, setDetails] = useState<Playable | null>(null);
  useEffect(() => {
    if (!video.guessed) return;
    let gone = false;
    // Without an answer its name has to do.
    const settle = (found: Playable | null) => { if (!gone) setDetails(found ?? { ...video, guessed: false }); };
    api<{ video: Playable | null }>(`youtube/${video.id}/about`).then((r) => settle(r.video), () => settle(null));
    return () => { gone = true; };
  }, [video.id, video.guessed]);
  return video.guessed && details?.id === video.id ? details : video;
}

/** In a playlist, the player stays and `video` changes. */
export function Watch({ video: opened, startAt, background, inPlaylist }: { video: Playable; startAt: number | null; background: boolean; inPlaylist?: InPlaylist }) {
  const video = useDetails(opened);
  const { id: videoId, title, channel, language, music, tracked } = video;
  const item = youtubeItem(videoId), href = inPlaylist?.href ?? addressOf(item)!, next = inPlaylist?.next;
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
  /** Closes the picture whose text is read, and whether one is open. */
  const moved = useRef(() => {}), inPicture = useRef<"picture" | "word" | null>(null);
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

  /** Whether the page was out of sight since the video last played, and how often it was helped along since. */
  const away = useRef({ been: false, cures: 0 });
  const [playerNumber, setPlayerNumber] = useState(0);
  const stuck = useRef<ReturnType<typeof setTimeout>>(undefined);
  const startOver = () => {
    note("start over");
    const to = now();
    player.current?.pauseVideo?.();
    setTimeout(() => {
      if (document.visibilityState === "hidden") return;
      screen.go(to);
      start.current();
      latestWatch.current();
    }, PAUSED_MS);
  };
  const newPlayer = () => {
    note("new player");
    // It starts where the last one was, as soon as it can.
    jump.current(now());
    landing.current = null;
    starting.current = true;
    setPlayerNumber((n) => n + 1);
  };
  /** Called whenever the player says that it loads, and on a return, after which it can say nothing at all. */
  const watchLoading = () => {
    // One that is said to play has a time that goes on by the clock, whether it does or not.
    const got = () => `${player.current?.getVideoLoadedFraction?.()} ${state() === PLAYING ? "" : player.current?.getCurrentTime?.()}`;
    const waits = () => state() === BUFFERING || (starting.current && [PLAYING, PAUSED].includes(state()));
    const look = (had: string) => {
      const { cures } = away.current;
      clearTimeout(stuck.current);
      stuck.current = setTimeout(() => {
        if (!waits() || document.visibilityState === "hidden") return;
        // To start over would close it. The video is paused behind it.
        if (inPicture.current) return look(had);
        if (state() !== PAUSED && got() !== had) return look(got());
        away.current.cures++;
        // A paused one can be started by a tap as it is.
        if (!cures) startOver(); else if (state() !== PAUSED) newPlayer();
      }, STUCK_MS[cures]);
    };
    clearTimeout(stuck.current);
    if (isPhone() && away.current.been && away.current.cures < STUCK_MS.length) look(got());
  };
  const latestWatch = useRef(watchLoading);
  latestWatch.current = watchLoading;
  useEffect(() => {
    const change = () => {
      if (document.visibilityState === "hidden") { away.current = { been: true, cures: 0 }; clearTimeout(stuck.current); }
      else latestWatch.current();
    };
    document.addEventListener("visibilitychange", change);
    return () => { document.removeEventListener("visibilitychange", change); clearTimeout(stuck.current); };
  }, []);

  const silenced = useRef(false), unmutedAt = useRef(0);
  const unmute = () => {
    if (!player.current?.unMute || !(silenced.current || textOf(SILENCED_KEY))) return;
    silenced.current = false;
    keepText(SILENCED_KEY, null);
    unmutedAt.current = Date.now();
    player.current.unMute();
  };

  const [asked, setAsked] = useState({ video: videoId, times: 0 });
  const times = asked.video === videoId ? asked.times : 0;
  const has = useRef(false);
  const stops = useRef(() => {});
  const setHeard = useRef<(playing: boolean) => void>(() => {});
  const start = useRef(() => {});
  const listening = useListening(), listens = useRef(false);
  listens.current = listening.on;
  const screen = useMemo<Screen>(() => ({
    framed: true,
    leaves: () => has.current,
    heard: () => (Date.now() - unmutedAt.current < UNMUTING_MS || !player.current?.isMuted?.()) && ![UNSTARTED, CUED, ENDED].includes(state()),
    time: now,
    rate: () => player.current?.getPlaybackRate?.() ?? 1,
    speed: (to) => player.current?.setPlaybackRate?.(to),
    over: () => state() === ENDED,
    stopped: () => state() !== PLAYING && state() !== BUFFERING,
    stop: () => player.current?.pauseVideo?.(),
    front: (on) => {
      if (on) return unmute();
      silenced.current = true;
      keepText(SILENCED_KEY, "1");
      player.current?.mute?.();
      setTimeout(() => note(`YouTube ${player.current?.isMuted?.() ? "muted" : "not muted"}`), 1_000);
    },
    go: (to) => {
      unmute();
      landing.current = { to, until: Date.now() + 5_000 };
      // The sound went on to another video while the phone was locked. And one that never played, or is over, starts when it is told where to go.
      if (told.current !== wanted.current || (listens.current && [UNSTARTED, CUED, ENDED].includes(state()))) player.current?.cueVideoById?.({ videoId: told.current = wanted.current, startSeconds: to });
      else player.current?.seekTo?.(to, true);
      jump.current(to);
    },
    onStop: (then) => { stops.current = then; return () => { stops.current = () => {}; }; },
  }), []);
  const sound = useLockedSound(screen, {
    of: item, listens: listening.on, place: () => (screen.over() ? null : controls.time()) ?? place(), none: () => turnListening(false),
    source: (from) => (haveSound.has(videoId) ? soundOf(videoId, language, from) : null),
    // YouTube often refuses once and then answers.
    coming: () => findSound(videoId, language).catch(() => findSound(videoId, language)),
    setPlaying: (playing) => { setHeard.current(playing); if (playing) inPlaylist?.onOver(null); }, resume: () => start.current(),
    next: () => inPlaylist?.nextSound() ?? null, ended: () => inPlaylist?.onOver(item) ?? false,
    note: background ? note : undefined,
  });
  useEffect(() => (background && isPhone() ? noteLeaving(() => wanted.current) : undefined), [background]);
  const controls = useMemo(() => {
    const play = () => {
      moved.current();
      if (sound.takes()) { starting.current = false; return sound.play(); }
      sound.unlock();
      starting.current = true;
      player.current?.playVideo?.();
    };
    start.current = play;
    const go = (to: number) => {
      moved.current();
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
      wanted: () => sound.wanted() ?? (starting.current || state() === PLAYING || state() === BUFFERING),
      // Until it has played, the player says zero wherever it is about to start.
      time: () => sound.time() ?? (state() === UNSTARTED || state() === CUED ? null : now()),
    };
  }, [sound, screen]);
  const turnListening = turnWith(listening, sound, controls);
  const length = () => (told.current === videoId && player.current?.getDuration?.()) || video.seconds;
  const progress = () => {
    const position = controls.time();
    return position === null ? null : { position, length: length() };
  };
  const viewing = useViewing({
    id: videoId, href, startAt, fromStart: inPlaylist?.fromStart, tracked, controls, clock: progress,
    describe: () => ({ video: videoId, language, subtitles: subtitlesOn(transcript, transcriptError) }),
  });
  const { playing, setPlaying, position, move, place } = viewing;
  jump.current = move;
  setHeard.current = setPlaying;
  // Looked at again as the video goes on, because the sound can also have come while the phone was locked.
  const ready = useTicking(position, () => haveSound.has(videoId));
  /** Or can still have it. */
  has.current = ready || (background && times < ASK_AT_MOST);
  match.current = matching ? (line) => { changeShift((controls.time() ?? place()) - transcript!.lines[line]!.start); setMatching(false); } : null;

  useEffect(() => {
    if (!background || ready || (times > 0 && !playing) || times >= ASK_AT_MOST || !isPhone()) return;
    const timer = setTimeout(() => {
      const ask = (times: number) => setAsked({ video: videoId, times });
      findSound(videoId, language).then(() => ask(ASK_AT_MOST), () => ask(times + 1));
    }, times ? ASK_AGAIN_MS * 3 ** (times - 1) : SETTLED_MS);
    return () => clearTimeout(timer);
  }, [background, ready, playing, times, videoId, language]);
  const open = useWhere() !== "away";
  // Also for one without a sound that was gone to on the lock screen. Its buttons would be about the sound of the one before.
  useNowPlaying(open && (ready || (has.current && isPhone()) || sound.element() !== null), { title, artist: channel, picture: `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`, playing }, { play: controls.play, pause: controls.pause, to: controls.go, clock: progress, rate: sound.rate, ...stepsWith(sound, inPlaylist) });

  usePlayerKeys(useShown() && !listening.on, {
    toggle: () => toggle(controls),
    skip: (by) => controls.go(Math.max(0, place() + by)),
    to: (share) => controls.go(share * (player.current?.getDuration?.() || video.seconds)),
    mute: () => { if (player.current?.isMuted?.()) player.current.unMute?.(); else player.current?.mute?.(); },
    speed: (by) => player.current?.setPlaybackRate?.(nextSpeed(player.current.getPlaybackRate?.() ?? 1, by)),
  }, () => inPicture.current === "word");

  const nearsEnd = useTicking(position, (now) => video.seconds > AHEAD && now > video.seconds - AHEAD);
  const ending = playing && inPlaylist?.follows !== undefined && nearsEnd;
  useEffect(() => { if (ending) around.current?.onEnding(ready); }, [ending, next?.item, ready]);
  /** The one that started by itself, after another. */
  const byItself = useRef<string | null>(null);

  /** Whether it is this one that starts by itself. Asked once, so that it does not start again later. */
  const startsNow = useCallback(() => {
    const starts = around.current?.starts;
    if (!starts?.current || starts.current !== youtubeItem(wanted.current)) return false;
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
    starting.current = plays && !sound.listens();
    if (starting.current) player.current.loadVideoById(what);
    else player.current.cueVideoById!(what);
    if (plays && sound.listens()) controls.play();
  }, [waits, sound, controls, place, startsNow]);
  const latestShow = useRef(show);
  latestShow.current = show;
  // After the viewing has found the place of this one.
  useEffect(() => {
    if (waits) sound.end(); else sound.adopt();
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
            onReady: () => { unmute(); if (told.current !== wanted.current) latestShow.current(); else if ((startsNow() || starting.current) && !sound.element()) controls.seek(place()); },
            onStateChange: (e: { data: number }) => {
              note(`YouTube ${e.data}`);
              if ([ENDED, PLAYING, PAUSED].includes(e.data)) starting.current = false;
              if (e.data === BUFFERING) watchLoading(); else clearTimeout(stuck.current);
              if (e.data === PLAYING) away.current = { been: false, cures: 0 };
              if (e.data === PLAYING) {
                // Never two at once. The sound goes on by itself while the phone is locked.
                if (sound.element()) return void player.current?.pauseVideo?.();
                unmute();
                if (!sound.started()) return;
              }
              if (sound.element()) return;
              setHeard.current(e.data === PLAYING);
              if (e.data === PAUSED || e.data === ENDED) stops.current();
              if (e.data === ENDED || e.data === PLAYING) around.current?.onOver(e.data === ENDED ? youtubeItem(told.current) : null);
            },
            onError: (e: { data: number }) => {
              const withheld = WITHHELD.includes(e.data);
              fail(withheld ? "The owner of this video does not allow it to play on other sites. Watch it on YouTube and log the link instead." : "YouTube could not play this video.");
              if (withheld && byItself.current === told.current) around.current?.onOver(youtubeItem(told.current));
            },
          },
        });
      },
      (err: Error) => fail(err.message),
    );
    return () => { gone = true; player.current?.destroy(); player.current = null; };
  }, [place, controls, sound, startsNow, playerNumber]);

  useEffect(() => {
    setMatching(false);
    // Asked for once it is known in which language.
    if (video.guessed) return;
    let gone = false, again: ReturnType<typeof setTimeout> | undefined;
    setFound(null);
    const look = (times: number) => api<{ transcript: Transcript | null }>(`transcript?video=${videoId}&language=${language}`).then((r) => { if (!gone) setFound({ video: videoId, transcript: r.transcript, error: null }); }, (err: Error) => {
      if (gone) return;
      setFound({ video: videoId, transcript: null, error: err.message });
      // At the same times as the sound for a locked phone, so that both come from one question.
      if (times < ASK_AT_MOST) again = setTimeout(() => look(times + 1), ASK_AGAIN_MS * 3 ** (times - 1));
    });
    void look(1);
    return () => { gone = true; clearTimeout(again); };
  }, [videoId, language, video.guessed]);

  const citeAt = useCallback((seconds: number | null) => ({ title, url: `https://www.youtube.com/watch?v=${videoId}${seconds === null ? "" : `&t=${Math.floor(seconds)}s`}`, image_url: `https://i.ytimg.com/vi/${videoId}/mqdefault.jpg` }), [title, videoId]);
  const cite = useCallback((line: Line) => citeAt(timed ? line.start : null), [citeAt, timed]);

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
      listening={listening.on && <ListenPlayer item={item} sound={sound} controls={controls} playing={playing} position={position} length={length} />}
      about={
        <AboutVideo
          title={title} back={<Back href={inPlaylist?.back ?? "/watch"} />} by={<span className="one-line">{channel}</span>}
          problem={problem && <Notice tone="error">{problem} <Link href={`/log?url=${encodeURIComponent(`https://youtu.be/${videoId}`)}`}>Log it</Link></Notice>}
          status={<ViewingStatus viewing={viewing} uncounted={tracked ? null : `${languageName(language)}, not\u00a0counted`} waiting={"Logs after\u00a030s"} />}
        />
      }
      steps={inPlaylist?.steps}
      listen={background && isPhone() ? { on: listening.on, ready, turn: turnListening } : null}
      lines={transcript === undefined ? undefined : lines}
      missing={(openField) => (takesLyrics ? <MissingLyrics key={videoId} of={of} language={language} problem={transcriptError} onChange={changed} openField={openField} /> : transcriptError ?? `This video has no ${languageName(language)} transcript.`)}
      note={transcript?.automatic ? "Automatic" : !transcript?.origin ? undefined : timed ? "Lyrics" : "Lyrics without\u00a0times"} automatic={transcript?.automatic}
      pictures={language === "ja" && !listening.on ? { of: videoId, cite: citeAt, moved } : undefined} inPicture={inPicture}
      words={textLanguage === "ja" ? `video=${videoId}` : undefined}
      options={(inPlaylist || takesLyrics || transcript?.origin) && <>
        {inPlaylist && <AutoplayRow {...inPlaylist.autoplay} />}
        {(takesLyrics || transcript?.origin) && <LyricsOptions key={videoId} of={of} language={language} transcript={transcript ?? null} onChange={changed} shift={shift} onShift={changeShift} matching={matching} onMatch={setMatching} hint={"Play the video, and tap a line's time as it\u00a0starts."} />}
      </>}
      onOptionsClose={() => setMatching(false)} onReading={inPlaylist?.onReading} keep={{ item, title, by: channel, seconds: video.seconds, kept: video.kept }}
      language={textLanguage} position={position} playing={playing} controls={controls} cite={cite} heard={heard} corner={{ title, href }}
    />
  );
}
