import type { Play } from "./deckPlay";
import type { StudyCard } from "./sources/types";

/** Which audio of a card plays, and with which side. */

/** A sound on a card: a file of the deck, or text for the device to read out. */
export type CardSound = { url: string | null; say: string | null; lang: string; front: boolean };

/** What each side of a card has. The back can have those of the front too, marked as such or not. */
export type CardSounds = Record<"front" | "back", CardSound[]>;

export const same = (a: CardSound) => (b: CardSound) => a.url === b.url && a.say === b.say;
/** What only the answer has. */
const answerSounds = ({ front, back }: CardSounds) => back.filter((s) => !s.front && !front.some(same(s)));
const allSounds = (sounds: CardSounds) => [...sounds.front, ...answerSounds(sounds)];

/** What a side has buttons for, each sound once. Those of the question come first, so that they stay in their places when the answer adds its own. */
export function soundsOn(side: "front" | "back", play: Play, sounds: CardSounds): CardSound[] {
  const all = side === "back" || play === "before" ? allSounds(sounds) : sounds.front;
  return all.filter((s, i) => all.findIndex(same(s)) === i);
}

type Playing = Pick<StudyCard, "autoplay" | "replays"> & { play: Play };
/** What a side plays by itself as it shows. With a time chosen for the deck, everything plays once, at that time. Null leaves alone what still plays. */
export function playsAlone(side: "front" | "back", { play, autoplay }: Playing, sounds: CardSounds): CardSound[] | null {
  if (play !== "usual") return (side === "front") === (play === "before") ? allSounds(sounds) : null;
  if (!autoplay) return null;
  if (side === "front") return sounds.front;
  const added = sounds.back.filter((s) => !s.front);
  // Somebody quick would otherwise not have heard those of the question at all.
  return added.length ? added : null;
}

/** What a side plays again when asked to. */
export function playsAgain(side: "front" | "back", { play, replays }: Playing, sounds: CardSounds): CardSound[] {
  if (side === "front") return play === "before" ? allSounds(sounds) : sounds.front;
  return play !== "usual" ? allSounds(sounds) : replays ? sounds.back : sounds.back.filter((s) => !s.front);
}
