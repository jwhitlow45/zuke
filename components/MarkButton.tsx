import { ICON } from "./Icon";
import { Tool } from "./Tools";

/** Whether a saved word is highlighted, for one that is in the way more than it helps. */
export function MarkButton({ on, onClick }: { on: boolean; onClick: () => void }) {
  return <Tool name="Highlight this word" icon={on ? ICON.marker : ICON.markerOff} className="mark-button" aria-pressed={on} onClick={onClick} />;
}
