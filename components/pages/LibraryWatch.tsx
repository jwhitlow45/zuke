"use client";

import type Hls from "hls.js";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { clock, duration } from "@/lib/format";
import { addressOf, mediaItem, showItem } from "@/lib/items";
import { languageName } from "@/lib/languages";
import type { Viewing } from "@/lib/media";
import { playedAs, type Quality } from "@/lib/quality";
import type { LibraryItem } from "@/lib/sources/types";
import type { Line, Transcript } from "@/lib/transcripts";
import { AboutVideo } from "../AboutVideo";
import { api, beacon, type ApiError } from "../api";
import { Back } from "../Back";
import { ListenPlayer, turnWith } from "../Listening";
import { copyOf } from "../PictureText";
import { placeIn } from "../places";
import { AutoplayRow } from "../Playback";
import { PlayerControls } from "../PlayerControls";
import { useQuality } from "../Quality";
import { Reader } from "../Reader";
import { recovery, type Broken } from "../recovery";
import { SubtitleOptions } from "../SubtitleOptions";
import { useTicking } from "../ticking";
import { Steps } from "../Tools";
import { Notice } from "../ui";
import { closeCorner, inCorner, useListening, useWhere } from "../Stage";
import { endAtLastPiece } from "../streamEnd";
import { useShift } from "../Timing";
import { inSystemWindow, onSystemWindow, toggleSystemWindow } from "../systemWindow";
import { elementFor, isApple, isPhone, screenOf, stepsWith, useLockedSound, useNowPlaying } from "../useLockedSound";
import { KEEP_HIDDEN, newSession, subtitlesOn, useViewing } from "../useViewing";
import { ViewingStatus } from "../ViewingStatus";
import type { InPlaylist } from "./Playing";

/** Plays a video from Plex, Jellyfin, or Emby. */

const HEVC = 'video/mp4; codecs="hvc1.1.6.L120.90"';
const NATIVE = "application/vnd.apple.mpegurl";

const playsNatively = () => isApple() || !window.MediaSource;
/** The sound for a locked phone starts in the middle of the stream, and has to know exactly where that is. */
const needsExact = () => playsNatively() || isPhone();

/** Seconds without any movement before a stream that should be playing is given up on. A server needs a while to start one, or to jump. */
const PATIENCE = { playing: 10, jumping: 30, starting: 60 };
/** Longer without a word from this page, and a server drops the stream. */
const ASLEEP = 2 * 60_000;
/** Seconds before the end at which the next video of a playlist is got ready. */
const AHEAD = 60;

/** How much is loaded from where it stands on, without a gap. */
function secondsAhead({ buffered, currentTime }: HTMLVideoElement): number {
  for (let i = 0; i < buffered.length; i++) if (buffered.start(i) - 0.5 <= currentTime && currentTime < buffered.end(i)) return buffered.end(i) - currentTime;
  return 0;
}

/** Safari plays these streams better by itself: only then do its full screen, picture in picture, and lock screen buttons work. `exact` is for that, and for the sound on a locked phone. */
export const streamOf = (connection: string, item: string, { stream, audio, hevc, exact, quality }: { stream: string; audio: string; hevc: boolean; exact: boolean; quality: Quality }) =>
  `media/${connection}/play/${encodeURIComponent(item)}?${new URLSearchParams({ stream, audio, hevc: hevc ? "1" : "0", exact: exact ? "1" : "0", ...(quality ? { quality: String(quality) } : {}) })}`;
/** The sound of a stream that was asked for already. Apple's players take the piece with its picture, which they may have loaded, and leave that out. */
export const soundOfStream = (connection: string, stream: string, from: number) => `/api/media/${connection}/join?${new URLSearchParams({ stream, from: String(from), ...(isApple() ? {} : { only: "sound" }) })}`;
/** Tells the server to stop converting, which it would otherwise keep doing for minutes. */
export const stopStream = (connection: string, item: string, stream: string) => beacon("watch", { connection, item, stream, session: stream, started: Date.now(), seconds: 0, state: "stopped" });
/** The audio it was last watched with, on this device or on the server. */
export function audioOf(connection: string, { item, audio, chosen }: Viewing): number {
  const kept = audio.findIndex((a) => a.id === placeIn(`${connection}:${item.id}`)?.audio);
  return kept >= 0 ? kept : chosen;
}

export function LibraryWatch({ connection, viewing, kept, startAt, inPlaylist }: { connection: string; viewing: Viewing; kept: boolean; startAt: number | null; inPlaylist?: InPlaylist }) {
  const { item, audio, chapters } = viewing;
  const id = `${connection}:${item.id}`, name = mediaItem(connection, item.id);
  const href = inPlaylist?.href ?? addressOf(name)!;
  const around = useRef(inPlaylist);
  around.current = inPlaylist;
  // Read while drawing, which is safe because the stage only exists in the browser.
  const [chosen, setChosen] = useState(() => audioOf(connection, viewing));
  const track = audio[chosen]!, language = track.language;
  const holder = useRef<HTMLDivElement>(null);
  const [element] = useState(() => elementFor(inPlaylist !== undefined));
  const video = useRef<HTMLVideoElement>(element);
  const stream = useRef("");
  const loaded = useRef(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [transcript, setTranscript] = useState<Transcript | null | undefined>(undefined);
  const [transcriptError, setTranscriptError] = useState<string | null>(null);
  const spoken = useRef(language);
  spoken.current = language;
  /** One for the language chosen before comes too late to count. */
  const changeTranscript = (to: Transcript | null) => { if (spoken.current !== language) return; setTranscript(to); setTranscriptError(null); };
  const [restarts, setRestarts] = useState(0);
  const chosenQuality = useQuality(id, playedAs(viewing.picture, needsExact()), () => startOver()), quality = chosenQuality.now;

  const { shift, lines, change: changeShift } = useShift(transcript, { c: connection, id: item.id });
  const [matching, setMatching] = useState(false);

  // Whether to carry on playing once a new stream is ready, after changing the audio or losing the old one.
  const carryOn = useRef(false);
  /** Asks for the stream again after it was given up on. Does nothing while it works. */
  const revive = useRef(() => {});
  const jump = useRef<(to: number) => void>(() => {});
  const match = useRef<((line: number) => void) | null>(null);
  const start = useRef(() => {});
  /** Closes the picture whose text is read. */
  const moved = useRef(() => {});
  /** The sound broke off while somebody only listens. */
  const brokeOff = useRef(() => {});
  const setHeard = useRef<(playing: boolean) => void>(() => {});
  const screen = useMemo(() => screenOf(video), []);
  const listening = useListening();
  const sound = useLockedSound(screen, {
    of: name, listens: listening.on, place: () => (screen.over() ? null : controls.time()) ?? place(), lost: () => brokeOff.current(),
    source: (from) => (loaded.current ? soundOfStream(connection, stream.current, from) : null),
    setPlaying: (now) => { setHeard.current(now); if (now) inPlaylist?.onOver(null); }, resume: () => start.current(),
    next: () => inPlaylist?.nextSound() ?? null, ended: () => inPlaylist?.onOver(name) ?? false,
  });
  const [recover] = useState(() => recovery());
  const controls = useMemo(() => {
    const play = () => {
      moved.current();
      recover.here();
      const alone = sound.takes();
      if (alone && (loaded.current || sound.element())) return sound.play();
      sound.unlock();
      carryOn.current = !loaded.current;
      // Asked even before it has loaded, because a phone only allows sound that starts from a tap.
      if (!alone) void video.current?.play().catch(() => {});
      revive.current();
    };
    start.current = play;
    /** Moves without starting or stopping it. */
    const go = (to: number) => {
      moved.current();
      jump.current(to);
      if (sound.element()) sound.seek(to);
      else if (video.current && loaded.current) video.current.currentTime = to;
    };
    return {
      go,
      seek: (to: number, line?: number) => {
        if (match.current && line !== undefined) return match.current(line);
        go(to);
        play();
      },
      play,
      pause: () => { carryOn.current = false; sound.pause(); video.current?.pause(); },
      wanted: () => { const el = video.current; return carryOn.current || (sound.wanted() ?? (el ? !el.paused && !el.ended : false)); },
      time: () => sound.time() ?? (loaded.current ? video.current.currentTime : null),
    };
  }, [sound, recover]);
  /** What the video itself says, which can be shorter than what the server said. */
  const length = () => { const { duration } = video.current; return Number.isFinite(duration) && duration > 0 ? duration : (item.seconds ?? 0); };
  const progress = () => {
    const alone = sound.time(), { readyState, currentTime } = video.current;
    if (alone === null && !(loaded.current && readyState)) return null;
    return { position: alone ?? currentTime, length: length() };
  };
  const view = useViewing({
    id, href, startAt, fromStart: inPlaylist?.fromStart, elsewhere: { position: item.position, at: viewing.playedAt ?? 0 }, tracked: track.counted, audio: track.id, quality: chosenQuality.own, pickedAt: chosenQuality.pickedAt, controls, keepsPlace: true,
    clock: progress,
    describe: () => ({ connection, item: item.id, audio: track.id, stream: stream.current, subtitles: subtitlesOn(transcript, transcriptError) }),
  });
  const { playing, setPlaying, seconds, position, move, place, restart } = view;
  jump.current = move;
  setHeard.current = setPlaying;
  // Tapping a line while matching says "this is being spoken now", and moves every line by the difference.
  match.current = matching ? (line) => { changeShift((controls.time() ?? place()) - transcript!.lines[line]!.start); setMatching(false); } : null;

  // Put in by hand, because in a playlist it stays for the next video: iOS lets it start by itself after one tap long ago.
  useLayoutEffect(() => {
    const el = element, heard = new AbortController();
    const says = (event: string, playing: boolean, over?: string | null) => el.addEventListener(event, () => { if (event === "playing" && !sound.started()) return; setHeard.current(playing); if (over !== undefined) around.current?.onOver(over); }, { signal: heard.signal });
    says("playing", true, null);
    for (const event of ["pause", "waiting", "emptied"]) says(event, false);
    says("ended", false, name);
    el.playsInline = true;
    el.preload = "metadata";
    el.poster = `/api/media/${connection}/image/video/${item.id}?large`;
    // As the sound left it when it took over for the last time.
    el.muted = false;
    holder.current!.replaceChildren(el);
    return () => heard.abort();
  }, [element, connection, item.id, name, sound]);
  useEffect(() => {
    sound.adopt();
    const { starts } = around.current ?? {};
    if (starts?.current !== name) return;
    starts.current = null;
    carryOn.current = !sound.element();
  }, [sound, name]);
  const nearsEnd = useTicking(position, (now) => length() > AHEAD && now > length() - AHEAD);
  const ending = playing && inPlaylist?.follows !== undefined && nearsEnd;
  useEffect(() => { if (ending) around.current?.onEnding(isPhone()); }, [ending, inPlaylist?.next?.item]);

  // iOS writes its own subtitles from the sound when a video's language differs from the phone's, and a stream
  // that names no language gets English ones. The transcript and Zuke's subtitles already show the lines, and
  // Zuke adds no tracks of its own, so any track that turns up is switched off.
  useEffect(() => {
    const tracks = video.current.textTracks;
    const off = () => { for (const t of Array.from(tracks)) if (t.mode !== "disabled") t.mode = "disabled"; };
    off();
    tracks.addEventListener("addtrack", off);
    tracks.addEventListener("change", off);
    return () => { tracks.removeEventListener("addtrack", off); tracks.removeEventListener("change", off); };
  }, []);

  /** Leaves the stream. The next one goes on from the same second, and plays if this one did. */
  const letGo = useCallback(() => { carryOn.current = controls.wanted(); sound.leave(); }, [controls, sound]);
  const startOver = () => { recover.here(); letGo(); };
  const open = useWhere() !== "away", isOpen = useRef(open);
  isOpen.current = open;
  /** Put off until somebody is back at the player. */
  const putOff = useRef<(() => void) | null>(null);
  useEffect(() => {
    const el = video.current;
    const handed = sound.element() && stream.current === "" ? around.current?.handed.current : null;
    const session = handed ?? newSession();
    stream.current = session;
    loaded.current = false;
    let gone = false;
    let hls: Hls | null = null;
    const hevc = !recover.converts() && (el.canPlayType(HEVC) !== "" || (window.MediaSource?.isTypeSupported(HEVC) ?? false));
    const native = playsNatively(), exact = needsExact();
    const path = streamOf(connection, item.id, { stream: session, audio: track.id, hevc, exact, quality });
    let later: ReturnType<typeof setTimeout> | undefined;
    /** A paused video on a page that was left would have the server start a stream for nobody. */
    const isWanted = () => isOpen.current || controls.wanted();
    const again = () => {
      clearTimeout(later);
      if (isWanted()) setRestarts((n) => n + 1);
      else putOff.current = again;
    };
    const drop = () => {
      gone = true;
      letGo();
      loaded.current = false;
      setPlaying(false);
    };
    const fail = (by: Broken = "server") => {
      if (gone) return;
      drop();
      // Asking for the reason has the server start a stream as well, so that waits for somebody too.
      if (recover.failed(by) || !isWanted()) return again();
      // Asked once more, only to hear the reason, which a video element does not give.
      api(path).catch((err: ApiError) => {
        if (stream.current !== session) return;
        const next = recover.heard(err.status);
        if (next.again) later = setTimeout(again, 4000);
        if (next.blamed) setProblem(next.blamed === "browser" ? "This browser could not play the video." : err.message);
      });
    };
    revive.current = () => { if (gone) { recover.forget(); setProblem(null); again(); } };
    // One that came from the video before has nothing but its sound.
    brokeOff.current = () => { if (!gone) return fail(); drop(); again(); };
    const stop = () => { revive.current = brokeOff.current = () => {}; stopStream(connection, item.id, session); };
    // Its sound began right after the video before, with nobody watching. The picture gets a stream of its own once somebody can see it.
    if (handed) gone = true;
    const ready = () => {
      if (gone || loaded.current) return;
      // Read now, because a line may have been tapped since the stream was asked for.
      const to = place();
      if (Math.abs(el.currentTime - to) > 1) el.currentTime = to;
      loaded.current = true;
      if (recover.loads()) carryOn.current = false;
      setProblem(null);
      if (!carryOn.current) return;
      carryOn.current = false;
      if (sound.takes()) sound.play(); else void el.play().catch(() => {});
    };

    /** What went missing of a stream that still has some seconds loaded. Those play first. */
    let lost: "stream" | "connection" | null = null;
    let spot = -1, still = 0, last = Date.now();
    const patience = () => (!loaded.current && !handed ? PATIENCE.starting : el.seeking || sound.element() ? PATIENCE.jumping : PATIENCE.playing);
    // What was asked for while the connection was gone is not asked for again, so little is left to wait for.
    const online = () => { if (!handed) revive.current(); if (still > 2) still = patience() - 3; };
    window.addEventListener("online", online);
    const watch = setInterval(() => {
      const now = Date.now();
      const slept = now - last > ASLEEP;
      last = now;
      const alone = sound.element(), heard = alone ?? el;
      if ((gone && !(handed && alone)) || (alone && !sound.listens())) return;
      if (slept && heard.paused && loaded.current) { drop(); return again(); }
      still = heard.currentTime !== spot || heard.paused || heard.ended || document.visibilityState === "hidden" ? 0 : still + 1;
      spot = heard.currentTime;
      const ahead = secondsAhead(el);
      if (still >= patience()) return alone ? brokeOff.current() : fail(ahead >= 1 ? "browser" : "server");
      if (!lost || el.paused) return;
      // Forgotten once tried, because asking again would cut short a slow answer. Another failure brings it back.
      if (lost === "connection") { lost = null; return hls?.startLoad(); }
      if (ahead < 1) fail();
    }, 1000);
    const stopWatching = () => { clearInterval(watch); clearTimeout(later); window.removeEventListener("online", online); };
    if (handed) return () => { stopWatching(); stop(); };
    el.addEventListener("loadedmetadata", ready);
    const broke = () => { const code = el.error?.code; fail(code === MediaError.MEDIA_ERR_DECODE ? "browser" : code === MediaError.MEDIA_ERR_SRC_NOT_SUPPORTED ? "unclear" : "server"); };
    el.addEventListener("error", broke);
    if (native) {
      if (el.canPlayType(NATIVE)) el.src = `/api/${path}`;
      else setProblem("This browser cannot play streams.");
    } else {
      import("hls.js/light").then(({ default: Light }) => {
        if (gone) return;
        // Always from the start, and `ready` moves on to the place after. hls.js sets its clock by the first
        // piece it reads, and a piece Plex makes after a jump starts at the keyframe before its listed time,
        // which put the transcript seconds ahead for the whole session.
        hls = new Light({ startPosition: -1, maxBufferLength: 40, fragLoadPolicy: { default: { maxTimeToFirstByteMs: 30_000, maxLoadTimeMs: 120_000, timeoutRetry: null, errorRetry: { maxNumRetry: 2, retryDelayMs: 1000, maxRetryDelayMs: 4000 } } } });
        const over = endAtLastPiece(Light, hls, el);
        hls.on(Light.Events.ERROR, (_, data) => {
          if (!data.fatal || over()) return;
          const unplayable = data.type !== Light.ErrorTypes.NETWORK_ERROR;
          if (!loaded.current || unplayable) return fail(unplayable ? "browser" : "server");
          lost = data.response?.code === 404 ? "stream" : "connection";
        });
        hls.on(Light.Events.FRAG_LOADED, () => { lost = null; });
        hls.loadSource(`/api/${path}`);
        hls.attachMedia(el);
      }, () => setProblem("The player could not be loaded. Reload the page."));
    }
    return () => {
      gone = true;
      loaded.current = false;
      stopWatching();
      putOff.current = null;
      el.removeEventListener("loadedmetadata", ready);
      el.removeEventListener("error", broke);
      hls?.destroy();
      el.removeAttribute("src");
      el.load();
      stop();
    };
  }, [connection, item.id, track.id, quality, restarts, place, setPlaying, sound, recover, controls, letGo]);

  useNowPlaying(open, { title: item.title, artist: item.series ?? "", picture: `/api/media/${connection}/image/video/${item.id}?large`, playing }, { play: controls.play, pause: controls.pause, to: controls.go, clock: progress, rate: sound.rate, ...stepsWith(sound, inPlaylist) });
  const hiddenAt = useRef(0);
  useEffect(() => {
    if (!open) { hiddenAt.current = Date.now(); return; }
    putOff.current?.();
    // Nobody kept the stream alive for this long, so what is left of it would stop after a few seconds.
    if (hiddenAt.current && Date.now() - hiddenAt.current > KEEP_HIDDEN) { startOver(); setRestarts((n) => n + 1); }
  }, [open]);

  const [elsewhere, setElsewhere] = useState(false);
  useEffect(() => {
    const el = video.current;
    let closing: ReturnType<typeof setTimeout> | undefined;
    const stop = onSystemWindow(el, (inside) => {
      setElsewhere(inside);
      clearTimeout(closing);
      // Closing that window pauses the video a moment later. Nobody asked for it in the corner then.
      if (!inside) closing = setTimeout(() => { if (inCorner() && !controls.wanted()) closeCorner(); }, 300);
    });
    return () => { stop(); clearTimeout(closing); if (inSystemWindow(el)) toggleSystemWindow(el); };
  }, [controls]);

  useEffect(() => {
    setTranscript(undefined);
    setTranscriptError(null);
    let gone = false;
    api<{ transcript: Transcript | null }>(`transcript?c=${connection}&id=${item.id}&language=${language}`).then((r) => { if (!gone) setTranscript(r.transcript); }, (err: Error) => { if (!gone) { setTranscript(null); setTranscriptError(err.message); } });
    return () => { gone = true; };
  }, [connection, item.id, language]);

  const fullTitle = item.series ? `${item.series} ${item.title}` : item.title;
  const citeAt = useCallback((seconds: number) => ({ title: fullTitle, url: `${location.origin}${addressOf(name)}&t=${Math.floor(seconds)}`, image_url: null }), [name, fullTitle]);
  const cite = useCallback((line: Line) => citeAt(line.start), [citeAt]);
  const take = () => {
    const el = video.current;
    if (el.readyState < el.HAVE_CURRENT_DATA || !el.videoWidth) return null;
    controls.pause();
    return copyOf(el, el.videoWidth, el.videoHeight);
  };
  const heard = useMemo(() => ({ connection, item: item.id, audio: track.id }), [connection, item.id, track.id]);
  const episode = (to: LibraryItem | null) => to && { title: to.title, go: addressOf(mediaItem(connection, to.id))! };
  const begun = useTicking(seconds, (now) => now > 0);
  const resumesAt = useTicking(position, (now) => (!playing && now > 5 ? clock(now) : null));

  return (
    <Reader
      video={<div className="screen-video" ref={holder} />}
      overlay={
        <PlayerControls
          video={video} controls={controls} playing={playing} position={position} length={item.seconds ?? 0} chapters={chapters}
          quality={chosenQuality}
          autoplay={inPlaylist?.autoplay}
        />
      }
      listening={listening.on && <ListenPlayer item={name} sound={sound} controls={controls} playing={playing} position={position} length={length} chapters={chapters} />}
      about={
        <AboutVideo
          title={item.title} name={fullTitle} back={<Back href={inPlaylist?.back ?? (item.show ? addressOf(showItem(connection, item.show))! : "/watch")} />}
          problem={problem && <Notice tone="error">{problem} <button type="button" className="link" onClick={controls.play}>Try{"\u00a0"}again</button></Notice>}
          by={
            audio.length > 1 ? (
              <span className="plain-select"><select aria-label="Audio" value={chosen} onChange={(e) => { startOver(); restart(); setChosen(Number(e.target.value)); }}>
                {audio.map((a, i) => <option key={a.id} value={i}>{a.label}</option>)}
              </select></span>
            ) : <span className="one-line">{item.series ?? (item.seconds ? duration(item.seconds) : "")}</span>
          }
          status={<ViewingStatus viewing={view} title={track.reason} uncounted={track.counted ? null : "Not counted"} waiting={resumesAt && !begun ? `Continues at\u00a0${resumesAt}` : "Logs after\u00a030s"} />}
        />
      }
      steps={inPlaylist?.steps ?? <Steps previous={episode(viewing.previous)} next={episode(viewing.next)} />} listen={isPhone() ? { on: listening.on, ready: true, turn: turnWith(listening, sound, controls) } : null}
      lines={transcript === undefined ? undefined : lines}
      missing={(open) => <>{transcriptError ?? `This has no ${languageName(language)} subtitles.`} <button type="button" className="link" onClick={open}>Add{"\u00a0"}some</button></>}
      pictures={language === "ja" && !listening.on ? { of: `${name}/${track.id}`, take, cite: citeAt, moved } : undefined}
      words={language === "ja" ? `c=${connection}&id=${item.id}` : undefined}
      options={<>
        {listening.on && inPlaylist && <AutoplayRow {...inPlaylist.autoplay} first={!lines} />}
        <SubtitleOptions connection={connection} item={item.id} language={language} transcript={transcript ?? null} shift={shift} matching={matching} onShift={changeShift} onMatch={setMatching} onChange={changeTranscript} />
      </>}
      onOptionsClose={() => setMatching(false)}
      language={language} position={position} playing={playing} controls={controls} cite={cite} heard={heard} corner={{ title: fullTitle, href, elsewhere }}
      onReading={inPlaylist?.onReading} keep={{ item: name, title: item.title, by: item.series, seconds: item.seconds, kept }}
    />
  );
}
