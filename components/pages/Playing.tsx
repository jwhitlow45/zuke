"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import type { ListVideo } from "@/lib/blocks";
import { addressOf, partsOf } from "@/lib/items";
import type { Viewing } from "@/lib/media";
import type { Playable } from "@/lib/player";
import { api, type ApiError } from "../api";
import type { Switch } from "../kept";
import { say } from "../say";
import { carryFull, leaveRooted } from "../Screen";
import { Turn, useListening, useWhere } from "../Stage";
import { choiceOf, forgetChoice, useAutoplay, usePlaylist, videosOf } from "../usePlaylist";
import { Steps } from "../Tools";
import type { NextSound } from "../useLockedSound";
import { newSession } from "../useViewing";
import { audioOf, LibraryWatch, soundOfStream, stopStream, streamOf } from "./LibraryWatch";
import { findSound, soundOf, Watch } from "./Watch";

/** A video with all that its player needs. */
export type Known = { item: string } & (
  | { video: Playable }
  | { connection: string; viewing: Viewing; kept: boolean }
);

/** What the playlist around a video tells its player, and is told by it. */
export type InPlaylist = {
  href: string; back: string;
  previous: ListVideo | undefined;
  next: ListVideo | undefined;
  /** The arrows to those two. */
  steps: ReactNode;
  /** The one that starts by itself once this is over. None with that turned off, when the next one waits for somebody to ask for it. */
  follows: ListVideo | undefined;
  autoplay: Switch;
  /** The playlist went on to this one. One that somebody picks or goes back to goes on where it was left. */
  fromStart: boolean;
  /** Somebody asks for another one. */
  onPrevious: () => void;
  onNext: () => void;
  /** This one is over, or cannot be played. Null once it plays again. Says whether it goes on to another one. */
  onOver: (item: string | null) => boolean;
  /** This one is about to be over. `alone` is whether its sound can play without a picture, on a locked phone or for somebody who only listens, so that the next one has to as well. */
  onEnding: (alone: boolean) => void;
  /** Whether a word or a menu is open, which the next video should not take away. */
  onReading: (reading: boolean) => void;
  /** The video that starts by itself, until it has. */
  starts: RefObject<string | null>;
  /** Goes on to the next one with only its sound. */
  nextSound: () => NextSound | null;
  /** Goes to the one after or before this one with only its sound, once that is there. `paused` says whether somebody has pressed pause since. */
  soundTo: (way: "previous" | "next", paused: () => boolean) => Promise<NextSound | null>;
  /** The stream whose sound plays already, for the video that it is of. */
  handed: RefObject<string | null>;
};

type Sound = { source: string; stream?: string };
/** The one after this, as far as it has been got ready. */
type Ahead = { item: string; soundAsked: boolean; sound: Sound | null };

/** Why another one is shown: somebody asked for the one after or before, or this one is over. */
type How = "onward" | "back" | "itself";

/** Null for YouTube. */
const serverOf = (item: string) => partsOf(item).connection;
const isYouTube = (item: string) => serverOf(item) === null;
/** A server that failed this often in a row is not asked for the rest of its videos. */
const ENOUGH = 2;

/** Only the sound of it is heard. An iPhone loads the picture along with it. */
const SMALLEST = 360;

/** Asks for the sound of a video ahead of its turn, since a locked phone can only go on with what is there. */
async function soundAhead(v: Known, background: boolean): Promise<Sound | null> {
  if ("video" in v) {
    const { id, language } = v.video;
    if (!background || !(await findSound(id, language))) return null;
    return { source: soundOf(id, language, 0) };
  }
  const { connection, viewing } = v, stream = newSession();
  await api(streamOf(connection, viewing.item.id, { stream, audio: viewing.audio[audioOf(connection, viewing)]!.id, hevc: true, exact: true, quality: SMALLEST })).catch((err: ApiError) => { if (err.status !== 200) throw err; });
  return { source: soundOfStream(connection, stream, 0), stream };
}

/** Has a server stop with a stream that nobody is going to watch. */
function dropStream(ahead: Pick<Ahead, "item" | "sound"> | null) {
  if (!ahead?.sound?.stream) return;
  const { connection, id } = partsOf(ahead.item);
  stopStream(connection!, id, ahead.sound.stream);
}

const wordsOf = (v: Known) => ("video" in v ? `video=${v.video.id}&language=${v.video.language}` : `c=${v.connection}&id=${v.viewing.item.id}&language=${v.viewing.audio[audioOf(v.connection, v.viewing)]!.language}`);

/**
 * The video of a playlist that plays now. It goes on to the next one in place:
 * a phone lets a player start by itself only when somebody has started that
 * same player before. So YouTube's stays for the next video of its own, also
 * while one from somewhere else has its turn.
 */
export function Playing({ opened, list, startAt, background }: { opened: Known; list: string; startAt: number | null; background: boolean }) {
  const onPage = useWhere() === "page", listening = useListening().on;
  const [now, setNow] = useState<Known>(opened);
  /** The one it went on to. */
  const [onward, setOnward] = useState<string | null>(null);
  /** Those that are over with, which a page somebody goes back to may still ask for. */
  const passed = useRef(new Set<string>());
  const [asked, setAsked] = useState(opened);
  if (asked !== opened) {
    setAsked(opened);
    if (opened.item === now.item || !passed.current.has(opened.item) || choiceOf(opened.item)) {
      setNow(opened);
      setOnward(null);
    }
  }
  const starts = useRef<string | null>(null), handed = useRef<string | null>(null);
  /** Where this one is among all of them, which its name alone does not say when it is in there twice. */
  const place = useRef(choiceOf(opened.item)?.at ?? -1);
  /** Whether the address names another one by now, which going back to the first has to undo. */
  const moved = useRef(false);
  // Before the player looks.
  useLayoutEffect(() => {
    const choice = choiceOf(opened.item);
    if (choice?.plays) starts.current = opened.item;
    if (choice?.at !== undefined) place.current = choice.at;
    moved.current = false;
    forgetChoice();
  }, [opened]);

  const { found, again } = usePlaylist(list);
  const first = useRef(true);
  // It may have been changed on its own page meanwhile.
  useEffect(() => { if (first.current) first.current = false; else again(); }, [opened, again]);
  const videos = found ? videosOf(found.parts) : [];
  const at = videos[place.current]?.item === now.item ? place.current : videos.findIndex((v) => v.item === now.item);
  if (at >= 0) place.current = at;
  const after = (at: number) => videos.slice(at + 1).filter((v) => !v.again);
  // Once it is taken out while it plays, what came after it is in its place.
  const [next] = at >= 0 ? after(at) : place.current >= 0 ? after(place.current - 1) : [];
  const previous = videos.slice(0, Math.max(0, place.current)).findLast((v) => !v.again);
  const each = videos.filter((v) => !v.again), number = each.findIndex((v) => v.item === now.item) + 1;

  const known = useRef(new Map<string, Known>());
  const about = useCallback(async (item: string): Promise<Known | null> => {
    const before = known.current.get(item);
    if (before) return before;
    const { connection, id } = partsOf(item);
    let answer: Known;
    if (connection === null) {
      const { video } = await api<{ video: Playable | null }>(`youtube/${id}/about`);
      if (!video) return null;
      answer = { item, video };
    } else answer = { item, connection, ...(await api<{ viewing: Viewing; kept: boolean }>(`media/${connection}/about/${encodeURIComponent(id)}`)) };
    known.current.set(item, answer);
    return answer;
  }, []);

  const [over, setOver] = useState<string | null>(null);
  const [reading, setReading] = useState(false);
  const ahead = useRef<Ahead | null>(null);
  const forgetAhead = () => { dropStream(ahead.current); ahead.current = null; };
  /** What it is on the way to, while the server still has to say what that is. With its sound, where only that goes there. */
  const going = useRef<{ to: ListVideo; paused?: () => boolean; sound?: Promise<NextSound | null> } | null>(null);
  const router = useRouter();

  const show = (v: Known, how: How, paused: boolean) => {
    going.current = null;
    known.current.delete(v.item);
    passed.current.add(now.item);
    passed.current.delete(v.item);
    starts.current = paused ? null : v.item;
    if (!("video" in v && "video" in now)) carryFull();
    setOver(null);
    setOnward(how === "back" ? null : v.item);
    setNow(v);
  };
  const go = (to: ListVideo, how: How, { failed = {}, paused = false }: { failed?: Record<string, number>; paused?: boolean } = {}) => {
    const mine = (going.current = { to });
    forgetAhead();
    const found = known.current.get(to.item);
    if (found) { say(to.title); return show(found, how, paused); }
    if (isYouTube(to.item)) {
      // The one before is the best guess at what else is in the same playlist.
      const like = "video" in now ? now.video : { language: now.viewing.audio[now.viewing.chosen]!.language, music: false, tracked: true };
      say(to.title);
      return show({ item: to.item, video: { ...like, id: partsOf(to.item).id, title: to.title, channel: to.by ?? "", seconds: to.seconds ?? 0, kept: false, guessed: true } }, how, paused);
    }
    about(to.item).then((v) => { if (!v || going.current !== mine) return; say(to.title); show(v, how, paused); }, () => {
      if (going.current !== mine) return;
      // Its own page says what is wrong.
      if (how !== "itself") return router.push(addressOf(to.item, list)!);
      const server = serverOf(to.item)!, count = { ...failed, [server]: (failed[server] ?? 0) + 1 };
      const rest = after(videos.findIndex((v) => v.item === to.item)).find((v) => (count[serverOf(v.item) ?? ""] ?? 0) < ENOUGH);
      if (rest) go(rest, how, { failed: count });
    });
  };
  const autoplay = useAutoplay(), follows = autoplay.on ? next : undefined;
  useEffect(() => { if (over === now.item && follows && !reading) go(follows, "itself"); }, [over, now.item, follows?.item, reading]);
  // A server would go on converting what nobody is going to.
  useEffect(() => { if (!autoplay.on) forgetAhead(); }, [autoplay.on]);

  const prepare = (alone: boolean) => {
    if (!next) return;
    if (ahead.current?.item !== next.item) {
      dropStream(ahead.current);
      ahead.current = { item: next.item, soundAsked: false, sound: null };
      about(next.item).then((v) => (v ? api(`transcript?${wordsOf(v)}`) : null)).catch(() => {});
    }
    const it = ahead.current;
    if (!alone || it.soundAsked) return;
    it.soundAsked = true;
    about(next.item).then((v) => (v ? soundAhead(v, background) : null)).then((sound) => { it.sound = sound; if (ahead.current !== it) dropStream(it); }, () => {});
  };
  const withSound = (to: ListVideo, sound: Sound | null, paused = false): NextSound => {
    handed.current = sound?.stream ?? null;
    go(to, "itself", { paused });
    return { of: to.item, source: sound?.source ?? null, leaves: !("video" in now && isYouTube(to.item)) };
  };
  const nextSound = (): NextSound | null => {
    const it = ahead.current;
    // The page goes along with it, and takes away the word that somebody who only listens has open.
    if (reading && document.visibilityState === "visible") return null;
    if (!follows || !it?.sound || it.item !== follows.item || !known.current.has(follows.item)) return null;
    ahead.current = null;
    return withSound(follows, it.sound);
  };
  const soundTo = (way: "previous" | "next", paused: () => boolean): Promise<NextSound | null> => {
    const to = way === "next" ? next : previous, prepared = way === "next" ? nextSound() : null;
    if (prepared || !to) return Promise.resolve(prepared);
    // Pressed again before there was anything to hear.
    if (going.current?.sound && going.current.to.item === to.item) return going.current.sound;
    const mine: NonNullable<typeof going.current> = (going.current = { to, paused });
    return (mine.sound = (async () => {
      const v = await about(to.item).catch(() => null), sound = v && (await soundAhead(v, background).catch(() => null));
      // Another one can have been asked for meanwhile.
      const last = going.current === mine;
      if (last) going.current = null;
      // A video of YouTube can be gone to without knowing anything about it.
      if (last && (v || isYouTube(to.item))) return withSound(to, sound, paused());
      dropStream({ item: to.item, sound });
      return null;
    })());
  };
  /** Somebody can be back before there was anything to hear. The page goes there then, and its sound alone is not wanted anymore. Whoever only listens waits for that, until they want the picture. */
  const back = useRef(() => {});
  back.current = () => {
    const it = going.current;
    if (document.visibilityState === "visible" && it?.sound && !listening) go(it.to, "onward", { paused: it.paused?.() });
  };
  useEffect(() => {
    const change = () => back.current();
    document.addEventListener("visibilitychange", change);
    return () => document.removeEventListener("visibilitychange", change);
  }, []);
  useEffect(() => { back.current(); }, [listening]);
  useEffect(() => () => { going.current = null; dropStream(ahead.current); leaveRooted(); }, []);

  const href = addressOf(now.item, list)!, title = "video" in now ? now.video.title : now.viewing.item.title;
  const latest = useRef({ onPage, opened: opened.item, now: now.item, href });
  latest.current = { onPage, opened: opened.item, now: now.item, href };
  // For a reload, and for coming back from another page.
  useEffect(() => {
    if (!latest.current.onPage || (now.item === latest.current.opened && !moved.current)) return;
    moved.current = true;
    history.replaceState(null, "", latest.current.href);
    document.title = `${title} \u00b7 Zuke`;
  }, [now.item, title]);
  // It went on while another page was open, and this one was gone back to. Next is getting the page anew then, and would
  // load all of it from scratch, player and all, if the address changed without its knowledge.
  useEffect(() => {
    if (onPage && opened.item !== latest.current.now) router.replace(latest.current.href, { scroll: false });
  }, [onPage, opened, router]);

  const youtube = useRef<Playable | null>(null);
  const onPrevious = () => { if (previous) go(previous, "back"); }, onNext = () => { if (next) go(next, "onward"); };
  if ("video" in now) youtube.current = now.video;
  const inPlaylist: InPlaylist = {
    href, back: `/watch?list=${list}`, previous, next, follows, autoplay, fromStart: onward === now.item, starts, handed, nextSound, soundTo, onPrevious, onNext,
    // No number while the playlist loads, and once this one was taken out of it.
    steps: <Steps place={number ? { number, of: each.length } : undefined} previous={previous && { title: previous.title, go: onPrevious }} next={next && { title: next.title, go: onNext }} />,
    onOver: (item) => { setOver(autoplay.on ? item : null); return item !== null && follows !== undefined; }, onEnding: prepare, onReading: setReading,
  };
  const from = now.item === opened.item ? startAt : null;
  return (
    <>
      {youtube.current && <Turn on={"video" in now}><Watch video={youtube.current} startAt={from} background={background} inPlaylist={inPlaylist} /></Turn>}
      {"viewing" in now && <Turn on><LibraryWatch key={now.item} connection={now.connection} viewing={now.viewing} kept={now.kept} startAt={from} inPlaylist={inPlaylist} /></Turn>}
    </>
  );
}
