import { Icon, ICON } from "./Icon";

/** Whether a saved word is highlighted, for one that is in the way more than it helps. */
export function MarkButton({ on, onClick }: { on: boolean; onClick: () => void }) {
  return <button type="button" className="round mark-button" aria-label="Highlight this word" title="Highlight this word" aria-pressed={on} onClick={onClick}><Icon key={String(on)} d={on ? ICON.marker : ICON.markerOff} size={20} /></button>;
}
