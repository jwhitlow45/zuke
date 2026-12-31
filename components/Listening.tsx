"use client";

import { useEffect, useState } from "react";
import type { Chapter } from "@/lib/chapters";
import { clock } from "@/lib/format";
import { Shot } from "./Pictures";
import { nextSpeed, usePlayerKeys } from "./playerKeys";
import { PlayButton, SeekBar, SkipButton, SpeedMenu, useDragged } from "./playerParts";
import type { Controls } from "./Reader";
import { useShown, type Listening } from "./Stage";
import { useTicking, type Ticking } from "./ticking";
import type { useLockedSound } from "./useLockedSound";
import { resizing } from "./videoViews";

/** A video without its picture. Its sound then plays the same way as on a locked phone, so locking changes nothing. */

type Sound = ReturnType<typeof useLockedSound>;

/** What the button for it does. All in the tap, the only time iOS starts a player that has not been heard yet. */
export const turnWith = ({ turn }: Listening, sound: Sound, controls: Controls) => (to: boolean) => {
  const plays = controls.wanted();
  sound.listen(to);
  if (plays) controls.play();
  resizing(() => turn(to));
};

/** How often to look whether a sound that does not play is on its way, which nothing tells. */
const LOOK_EVERY_MS = 250;

/** In place of the picture and its buttons. */
export function ListenPlayer({ item, sound, controls, playing, position, length, chapters = [], onSeek }: {
  item: string; sound: Sound; controls: Controls; playing: boolean; position: Ticking; length: () => number;
  chapters?: Chapter[];
  /** Moves without starting or stopping it. */
  onSeek: (to: number) => void;
}) {
  const at = useTicking(position, clock), total = useTicking(position, length);
  const [rate, setRate] = useState(sound.rate);
  const [comes, setComes] = useState(false);
  useEffect(() => {
    if (playing) return setComes(false);
    const look = () => setComes(controls.wanted());
    look();
    const timer = setInterval(look, LOOK_EVERY_MS);
    return () => clearInterval(timer);
  }, [playing, controls]);
  const toggle = () => { if (controls.wanted()) controls.pause(); else controls.play(); };
  const skip = (by: number) => onSeek(Math.min(Math.max(0, position.now() + by), total || Infinity));
  const setSpeed = (to: number) => { sound.speed(to); setRate(to); };
  usePlayerKeys(useShown(), { toggle, skip, to: (share) => onSeek(share * total), mute: () => {}, speed: (by) => setSpeed(nextSpeed(rate, by)) });
  const { dragged, drags } = useDragged(onSeek);
  return (
    <div className="listen">
      <span className="listen-picture"><Shot of={item} /></span>
      <div className="listen-buttons">
        <SkipButton way={-1} skip={skip} />
        <span>
          <PlayButton paused={!playing && !comes} onClick={toggle} />
          {comes && <span className="player-waiting" role="status" aria-label="Loading" />}
        </span>
        <SkipButton way={1} skip={skip} />
      </div>
      <SpeedMenu rate={rate} onChoose={setSpeed} />
      <div className="listen-place">
        <span>{dragged === null ? at : clock(dragged)}</span>
        <SeekBar position={position} dragged={dragged} total={total} loaded={0} chapters={chapters} {...drags} />
        <span>{clock(total)}</span>
      </div>
    </div>
  );
}
