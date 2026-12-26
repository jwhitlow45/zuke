"use client";

import { hush } from "./Stage";

/** A sound on a card: a file of the deck, or text for the device to read out. */
export type CardSound = { url: string | null; say: string | null; lang: string; front: boolean };

/** A tenth of a second of nothing. */
function silence(): Blob {
  const samples = 800, view = new DataView(new ArrayBuffer(44 + samples));
  const write = (at: number, text: string) => [...text].forEach((c, i) => view.setUint8(at + i, c.charCodeAt(0)));
  write(0, "RIFF"); view.setUint32(4, 36 + samples, true); write(8, "WAVEfmt "); view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true);
  view.setUint32(24, 8000, true); view.setUint32(28, 8000, true); view.setUint16(32, 1, true); view.setUint16(34, 8, true); write(36, "data"); view.setUint32(40, samples, true);
  for (let i = 0; i < samples; i++) view.setUint8(44 + i, 128);
  return new Blob([view], { type: "audio/wav" });
}

/** One for all cards, because Safari lets a page play by itself only what a tap has started once. That tap can be the one that opens a deck. */
let shared: HTMLAudioElement | null = null, allowed = false;
const player = () => (shared ??= new Audio());

/** Called right inside a tap, before anything that has to be waited for. */
export function allowSounds() {
  if (allowed) return;
  allowed = true;
  const audio = player();
  audio.src = URL.createObjectURL(silence());
  audio.play().catch(() => { allowed = false; });
}

/** Plays the sounds of cards one after another. */
export function cardPlayer() {
  const audio = player();
  const files = new Map<string, Promise<string>>();
  let round = 0;
  /** Starts the video in the corner again, which would otherwise talk over the card. */
  let carryOn: (() => void) | null = null;
  const over = () => { carryOn?.(); carryOn = null; };

  const load = (url: string) => {
    const known = files.get(url) ?? fetch(url).then(async (r) => { if (!r.ok) throw new Error("missing"); return URL.createObjectURL(await r.blob()); });
    files.set(url, known);
    known.catch(() => files.delete(url));
    return known;
  };
  const ended = (mine: number) => new Promise<void>((done) => {
    const end = () => { audio.removeEventListener("ended", end); audio.removeEventListener("error", end); audio.removeEventListener("pause", stopped); done(); };
    const stopped = () => { if (mine !== round || audio.ended) end(); };
    audio.addEventListener("ended", end);
    audio.addEventListener("error", end);
    audio.addEventListener("pause", stopped);
  });
  const speak = (text: string, lang: string) => new Promise<void>((done) => {
    if (typeof speechSynthesis === "undefined") return done();
    const said = new SpeechSynthesisUtterance(text);
    said.lang = lang.replace("_", "-");
    said.onend = said.onerror = () => done();
    speechSynthesis.speak(said);
  });
  const stop = () => {
    round++;
    audio.pause();
    if (typeof speechSynthesis !== "undefined") speechSynthesis.cancel();
    over();
  };

  return {
    ready(sounds: CardSound[]) { for (const s of sounds) if (s.url) load(s.url).catch(() => {}); },
    async play(sounds: CardSound[]) {
      stop();
      if (!sounds.length) return;
      const mine = round;
      carryOn ??= hush();
      for (const s of sounds) {
        try {
          if (s.say) await speak(s.say, s.lang);
          else if (s.url) {
            const file = await load(s.url);
            if (mine !== round) return;
            audio.src = file;
            await audio.play();
            await ended(mine);
          }
        } catch {
          // One file that is missing, or that this browser cannot play. The others still can be.
        }
        if (mine !== round) return;
      }
      over();
    },
    stop,
    close() {
      stop();
      for (const file of files.values()) file.then(URL.revokeObjectURL, () => {});
      files.clear();
    },
  };
}
export type CardPlayer = ReturnType<typeof cardPlayer>;
