"use client";

import { useEffect, useState } from "react";
import type { Chapter } from "@/lib/chapters";
import { clock } from "@/lib/format";
import type { Switch } from "./kept";
import { Shot } from "./Pictures";
import { nextSpeed, toggle, usePlayerKeys } from "./playerKeys";
import { PlayButton, SeekBar, SkipButton, SpeedMenu, useSeeking } from "./playerParts";
import type { VideoControls } from "./Reader";
import { useShown } from "./Stage";
import { useTicking, type Ticking } from "./ticking";
import type { useLockedSound } from "./useLockedSound";
import { resizing } from "./videoViews";

/** A video without its picture. Its sound then plays the same way as on a locked phone, so locking changes nothing. */

type Sound = ReturnType<typeof useLockedSound>;

/** What the button for it does. All in the tap, the only time iOS starts a player that has not been heard yet. */
export const turnWith = ({ turn }: Switch, sound: Sound, controls: VideoControls) => (to: boolean) => {
  const plays = controls.wanted();
  sound.listen(to);
  if (plays) controls.play();
  resizing(() => turn(to));
};

/** How often to look at a sound that does not play. Nothing tells when it is on its way, or that it is the one of the video before, at the speed of that one. */
const LOOK_EVERY_MS = 250;

/** In place of the picture and its buttons. */
export function ListenPlayer({ item, sound, controls, playing, position, length, chapters = [] }: {
  item: string; sound: Sound; controls: VideoControls; playing: boolean; position: Ticking; length: () => number;
  chapters?: Chapter[];
}) {
  const at = useTicking(position, clock), total = useTicking(position, length);
  const [rate, setRate] = useState(sound.rate);
  const [comes, setComes] = useState(false);
  useEffect(() => {
    const look = () => { setComes(!playing && controls.wanted()); setRate(sound.rate()); };
    look();
    if (playing) return;
    const timer = setInterval(look, LOOK_EVERY_MS);
    return () => clearInterval(timer);
  }, [playing, controls, sound]);
  const { dragged, skip, toShare, drags } = useSeeking(controls, position, total);
  const setSpeed = (to: number) => { sound.speed(to); setRate(to); };
  usePlayerKeys(useShown(), { toggle: () => toggle(controls), skip, to: toShare, mute: () => {}, speed: (by) => setSpeed(nextSpeed(rate, by)) });
  return (
    <div className="listen">
      <span className="listen-picture"><Shot of={item} /></span>
      <div className="listen-buttons">
        <SkipButton way={-1} skip={skip} />
        <span>
          <PlayButton paused={!playing && !comes} onClick={() => toggle(controls)} />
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
