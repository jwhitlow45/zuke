"use client";

import type Hls from "hls.js";
import Link from "next/link";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { clock, duration } from "@/lib/format";
import { addressOf, mediaItem, pictureOf, showItem } from "@/lib/items";
import { languageName } from "@/lib/languages";
import type { Shelf, Viewing } from "@/lib/media";
import type { LibraryItem } from "@/lib/sources/types";
import { C } from "@/lib/theme";
import type { Line, Transcript } from "@/lib/transcripts";
import { AboutVideo } from "../AboutVideo";
import { api, beacon, type ApiError } from "../api";
import { Back } from "../Back";
import { TabStrip } from "../Choice";
import { Decoration } from "../Decoration";
import { Filling, Quiet, Soon } from "../Lively";
import { placeIn } from "../places";
import { Share, useShares } from "../shares";
import { PlayerControls } from "../PlayerControls";
import { Reader } from "../Reader";
import { SaveTool } from "../SaveTool";
import { SubtitleOptions } from "../SubtitleOptions";
import { useTicking } from "../ticking";
import { Steps } from "../Tools";
import { Card, Notice } from "../ui";
import { closeCorner, inCorner, useWhere } from "../Stage";
import { endAtLastPiece } from "../streamEnd";
import { useShift } from "../Timing";
import { inSystemWindow, onSystemWindow, toggleSystemWindow } from "../systemWindow";
import { elementFor, isApple, isPhone, screenOf, useLockedSound, useNowPlaying } from "../useLockedSound";
import { KEEP_HIDDEN, newSession, subtitlesOn, useViewing } from "../useViewing";
import { ViewingStatus } from "../ViewingStatus";
import type { InPlaylist } from "./Playing";

/** Videos from Plex, Jellyfin, and Emby: finding one, and playing it. */

/** Its name, as in lib/items.ts. */
export const nameOf = (connection: string, item: LibraryItem) => (item.kind === "show" ? showItem : mediaItem)(connection, item.id);
const link = (connection: string, item: LibraryItem) => addressOf(nameOf(connection, item))!;

function Picture({ connection, item, known }: { connection: string; item: LibraryItem; known?: number }) {
  const share = item.seconds && !item.watched ? Math.min(1, item.position / item.seconds) : 0;
  return (
    <span className="picture">
      <Decoration src={pictureOf(nameOf(connection, item))!} width={320} height={180} />
      {share > 0 && <span className="picture-place" style={{ width: `${Math.max(4, share * 100)}%` }} />}
      <Share of={known} />
    </span>
  );
}

export function Tile({ connection, item, known, line }: { connection: string; item: LibraryItem; known?: number; /** Under the title, in place of what it usually says there. */ line?: string }) {
  return (
    <Link href={link(connection, item)} prefetch={false} className="row-link">
      <Picture connection={connection} item={item} known={known} />
      <span className="clamp" style={{ fontSize: 14, fontWeight: 600, lineHeight: 1.35, marginTop: 6 }}>{item.series ?? item.title}</span>
      <span className="one-line" style={{ display: "block", fontSize: 13, color: C.muted }}>{line ?? (item.series ? item.title : item.kind === "show" ? "Series" : item.seconds ? duration(item.seconds) : "")}</span>
    </Link>
  );
}

/**
 * For the list under a video that is pulled down, to hand what it shows to the
 * page that takes its place. Gone with the last list, so whoever comes back to
 * the Library page later sees what is there then.
 */
let onScreen: Shelf[] | null = null;
let lists = 0;

/**
 * How much room the shelves took on this device, so the animation takes as much
 * until they are here and nothing on the page moves. Only sizes are kept, and
 * none of what is on the shelves.
 */
const ROOM = "zuke-shelves-room";
type Room = { width: number; cards: number[] };
const never = () => () => {};
function useRoom(): (number | undefined)[] {
  // One shelf until a device knows better, as nearly everybody has one server.
  const kept = JSON.parse(useSyncExternalStore(never, () => localStorage.getItem(ROOM), () => null) ?? "null") as Room | null;
  if (!kept) return [undefined];
  return kept.width === innerWidth ? kept.cards : kept.cards.map(() => undefined);
}

/** Less than a card with the drawing under its title. One that had no tiles last time was no taller than a line. */
const TOO_LOW = 130;
/** A row of tiles that is not here yet. As tall as one without a height of its own. */
export function Coming({ title, height, drawing = true }: { title: string; height?: number; drawing?: boolean }) {
  return (
    <Card title={title} style={{ height }}>
      <div className="coming">
        <ul className="tiles row"><li /></ul>
        {drawing && (height ?? TOO_LOW) >= TOO_LOW && <Soon><Filling size={56} /></Soon>}
      </div>
    </Card>
  );
}

/** The shelves before anything is on them. */
const ShelvesComing = () => useRoom().map((height, i) => <Coming key={i} title="Continue watching" height={height} drawing={i === 0} />);

/** What is on the person's servers: what they are in the middle of, or what matches a search. */
export function Shelves({ search, several }: { search: string; several: boolean }) {
  const [shelves, setShelves] = useState<Shelf[] | null>(search ? null : onScreen);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let gone = false;
    setShelves(search ? null : onScreen);
    setError(null);
    api<{ shelves: Shelf[] }>(`library?q=${encodeURIComponent(search)}`).then((r) => { if (gone) return; setShelves(r.shelves); if (!search) onScreen = r.shelves; }, (err: Error) => { if (!gone) setError(err.message); });
    return () => { gone = true; };
  }, [search]);
  useEffect(() => {
    lists++;
    return () => { if (--lists === 0) onScreen = null; };
  }, []);
  const list = useRef(new Map<string, HTMLElement>());
  useLayoutEffect(() => {
    if (search || !shelves || shelves.some((s) => s.error)) return;
    const cards = shelves.flatMap((s) => list.current.get(s.id)?.parentElement?.offsetHeight ?? []);
    localStorage.setItem(ROOM, JSON.stringify({ width: innerWidth, cards } satisfies Room));
  }, [search, shelves]);
  const videos = (shelves ?? []).flatMap((s) => s.items.filter((i) => i.kind === "video").map((i) => nameOf(s.id, i)));
  const shares = useShares(videos, search ? [] : videos);
  if (error) return <Notice tone="error">{error}</Notice>;
  if (!shelves) return search ? <Soon><Filling label="Searching" size={56} /></Soon> : <ShelvesComing />;
  const working = shelves.filter((s) => !s.error);
  const found = working.filter((s) => s.items.length > 0);
  // Servers on one machine tend to be down together, for one reason.
  const down = Map.groupBy(shelves.filter((s) => s.error), (s) => s.error!);
  return (
    <>
      {found.map((s) => (
        <Card key={s.id} title={search ? (several ? s.name : undefined) : "Continue watching"} aside={!search && several && <span style={{ fontSize: 13, color: C.muted }}>{s.name}</span>}>
          <ul ref={(el) => { if (!el) return; list.current.set(s.id, el); return () => { list.current.delete(s.id); }; }} className={search ? "tiles" : "tiles scroll-x row"}>
            {s.items.map((i) => <li key={i.id}><Tile connection={s.id} item={i} known={shares.get(nameOf(s.id, i))} /></li>)}
          </ul>
        </Card>
      ))}
      {search && working.length > 0 && found.length === 0 && <Card><Quiet>Nothing matches {`"${search}"`}.</Quiet></Card>}
      {down.size > 0 && <Notice tone="error">{[...down].map(([why, servers]) => <span key={why} style={{ display: "block" }}>{servers.map((s) => s.name).join(" and ")}: {why}</span>)}</Notice>}
    </>
  );
}

function Row({ connection, item, known }: { connection: string; item: LibraryItem; known?: number }) {
  return (
    <Link href={link(connection, item)} prefetch={false} className="row-link tap-row episode">
      <Picture connection={connection} item={item} known={known} />
      {/* The season is named above the list already. */}
      <span className="clamp" style={{ fontWeight: 600, lineHeight: 1.35 }}>{item.title.replace(/^S\d+E0*(\d+) /, "$1. ")}</span>
      <span style={{ fontSize: 13, color: item.watched ? C.good : C.muted, whiteSpace: "nowrap" }}>{item.watched ? "Watched" : item.position > 0 && item.seconds ? `${duration(item.seconds - item.position)}\u00a0left` : item.seconds ? duration(item.seconds) : null}</span>
    </Link>
  );
}

/** How many episodes ahead have their words counted. */
const SOON = 3;

export function Episodes({ connection, show, items, kept }: { connection: string; show: string; items: LibraryItem[]; kept: boolean }) {
  const seasons = [...new Set(items.map((i) => i.season))];
  const next = items.find((i) => i.position > 0 && !i.watched) ?? items[items.findLastIndex((i) => i.watched) + 1] ?? items[0];
  const [season, setSeason] = useState(next?.season ?? seasons[0]);
  const from = items.indexOf(next!);
  const shares = useShares(items.map((i) => nameOf(connection, i)), items.slice(from, from + SOON).map((i) => nameOf(connection, i)));
  const known = (i: LibraryItem) => shares.get(nameOf(connection, i));
  if (items.length === 0) return <Card><Quiet>There are no episodes here.</Quiet></Card>;
  return (
    <>
      <div style={{ display: "flex", alignItems: "center", marginBottom: 10 }}>
        <Back href="/watch" />
        <h1 className="clamp" style={{ fontSize: 22, overflowWrap: "anywhere", flex: 1 }}>{items[0]!.series}</h1>
        <SaveTool item={showItem(connection, show)} title={items[0]!.series ?? items[0]!.title} by="Series" kept={kept} />
      </div>
      <div className="columns">
        {next && next !== items[0] && <Card title="Up next"><ul className="episodes"><li><Row connection={connection} item={next} known={known(next)} /></li></ul></Card>}
        <Card>
          {seasons.length > 1 && (
            <TabStrip label="Season" tabs={seasons.map((s) => ({ id: s ?? "", label: s ?? "Other" }))} current={season ?? ""} onSelect={(id) => setSeason(seasons.find((s) => (s ?? "") === id) ?? null)} style={{ marginTop: -6, marginBottom: 8 }} />
          )}
          <ul className="episodes">{items.filter((i) => i.season === season).map((i) => <li key={i.id}><Row connection={connection} item={i} known={known(i)} /></li>)}</ul>
        </Card>
      </div>
    </>
  );
}

const HEVC = 'video/mp4; codecs="hvc1.1.6.L120.90"';
const NATIVE = "application/vnd.apple.mpegurl";

/** Seconds without any movement before a stream that should be playing is given up on. A server needs a while to start one, or to jump. */
const PATIENCE = { playing: 10, jumping: 30, starting: 60 };
/** Longer without a word from this page, and a server drops the stream. */
const ASLEEP = 2 * 60_000;
/** Seconds before the end at which the next video of a playlist is got ready. */
const AHEAD = 60;

/** Safari plays these streams better by itself: only then do its full screen, picture in picture, and lock screen buttons work. `exact` is for that, and for the sound on a locked phone. */
export const streamOf = (connection: string, item: string, { stream, audio, hevc, exact }: { stream: string; audio: string; hevc: boolean; exact: boolean }) =>
  `media/${connection}/play/${encodeURIComponent(item)}?${new URLSearchParams({ stream, audio, hevc: hevc ? "1" : "0", exact: exact ? "1" : "0" })}`;
/** The sound of a stream that was asked for already. Apple's players take the piece with its picture, which they may have loaded, and leave that out. */
export const soundOfStream = (connection: string, stream: string, from: number) => `/api/media/${connection}/join?${new URLSearchParams({ stream, from: String(from), ...(isApple() ? {} : { only: "sound" }) })}`;
/** Tells the server to stop converting, which it would otherwise keep doing for minutes. */
export const stopStream = (connection: string, item: string, stream: string) => beacon("watch", { connection, item, stream, session: stream, started: Date.now(), seconds: 0, state: "stopped" });
/** The audio it was last watched with, on this device or on the server. */
export function audioOf(connection: string, { item, audio, chosen }: Viewing): number {
  const kept = audio.findIndex((a) => a.id === placeIn(`${connection}:${item.id}`)?.audio);
  return kept >= 0 ? kept : chosen;
}

export function LibraryWatch({ connection, viewing, kept, startAt, inPlaylist }: { connection: string; viewing: Viewing; kept: boolean; startAt: number; inPlaylist?: InPlaylist }) {
  const { item, audio } = viewing;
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
  const [restarts, setRestarts] = useState(0);

  const { shift, lines, change: changeShift } = useShift(transcript, { c: connection, id: item.id });
  const [matching, setMatching] = useState(false);

  // Whether to carry on playing once a new stream is ready, after changing the audio or losing the old one.
  const carryOn = useRef(false);
  /** Asks for the stream again after it was given up on. Does nothing while it works. */
  const revive = useRef(() => {});
  const jump = useRef<(to: number) => void>(() => {});
  const match = useRef<((line: number) => void) | null>(null);
  const start = useRef(() => {});
  const setHeard = useRef<(playing: boolean) => void>(() => {});
  const screen = useMemo(() => screenOf(video), []);
  const sound = useLockedSound(screen, {
    source: (from) => (loaded.current ? soundOfStream(connection, stream.current, from) : null),
    setPlaying: (now) => setHeard.current(now), resume: () => start.current(),
    next: () => inPlaylist?.nextSound() ?? null, ended: inPlaylist && (() => inPlaylist.onOver(name)),
  });
  const controls = useMemo(() => {
    const play = () => {
      if (sound.takes()) return sound.play();
      sound.unlock();
      carryOn.current = !loaded.current;
      // Asked even before it has loaded, because a phone only allows sound that starts from a tap.
      void video.current?.play().catch(() => {});
      revive.current();
    };
    start.current = play;
    /** Moves without starting or stopping it. */
    const go = (to: number) => {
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
      wanted: () => { const el = sound.element() ?? video.current; return carryOn.current || (el ? !el.paused && !el.ended : false); },
      time: () => sound.time() ?? (loaded.current ? video.current.currentTime : null),
    };
  }, [sound]);
  /** What the video itself says, which can be shorter than what the server said. */
  const length = () => { const { duration } = video.current; return Number.isFinite(duration) && duration > 0 ? duration : (item.seconds ?? 0); };
  const view = useViewing({
    id, href, startAt, fromStart: inPlaylist?.fromStart, elsewhere: { position: item.position, at: viewing.playedAt ?? 0 }, tracked: track.counted, audio: track.id, controls, keepsPlace: true,
    clock: () => {
      const alone = sound.time(), { readyState, currentTime } = video.current;
      if (alone === null && !(loaded.current && readyState)) return null;
      return { position: alone ?? currentTime, length: length() };
    },
    describe: () => ({ connection, item: item.id, audio: track.id, stream: stream.current, subtitles: subtitlesOn(transcript, transcriptError) }),
  });
  const { playing, setPlaying, seconds, position, move, place, restart } = view;
  jump.current = move;
  setHeard.current = setPlaying;
  // Tapping a line while matching says "this is being spoken now", and moves every line by the difference.
  match.current = matching ? (line) => { changeShift(video.current.currentTime - transcript!.lines[line]!.start); setMatching(false); } : null;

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
  const ending = playing && inPlaylist?.next !== undefined && nearsEnd;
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

  const failures = useRef<number[]>([]);
  useEffect(() => {
    const el = video.current;
    const handed = sound.element() && stream.current === "" ? around.current?.handed.current : null;
    const session = handed ?? newSession();
    stream.current = session;
    loaded.current = false;
    let gone = false;
    let hls: Hls | null = null;
    // A video this browser said it could play and then could not is converted instead.
    const hevc = failures.current.length === 0 && (el.canPlayType(HEVC) !== "" || (window.MediaSource?.isTypeSupported(HEVC) ?? false));
    const native = isApple() || !window.MediaSource;
    // The sound for a locked phone starts in the middle of the stream, and has to know exactly where that is.
    const exact = native || isPhone();
    const path = streamOf(connection, item.id, { stream: session, audio: track.id, hevc, exact });
    let later: ReturnType<typeof setTimeout> | undefined;
    const again = () => { clearTimeout(later); setRestarts((n) => n + 1); };
    /** Leaves this stream. The next one continues from the same place. */
    const drop = () => {
      gone = true;
      carryOn.current ||= !el.paused && !el.ended;
      loaded.current = false;
      setPlaying(false);
    };
    const fail = () => {
      if (gone) return;
      drop();
      const now = Date.now();
      failures.current = [...failures.current.filter((t) => now - t < 60_000), now];
      // Servers drop a stream that was paused for long, so a fresh one is the usual cure.
      if (failures.current.length <= 2) return again();
      // Asked once more, only to hear the reason, which a video element does not give.
      api(path).catch((err: ApiError) => {
        if (stream.current !== session) return;
        const playable = err.status === 200;
        const lost = err.status === undefined;
        // It may have come back just now, so one that answers gets another chance before the browser is blamed.
        if (lost || (playable && failures.current.length < 5)) later = setTimeout(again, 4000);
        if (!playable || failures.current.length >= 5) setProblem(playable ? "This browser could not play the video." : err.message);
      });
    };
    revive.current = () => { if (gone) { failures.current = []; setProblem(null); again(); } };
    const stop = () => { revive.current = () => {}; stopStream(connection, item.id, session); };
    // Its sound went on from the video before while the phone was locked. The picture gets a stream of its own once somebody can see it.
    if (handed) { gone = true; return stop; }
    const ready = () => {
      if (gone || loaded.current) return;
      // Read now, because a line may have been tapped since the stream was asked for.
      const to = place();
      if (Math.abs(el.currentTime - to) > 1) el.currentTime = to;
      loaded.current = true;
      setProblem(null);
      if (carryOn.current) { carryOn.current = false; void el.play().catch(() => {}); }
    };

    /** What went missing of a stream that still has some seconds loaded. Those play first. */
    let lost: "stream" | "connection" | null = null;
    let spot = -1, still = 0, last = Date.now();
    const patience = () => (!loaded.current ? PATIENCE.starting : el.seeking ? PATIENCE.jumping : PATIENCE.playing);
    // What was asked for while the connection was gone is not asked for again, so little is left to wait for.
    const online = () => { revive.current(); if (still > 2) still = patience() - 3; };
    window.addEventListener("online", online);
    const watch = setInterval(() => {
      const now = Date.now();
      const slept = now - last > ASLEEP;
      last = now;
      if (gone || sound.element()) return;
      if (slept && el.paused && loaded.current) { drop(); return again(); }
      still = el.currentTime !== spot || el.paused || el.ended || document.visibilityState === "hidden" ? 0 : still + 1;
      spot = el.currentTime;
      if (still >= patience()) return fail();
      if (!lost || el.paused) return;
      // Forgotten once tried, because asking again would cut short a slow answer. Another failure brings it back.
      if (lost === "connection") { lost = null; return hls?.startLoad(); }
      const ahead = el.buffered.length ? el.buffered.end(el.buffered.length - 1) - el.currentTime : 0;
      if (ahead < 1) fail();
    }, 1000);
    el.addEventListener("loadedmetadata", ready);
    el.addEventListener("error", fail);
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
          if (!loaded.current || data.type !== Light.ErrorTypes.NETWORK_ERROR) return fail();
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
      clearInterval(watch);
      clearTimeout(later);
      window.removeEventListener("online", online);
      el.removeEventListener("loadedmetadata", ready);
      el.removeEventListener("error", fail);
      hls?.destroy();
      el.removeAttribute("src");
      el.load();
      stop();
    };
  }, [connection, item.id, track.id, restarts, place, setPlaying, sound]);

  // Nobody kept the stream alive for this long, so what is left of it would stop after a few seconds.
  const open = useWhere() !== "away";
  useNowPlaying(open, { title: item.title, artist: item.series ?? "", picture: `/api/media/${connection}/image/video/${item.id}?large` }, { play: controls.play, pause: controls.pause, to: controls.go, time: controls.time });
  const hiddenAt = useRef(0);
  useEffect(() => {
    if (!open) hiddenAt.current = Date.now();
    else if (hiddenAt.current && Date.now() - hiddenAt.current > KEEP_HIDDEN) { carryOn.current ||= !video.current.paused; setRestarts((n) => n + 1); }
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
  const cite = useCallback((line: Line) => ({ title: fullTitle, url: `${location.origin}${addressOf(name)}&t=${Math.floor(line.start)}`, image_url: null }), [name, fullTitle]);
  const heard = useMemo(() => ({ connection, item: item.id, audio: track.id }), [connection, item.id, track.id]);
  const episode = (to: LibraryItem | null) => to && { title: to.title, go: link(connection, to) };
  const steps = inPlaylist
    ? <Steps place={inPlaylist.place} previous={inPlaylist.previous && { title: inPlaylist.previous.title, go: inPlaylist.onPrevious }} next={inPlaylist.next && { title: inPlaylist.next.title, go: inPlaylist.onNext }} />
    : <Steps previous={episode(viewing.previous)} next={episode(viewing.next)} />;
  const begun = useTicking(seconds, (now) => now > 0);
  const resumesAt = useTicking(position, (now) => (!playing && now > 5 ? clock(now) : null));

  return (
    <Reader
      video={<div className="screen-video" ref={holder} />}
      overlay={
        <PlayerControls
          video={video} controls={controls} playing={playing} position={position} length={item.seconds ?? 0}
          onSeek={controls.go}
        />
      }
      about={
        <AboutVideo
          title={item.title} name={fullTitle} back={<Back href={inPlaylist?.back ?? (item.show ? addressOf(showItem(connection, item.show))! : "/watch")} />}
          problem={problem && <Notice tone="error">{problem} <button type="button" className="link" onClick={controls.play}>Try{"\u00a0"}again</button></Notice>}
          by={
            audio.length > 1 ? (
              <span className="plain-select"><select aria-label="Audio" value={chosen} onChange={(e) => { carryOn.current ||= playing; restart(); setChosen(Number(e.target.value)); }}>
                {audio.map((a, i) => <option key={a.id} value={i}>{a.label}</option>)}
              </select></span>
            ) : <span className="one-line">{item.series ?? (item.seconds ? duration(item.seconds) : "")}</span>
          }
          steps={steps}
          status={<ViewingStatus viewing={view} title={track.reason} uncounted={track.counted ? null : "Not counted"} waiting={resumesAt && !begun ? `Continues at\u00a0${resumesAt}` : "Logs after\u00a030s"} />}
        />
      }
      lines={transcript === undefined ? undefined : lines}
      missing={(open) => <>{transcriptError ?? `This has no ${languageName(language)} subtitles.`} <button type="button" className="link" onClick={open}>Add{"\u00a0"}some</button></>}
      words={language === "ja" ? `c=${connection}&id=${item.id}` : undefined}
      options={<SubtitleOptions connection={connection} item={item.id} language={language} transcript={transcript ?? null} shift={shift} matching={matching} onShift={changeShift} onMatch={setMatching} onChange={(t) => { setTranscript(t); setTranscriptError(null); }} />}
      onOptionsClose={() => setMatching(false)}
      language={language} position={position} playing={playing} controls={controls} cite={cite} heard={heard} corner={{ title: fullTitle, href, elsewhere }}
      onReading={inPlaylist?.onReading} keep={{ item: name, title: item.title, by: item.series, seconds: item.seconds, kept }}
    />
  );
}
