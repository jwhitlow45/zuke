"use client";

import type { CardSound } from "@/lib/cardAudio";
import { hush } from "./Stage";
import { isApple, isPhone } from "./useLockedSound";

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
const rest = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));

/** Silence before the first sound, while a phone starts its speaker. What came sooner would be cut off. */
const LEAD_S = 0.1;
/** What still has to come out of the phone when the last sound has ended. */
const TAIL_MS = 300;
/** A context that cannot be suspended now, such as during a call, says nothing. */
const SUSPEND_MS = 500;
/** Far too quiet to hear. */
const FAINT = 1e-6;

let mixer: AudioContext | null = null, idle: Promise<void> | null = null;
const getMixer = () => (mixer ??= new AudioContext());
// Right away where possible, since a tap only counts until something is waited for.
const wake = () => (idle ? idle.then(() => getMixer().resume()) : getMixer().resume());
function sleep() {
  const asleep = getMixer().suspend();
  idle = Promise.race([asleep, rest(SUSPEND_MS)]);
  // One that took longer than that would silence what has started since.
  asleep.then(() => { if (line) void getMixer().resume(); }, () => {});
}

const KEY = "zuke-card-sound-in-silence";
/** On an iPhone a page either plays along with the music of other apps, or is heard while the phone is on silent. Nothing does both. */
export const hasSilence = () => isApple() && isPhone();
/** Unless somebody chose otherwise, because a card that makes no sound seems broken. */
export const playsInSilence = () => { try { return hasSilence() && localStorage.getItem(KEY) !== "0"; } catch { return hasSilence(); } };
/** Called inside the tap on the switch, since the other way of playing has to be started by one too. */
export function playInSilence(on: boolean) {
  localStorage.setItem(KEY, on ? "1" : "0");
  end();
  allowed = false;
  allowSounds();
}

/**
 * Where sounds go in Safari. iOS puts everything an <audio> plays on the lock
 * screen like a song, once it is longer than a second, and stops the music of
 * other apps for it. It does neither for Web Audio, which a phone on silent
 * does not play. An <audio> with a live stream is heard there too and stays off
 * the lock screen, as long as the page has not said what plays.
 */
let line: Line | null = null;
/** `ready` says from which time on sounds are heard. */
type Line = { out: AudioNode; ready: Promise<number>; close: () => void };

function openStream(context: AudioContext) {
  const audio = player(), out = context.createMediaStreamDestination(), faint = context.createConstantSource();
  audio.removeAttribute("src");
  audio.srcObject = out.stream;
  audio.muted = false;
  // Web Audio sends nothing on once all is quiet, and Safari up to 27.3 then repeats the last 30 ms until the stream ends (WebKit bug 275656).
  faint.offset.value = FAINT;
  faint.connect(out);
  faint.start();
  return { out, started: audio.play(), close: () => {
    // Ended and not only paused, or iOS would keep the music of other apps waiting.
    for (const track of out.stream.getTracks()) track.stop();
    faint.stop();
    audio.srcObject = null;
    // One that was heard before would count as a player, for which iOS stops other music, also while only Web Audio plays.
    audio.muted = true;
  } };
}

function openLine() {
  if (line) return line;
  const context = getMixer(), stream = playsInSilence() ? openStream(context) : null;
  const started = Promise.all([stream?.started, wake()]);
  const mine = line = { out: stream?.out ?? context.destination, ready: started.then(() => context.currentTime + LEAD_S), close: () => stream?.close() };
  mine.ready.catch(() => { if (line === mine) closeLine(); });
  return mine;
}
function closeLine() {
  if (!line) return;
  line.close();
  line = null;
  sleep();
}

async function playMixed(sound: AudioBuffer, signal: AbortSignal) {
  const { out, ready } = openLine(), context = getMixer(), from = await ready;
  if (signal.aborted) return;
  const source = context.createBufferSource(), runs = () => context.state === "running";
  source.buffer = sound;
  source.connect(out);
  await new Promise<void>((done) => {
    source.onended = signal.onabort = () => done();
    // A call, or a locked phone: the sound would never end. After a late suspend it goes on by itself.
    context.onstatechange = async () => {
      if (runs()) return;
      await rest(SUSPEND_MS);
      if (!runs()) done();
    };
    source.start(Math.max(from, context.currentTime));
  });
  source.stop();
  source.disconnect();
}

async function playPlain(file: Blob, signal: AbortSignal) {
  closeLine();
  const audio = player(), url = URL.createObjectURL(file);
  audio.src = url;
  audio.muted = false;
  try {
    const ended = new Promise<void>((done) => {
      audio.onended = audio.onerror = () => done();
      signal.onabort = () => { audio.pause(); done(); };
    });
    await audio.play();
    await ended;
  } finally {
    if (isApple()) audio.muted = true;
    URL.revokeObjectURL(url);
  }
}

async function playFile(file: Blob, signal: AbortSignal) {
  // Safari plays some files that it cannot decode, such as the sound of a video.
  const sound = isApple() ? await file.arrayBuffer().then((bytes) => getMixer().decodeAudioData(bytes)).catch(() => null) : null;
  if (!signal.aborted) await (sound ? playMixed(sound, signal) : playPlain(file, signal));
}

const speak = (text: string, lang: string) => new Promise<void>((done) => {
  if (typeof speechSynthesis === "undefined") return done();
  const said = new SpeechSynthesisUtterance(text);
  said.lang = lang.replace("_", "-");
  said.onend = said.onerror = () => done();
  speechSynthesis.speak(said);
});

let round: AbortController | null = null;
/** Starts the video in the corner again, which would otherwise talk over the card. */
let carryOn: (() => void) | null = null;
function cut() {
  round?.abort();
  round = null;
  if (typeof speechSynthesis !== "undefined") speechSynthesis.cancel();
  carryOn?.();
  carryOn = null;
}
function end() {
  cut();
  closeLine();
}

/** Called right inside a tap, before anything that has to be waited for. */
export function allowSounds() {
  if (allowed) return;
  allowed = true;
  const refused = () => { allowed = false; };
  if (isApple()) {
    // Loaded in a tap, it may play later. Played now, it would stop other apps' music for a deck that has no audio.
    if (playsInSilence()) player().load();
    return void wake().then(() => { if (!line) sleep(); }, refused);
  }
  const audio = player();
  audio.src = URL.createObjectURL(silence());
  audio.play().catch(refused);
}

/** Plays sounds one after another, each time instead of what played before. `onNow` hears which one is playing, and null once it is quiet. */
export function cardPlayer(onNow: (sound: CardSound | null) => void = () => {}) {
  const files = new Map<string, Promise<Blob>>();
  let mine: AbortController | null = null;
  const stop = () => {
    if (!mine || mine !== round) return;
    end();
    onNow(null);
  };
  const load = (url: string) => {
    const known = files.get(url) ?? fetch(url).then((r) => { if (!r.ok) throw new Error("missing"); return r.blob(); });
    files.set(url, known);
    known.catch(() => files.delete(url));
    return known;
  };

  return {
    ready(sounds: CardSound[]) { for (const s of sounds) if (s.url) load(s.url).catch(() => {}); },
    /** Until the last one has ended, or something else plays. */
    async play(sounds: CardSound[]) {
      cut();
      if (!sounds.length) {
        onNow(null);
        return closeLine();
      }
      const { signal } = (round = mine = new AbortController());
      carryOn = hush();
      for (const s of sounds) {
        onNow(s);
        try {
          if (s.say) await speak(s.say, s.lang);
          else if (s.url) await playFile(await load(s.url), signal);
        } catch {
          // One file that is missing, or that this browser cannot play. The others still can be.
        }
        if (signal.aborted) return;
      }
      onNow(null);
      if (line) await rest(TAIL_MS);
      // The next card may have started its own by now.
      if (!signal.aborted) stop();
    },
    stop,
    close() {
      stop();
      files.clear();
    },
  };
}
export type CardPlayer = ReturnType<typeof cardPlayer>;
