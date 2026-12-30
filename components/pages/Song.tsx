"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { Song } from "@/lib/songs";
import { isTimed } from "@/lib/subtitles";
import { C } from "@/lib/theme";
import type { Line, Transcript } from "@/lib/transcripts";
import { api } from "../api";
import { Back } from "../Back";
import { Decoration } from "../Decoration";
import { Icon, ICON } from "../Icon";
import { LyricsOptions } from "../LyricsOptions";
import { MissingLyrics, type Changed } from "../PasteLyrics";
import { Reader } from "../Reader";
import { useWhere } from "../Stage";
import { useShift } from "../Timing";
import { useSpotify } from "../useSpotify";
import { useViewing } from "../useViewing";
import { Card } from "../ui";
import { Unfold } from "../Unfold";

const link = (song: Song, follows: boolean) => `/watch?s=${song.id}${follows ? "&now=1" : ""}`;

/** The picture of an album, or a note where there is none. */
function Cover({ song, size }: { song: Song; size: number }) {
  const note = <Icon d={ICON.song} size={size / 2} />;
  return <span className="album" style={{ width: size, height: size }}>{song.cover ? <Decoration src={song.cover} width={size} height={size} instead={note} /> : note}</span>;
}

type Lyrics = { song: string; language: string; transcript: Transcript | null; problem?: string };

/**
 * A song that plays in Spotify, with its words. `opened` is the one the page was
 * opened for. While it follows along, it goes on with the next one.
 */
export function SongReader({ song: opened, follows, language: first, startAt }: { song: Song; follows: boolean; language: string; startAt: number }) {
  const open = useWhere() === "page";
  const [song, setSong] = useState(opened);
  const [following, setFollowing] = useState(follows);
  useEffect(() => { setSong(opened); setFollowing(follows); }, [opened, follows]);
  const { now, trouble, time, jump } = useSpotify(open);
  const isOn = now?.song?.id === song.id, plays = isOn && now.playing;

  /** Whether a word or a menu is open, which the next song should not take away. */
  const [reading, setReading] = useState(false);
  const next = now?.playing && now.song && !isOn ? now.song : null;
  useEffect(() => { if (plays) setFollowing(true); }, [plays]);
  useEffect(() => { if (next && following && !reading) setSong(next); }, [next, following, reading]);
  const href = link(song, following);
  // For a reload, and for coming back from another page.
  useEffect(() => { if (open && !startAt && location.pathname === "/watch" && location.search !== href.slice("/watch".length)) history.replaceState(null, "", href); }, [open, href, startAt]);

  const [found, setFound] = useState<Lyrics | null>(null);
  const [tries, setTries] = useState(0);
  const lyrics = found?.song === song.id ? found : null;
  useEffect(() => {
    let gone = false;
    setFound(null);
    api<Omit<Lyrics, "song">>(`song/lyrics?s=${song.id}`).then((r) => { if (!gone) setFound({ ...r, song: song.id }); }, (err: Error) => { if (!gone) setFound({ song: song.id, language: first, transcript: null, problem: err.message }); });
    return () => { gone = true; };
  }, [song.id, first, tries]);
  const transcript = lyrics?.transcript, language = lyrics?.language ?? first;
  const timed = Boolean(transcript && isTimed(transcript.lines));
  const of = { s: song.id };
  const { shift, lines, change } = useShift(transcript, of);
  const [matching, setMatching] = useState(false);
  /** Not for a song that has taken the place of this one in the meantime. */
  const changed = (to: Changed) => { setMatching(false); setFound((f) => (f?.song === song.id ? { ...to, song: song.id } : f)); };

  /** Said for a moment where the state of things is. */
  const [failed, setFailed] = useState<string | null>(null);
  useEffect(() => { if (!failed) return; const timer = setTimeout(() => setFailed(null), 5000); return () => clearTimeout(timer); }, [failed]);

  const mayJump = isOn && now.jumps;
  const latest = useRef({ isOn, open, mayJump, matched: (_: number) => {} });
  latest.current = { isOn, open, mayJump, matched: (line) => { if (isOn) change(time() - transcript!.lines[line]!.start); setMatching(false); } };
  const match = useRef(false);
  match.current = matching;
  const move = useRef<(to: number) => void>(() => {});
  const controls = useMemo(() => ({
    seek: (to: number, line?: number) => {
      if (match.current && line !== undefined) return latest.current.matched(line);
      move.current(to);
      if (latest.current.mayJump) jump(to).catch((err: Error) => setFailed(err.message));
    },
    // Looking a word up leaves the music alone. A phone puts Spotify to sleep once it is paused, and nothing here could wake it.
    play: () => {}, pause: () => {}, wanted: () => false,
    time: () => (latest.current.isOn ? time() : null),
  }), [jump, time]);
  const viewing = useViewing({
    // Songs log themselves through the connection to Spotify, so nothing is counted here.
    id: `spotify:${song.id}`, href, startAt, tracked: false, controls,
    clock: () => (latest.current.isOn && latest.current.open ? { position: time(), length: song.seconds } : null),
    describe: () => ({}),
  });
  const { position, setPlaying } = viewing;
  move.current = viewing.move;
  useEffect(() => setPlaying(open && plays), [open, plays, setPlaying]);

  const cite = useCallback((line: Line) => ({ title: song.artist ? `${song.artist}: ${song.title}` : song.title, url: `${location.origin}/watch?s=${song.id}${timed ? `&t=${Math.floor(line.start)}` : ""}`, image_url: null }), [song, timed]);

  const state: ReactNode = failed
    ?? (trouble === "no-spotify" ? <Link href="/sources">Connect{"\u00a0"}Spotify</Link>
    : trouble === "sign-in" ? <Link href="/sources">Sign in to{"\u00a0"}Spotify</Link>
    : trouble === "refused" ? <Link href="/sources">Spotify{"\u00a0"}refused</Link>
    : trouble ? "Spotify is not\u00a0answering"
    : !now || plays ? null
    : isOn ? "Paused"
    : <a className="action" href={`https://open.spotify.com/track/${song.id}`} target="_blank" rel="noreferrer"><Icon d={ICON.play} size={16} />Play in{"\u00a0"}Spotify</a>);

  return (
    <Reader
      about={
        <div className="song-head">
          <Back href="/watch" />
          <Cover song={song} size={44} />
          <div style={{ flex: 1, minWidth: 0 }}>
            <h1 className="one-line" title={song.title} style={{ fontSize: 17 }}>{song.title}</h1>
            <div className="song-by">
              <span className="one-line">{song.artist}</span>
              <span role="status">{state}</span>
            </div>
          </div>
        </div>
      }
      lines={lyrics ? lines : undefined}
      missing={(openField) => <MissingLyrics key={song.id} of={of} language={language} problem={lyrics?.problem} again={() => setTries((n) => n + 1)} onChange={changed} openField={openField} />}
      note={transcript && !timed ? "Without times" : undefined}
      words={language === "ja" ? `s=${song.id}` : undefined}
      options={lyrics && (
        <LyricsOptions key={song.id} of={of} language={language} transcript={lyrics.transcript} onChange={changed} shift={shift} onShift={change} matching={matching} onMatch={setMatching} hint={"Play the song, and tap each line's time as it\u00a0starts."}>
          {timed && now && !now.jumps && !trouble && <>To jump to a line by tapping its time, sign in to Spotify again in{"\u00a0"}<Link href="/sources">Sources</Link>.</>}
        </LyricsOptions>
      )}
      onOptionsClose={() => setMatching(false)} onReading={setReading}
      language={language} position={position} playing={viewing.playing} controls={controls} jumps={mayJump || matching} cite={cite} corner={{ title: song.title, href }}
    />
  );
}

/** How often the row on the Library page is looked at again. The worker asks Spotify about as often. */
const LOOK_AGAIN = 20_000;

/** The song that plays right now, on the Library page. Nothing at all when none does. It slides open when one starts while the page is being looked at. */
export function SongPlaying({ first }: { first: Song | null }) {
  const [song, setSong] = useState(first);
  useEffect(() => setSong(first), [first]);
  useEffect(() => {
    const look = () => { if (document.visibilityState === "visible") api<{ song: Song | null }>("song").then((r) => setSong((s) => (s?.id === r.song?.id ? s : r.song)), () => {}); };
    const timer = setInterval(look, LOOK_AGAIN);
    document.addEventListener("visibilitychange", look);
    return () => { clearInterval(timer); document.removeEventListener("visibilitychange", look); };
  }, []);
  return (
    <Unfold open={song !== null} className="song-fold">
      <Card style={{ paddingBlock: 6 }}>
        {song && (
          <Link href={link(song, true)} prefetch={false} className="row-link tap-row song-row">
            <Cover song={song} size={44} />
            <span className="facts"><span className="one-line">{song.title}</span><small className="one-line">{song.artist}</small></span>
            <span className="action">Lyrics<Icon d={ICON.forward} size={15} /></span>
          </Link>
        )}
      </Card>
    </Unfold>
  );
}
