"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { BookTile } from "@/lib/books";
import type { Playable } from "@/lib/player";
import type { OpenPlaylist, Saved } from "@/lib/saved";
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
import { SaveTool } from "../SaveTool";
import { say } from "../say";
import { Share, useShares } from "../shares";
import { FullScreenButton } from "../Screen";
import { clearStage, inCorner, useInCorner, useWhere } from "../Stage";
import { useShift } from "../Timing";
import { ICON } from "../Icon";
import { Action } from "../Tools";
import { Card, Notice, PageTitle } from "../ui";
import { useAction } from "../useAction";
import { choose, forgetChoice, isChosen, usePlaylist } from "../usePlaylist";
import { isPhone, useLockedSound, useNowPlaying, type Screen } from "../useLockedSound";
import { useViewing } from "../useViewing";
import { ViewingStatus } from "../ViewingStatus";
import { Books } from "./Books";
import { Shelves } from "./Library";
import { SavedShelf } from "./Saved";
import { SongPlaying } from "./Song";

/** The part of YouTube's player API used here. The player exists before the rest of its methods do. */
type Player = { destroy(): void } & Partial<{ getCurrentTime(): number; getDuration(): number; getPlayerState(): number; seekTo(seconds: number, allowAhead: boolean): void; playVideo(): void; pauseVideo(): void; isMuted(): boolean; getPlaybackRate(): number; loadVideoById(video: { videoId: string; startSeconds: number }): void; cueVideoById(video: { videoId: string; startSeconds: number }): void }>;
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

/** From the owner of a video, who took it down or does not let it play on other sites. */
const WITHHELD = [100, 101, 150];
/** Seconds before the end at which the next video of a playlist is asked about, so that its transcript is there when it starts. */
const AHEAD = 60;

type PlaylistVideo = OpenPlaylist["list"]["videos"][number];
/** `guessed` until the server has said more than what the playlist does. */
type Playing = Playable & { guessed?: boolean };

/**
 * The video that plays. In a playlist it goes on to the next one in place: a
 * phone lets a player start by itself only when somebody has started that same
 * player before, so everything around the video stays, and the player too.
 */
function usePlaying(opened: Playable, list: string | null) {
  const onPage = useWhere() === "page";
  const [video, setVideo] = useState<Playing>(opened);
  /** Those that are over with, which a page somebody goes back to may still ask for. */
  const passed = useRef(new Set<string>());
  const [asked, setAsked] = useState(opened);
  if (asked !== opened) {
    setAsked(opened);
    if (opened.id === video.id || !passed.current.has(opened.id) || isChosen(opened.id)) setVideo(opened);
  }
  useEffect(() => forgetChoice(), [opened]);

  const videos = usePlaylist(list).found?.list.videos;
  const at = videos?.findIndex((v) => v.id === video.id) ?? -1;
  const next = at < 0 ? undefined : videos![at + 1];

  const known = useRef(new Map<string, Playable>());
  const about = useCallback(async (id: string) => {
    const before = known.current.get(id);
    if (before) return before;
    const { video: found } = await api<{ video: Playable | null }>(`youtube/${id}/about`);
    if (found) known.current.set(id, found);
    return found;
  }, []);
  const go = useCallback((to: PlaylistVideo) => {
    passed.current.add(video.id);
    passed.current.delete(to.id);
    const found = known.current.get(to.id);
    say(to.title);
    if (found) return setVideo(found);
    // The one before is the best guess at what else is in the same playlist.
    setVideo({ ...video, id: to.id, title: to.title, channel: to.channel ?? "", seconds: to.seconds ?? 0, saved: false, guessed: true });
    const settle = (known: Playable | null) => setVideo((now) => (now.id !== to.id ? now : known ?? { ...now, guessed: false }));
    about(to.id).then(settle, () => settle(null));
  }, [video, about]);

  const href = `/watch?v=${video.id}${list ? `&list=${list}` : ""}`;
  const router = useRouter();
  const latest = useRef({ onPage, opened: opened.id, now: video.id, href });
  latest.current = { onPage, opened: opened.id, now: video.id, href };
  // For a reload, and for coming back from another page.
  useEffect(() => {
    if (!latest.current.onPage || video.id === latest.current.opened) return;
    history.replaceState(null, "", latest.current.href);
    document.title = `${video.title} \u00b7 Zuke`;
  }, [video.id, video.title]);
  // It went on while another page was open, and this one was gone back to. Next is getting the page anew then, and would
  // load all of it from scratch, player and all, if the address changed without its knowledge.
  useEffect(() => {
    if (onPage && opened.id !== latest.current.now) router.replace(latest.current.href, { scroll: false });
  }, [onPage, opened, router]);
  return { video, next, go, about, href };
}

/** `list` is the playlist it was opened from. */
export function Watch({ video: opened, list = null, startAt: openedAt, background }: { video: Playable; list?: string | null; startAt: number; background: boolean }) {
  const { video, next, go, about, href } = usePlaying(opened, list);
  const { id: videoId, title, channel, language, music, tracked } = video;
  const startAt = videoId === opened.id ? openedAt : 0;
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

  /** The videos whose sound the server has, for a phone that locks. */
  const [sounds, setSounds] = useState<string[]>([]);
  const ready = sounds.includes(videoId);
  const [asked, setAsked] = useState({ video: videoId, times: 0 });
  const times = asked.video === videoId ? asked.times : 0;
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
    go: (to) => {
      landing.current = { to, until: Date.now() + 5_000 };
      // The sound went on to another video while the phone was locked.
      if (told.current !== wanted.current) player.current?.cueVideoById?.({ videoId: told.current = wanted.current, startSeconds: to });
      else player.current?.seekTo?.(to, true);
      jump.current(to);
    },
    onStop: (then) => { stops.current = then; return () => { stops.current = () => {}; }; },
  }), []);
  const soundOf = (video: string, from: number) => `/api/youtube/${video}/sound.m3u8?${new URLSearchParams({ language, from: String(from) })}`;
  const sound = useLockedSound(screen, {
    source: (from) => (has.current ? soundOf(videoId, from) : null),
    setPlaying: (playing) => setHeard.current(playing), resume: () => start.current(),
    next: () => {
      if (!next || !sounds.includes(next.id)) return null;
      go(next);
      return soundOf(next.id, 0);
    },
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
    id: videoId, href, startAt, tracked, controls,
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
    if (!background || ready || !playing || times >= ASK_AT_MOST || !isPhone()) return;
    const timer = setTimeout(() => {
      const ask = (times: number) => setAsked({ video: videoId, times });
      api<{ ready: boolean }>(`youtube/${videoId}/ready?language=${language}`).then((r) => (r.ready ? setSounds((all) => [...all, videoId]) : ask(ASK_AT_MOST)), () => ask(times + 1));
    }, times ? ASK_AGAIN_MS * 2 ** (times - 1) : SETTLED_MS);
    return () => clearTimeout(timer);
  }, [background, ready, playing, times, videoId, language]);
  const open = useWhere() !== "away";
  useNowPlaying(open && ready, { title, artist: channel, picture: `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg` }, { play: controls.play, pause: controls.pause, to: controls.go, time: controls.time });

  /** The video that is over, or that turned out not to play. */
  const [over, setOver] = useState<string | null>(null);
  /** The one that started by itself, after another. */
  const byItself = useRef<string | null>(null);
  /** Whether a word or a menu is open, which the next video should not take away. */
  const [reading, setReading] = useState(false);
  useEffect(() => {
    if (over !== videoId || !next || reading) return;
    byItself.current = next.id;
    go(next);
  }, [over, videoId, next, reading, go]);
  const ending = playing && next !== undefined && video.seconds > AHEAD && position > video.seconds - AHEAD;
  /** The video that was got ready, so that a pause near the end does not ask for it all again. */
  const prepared = useRef<string | null>(null);
  useEffect(() => {
    const what = `${next?.id} ${ready}`;
    if (!ending || !next || prepared.current === what) return;
    prepared.current = what;
    about(next.id).then((v) => {
      if (!v) return;
      void api(`transcript?video=${v.id}&language=${v.language}`).catch(() => {});
      if (ready) void api<{ ready: boolean }>(`youtube/${v.id}/ready?language=${language}`).then((r) => { if (r.ready) setSounds((all) => [...all, v.id]); }, () => {});
    }, () => {});
  }, [ending, next, about, ready, language]);

  /** Brings the player to the video that belongs on it. Not while the sound plays alone, which it could cut short. */
  const show = useCallback(() => {
    if (told.current === wanted.current || !player.current?.loadVideoById || sound.element()) return;
    const plays = byItself.current === wanted.current || controls.wanted();
    const what = { videoId: told.current = wanted.current, startSeconds: Math.floor(place()) };
    landing.current = null;
    starting.current = plays;
    if (plays) player.current.loadVideoById(what);
    else player.current.cueVideoById!(what);
  }, [sound, controls, place]);
  // After the viewing has found the place of this one.
  useEffect(show, [videoId, show]);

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
            onReady: () => { if (told.current !== wanted.current) show(); else if (starting.current) controls.seek(place()); },
            onStateChange: (e: { data: number }) => {
              if ([ENDED, PLAYING, PAUSED].includes(e.data)) starting.current = false;
              if (e.data === PLAYING) {
                // Never two at once. The sound goes on by itself while the phone is locked.
                if (sound.element()) return void player.current?.pauseVideo?.();
                sound.started();
              }
              if (sound.element()) return;
              setHeard.current(e.data === PLAYING);
              if (e.data === PAUSED) stops.current();
              if (e.data === ENDED || e.data === PLAYING) setOver(e.data === ENDED ? told.current : null);
            },
            onError: (e: { data: number }) => {
              const withheld = WITHHELD.includes(e.data);
              fail(withheld ? "The owner of this video does not allow it to play on other sites. Watch it on YouTube and log the link instead." : "YouTube could not play this video.");
              if (withheld && byItself.current === told.current) setOver(told.current);
            },
          },
        });
      },
      (err: Error) => fail(err.message),
    );
    return () => { gone = true; player.current?.destroy(); player.current = null; };
  }, [place, controls, sound, show]);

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
            <Back href={list ? `/watch?list=${list}` : "/watch"} />
            <h1 className="clamp" title={title} style={{ fontSize: 17, overflowWrap: "anywhere", flex: 1 }}>{title}</h1>
            {next && <Action after={ICON.forward} title={next.title} onClick={() => go(next)} style={{ marginLeft: 12 }}>Next</Action>}
            <SaveTool key={videoId} item={`youtube:${videoId}`} saved={video.saved} title={title} series={channel} seconds={video.seconds} />
            <FullScreenButton />
          </div>
          <div className="under-title">
            <span className="one-line">{channel}</span>
            <ViewingStatus viewing={viewing} uncounted={tracked ? null : `${languageName(language)}, not\u00a0counted`} waiting={"Logs after\u00a030s"} />
          </div>
        </>
      }
      lines={transcript === undefined ? undefined : lines}
      missing={(openField) => (takesLyrics ? <MissingLyrics key={videoId} of={of} language={language} problem={transcriptError} onChange={changed} openField={openField} /> : transcriptError ?? `This video has no ${languageName(language)} transcript.`)}
      note={transcript?.automatic ? "Automatic" : !transcript?.origin ? undefined : timed ? "Lyrics" : "Lyrics without\u00a0times"} automatic={transcript?.automatic}
      words={textLanguage === "ja" ? `video=${videoId}` : undefined}
      options={(takesLyrics || transcript?.origin) && <LyricsOptions key={videoId} of={of} language={language} transcript={transcript ?? null} onChange={changed} shift={shift} onShift={changeShift} matching={matching} onMatch={setMatching} hint={"Play the video, and tap each line's time as it\u00a0starts."} />}
      onOptionsClose={() => setMatching(false)} onReading={setReading}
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
            if (video) choose(video);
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
