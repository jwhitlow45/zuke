import { ICON } from "./Icon";
import { Tool } from "./Tools";

/** Whether a saved word is highlighted, for one that is in the way more than it helps. */
export function MarkButton({ on, onClick }: { on: boolean; onClick: () => void }) {
  return <Tool name="Highlight this word" icon={on ? ICON.marker : ICON.markerOff} className="mark-button" aria-pressed={on} onClick={onClick} />;
}

/** Whether the card of a saved word has the sentence as it was said in the video, for one with music or noise over it. */
export function AudioButton({ on, onClick }: { on: boolean; onClick: () => void }) {
  return <Tool name="Audio on the card" icon={on ? ICON.sound : ICON.soundOff} className="mark-button" aria-pressed={on} onClick={onClick} />;
}

/** Said once somebody tapped that. */
export const audioNote = (on: boolean) => (on ? "The card gets the audio from the\u00a0video." : "The card goes without audio from the\u00a0video.");
