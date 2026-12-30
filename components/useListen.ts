"use client";

import { useEffect, useMemo, useState } from "react";
import type { CardSound } from "@/lib/cardAudio";
import { allowSounds, cardPlayer } from "./cardSounds";

/** Only one plays at a time. */
let last: { stop: () => void } | null = null;

/** For a button in a list that plays something short, and stops it with the next tap. */
export function useListen(): { playing: boolean; toggle: (sounds: CardSound[]) => void } {
  const sound = useMemo(() => cardPlayer(), []);
  const [playing, setPlaying] = useState(false);
  useEffect(() => sound.close, [sound]);
  const toggle = (sounds: CardSound[]) => {
    if (playing) return sound.stop();
    last?.stop();
    last = sound;
    allowSounds();
    setPlaying(true);
    void sound.play(sounds).then(() => setPlaying(false));
  };
  return { playing, toggle };
}
