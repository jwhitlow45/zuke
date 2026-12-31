"use client";

import { Segmented } from "./Choice";
import { Icon } from "./Icon";
import type { Switch } from "./kept";
import { PlayerPopup } from "./PlayerMenu";
import { SPEEDS } from "./playerKeys";
import { speedName } from "./playerParts";
import { QualityChoices, type ChosenQuality } from "./Quality";
import { SwitchRow, Tool } from "./Tools";

const GEAR = "M12 8.8a3.2 3.2 0 1 0 0 6.4 3.2 3.2 0 0 0 0-6.4zM19.4 15a1.7 1.7 0 0 0 .34 1.87l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.7 1.7 0 0 0-2.88 1.2V21a2 2 0 1 1-4 0v-.09a1.7 1.7 0 0 0-2.9-1.2l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.7 1.7 0 0 0-1.2-2.88H3a2 2 0 1 1 0-4h.09a1.7 1.7 0 0 0 1.2-2.9l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.7 1.7 0 0 0 2.88-1.2V3a2 2 0 1 1 4 0v.09a1.7 1.7 0 0 0 2.9 1.2l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.7 1.7 0 0 0 1.2 2.88H21a2 2 0 1 1 0 4h-.09a1.7 1.7 0 0 0-1.51 1z";
const AIRPLAY = "M6 17H4a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1h16a1 1 0 0 1 1 1v11a1 1 0 0 1-1 1h-2M12 15l5 6H7z";
const PIP = "M21 11V6a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h5M14 14h7v6h-7z";

export const AirPlayButton = ({ onClick }: { onClick: () => void }) => <Tool name="AirPlay" onClick={onClick}><Icon d={AIRPLAY} size={22} /></Tool>;

/** Whether the next video follows by itself, small enough for a corner of the picture. */
export const AutoplaySwitch = ({ on, turn }: Switch) => (
  <button type="button" role="switch" className="round autoplay" aria-label="Autoplay" aria-checked={on} onClick={() => turn(!on)}>
    <span><svg viewBox="0 0 24 24" fill={on ? "currentColor" : "none"} stroke="currentColor" strokeWidth={on ? 2 : 5} strokeLinejoin="round" aria-hidden><path d={on ? "M8 5v14l11-7z" : "M8 6v12M16 6v12"} /></svg></span>
  </button>
);

/** The same on a line of its own. `first` leaves room for the button that closes what it is in. */
export const AutoplayRow = ({ on, turn, first = false }: Switch & { first?: boolean }) => <SwitchRow label="Autoplay" on={on} onChange={turn} style={first ? { paddingRight: "var(--close-room, 46px)" } : undefined} />;

/** What is set once in a while, behind one button, so that those used all the time have room on the picture. */
export function PlaybackMenu({ rate, quality, autoplay, shown, onSpeed, onAirPlay, onPictureInPicture, onOpen }: {
  rate: number; quality: ChosenQuality; shown: boolean;
  /** Left out for a video that no other one follows, and where it has a button of its own. */
  autoplay?: Switch;
  onSpeed: (to: number) => void;
  /** Left out where the browser has none, and the first one also where it has a button of its own. */
  onAirPlay?: () => void; onPictureInPicture?: () => void;
  onOpen: (open: boolean) => void;
}) {
  return (
    <PlayerPopup
      name="Playback" says={`Playback: ${speedName(rate)}`} role="dialog" className={rate === 1 ? undefined : "player-speed"} shown={shown} onOpen={onOpen}
      popup={(close) => (
        <div className="playback">
          <div className="switch-row"><span aria-hidden>Speed</span><Segmented label="Speed" value={rate} options={SPEEDS.map((value) => ({ value, label: speedName(value) }))} onChange={onSpeed} /></div>
          <QualityChoices quality={quality} />
          {autoplay && <AutoplayRow {...autoplay} />}
          {([["AirPlay", AIRPLAY, onAirPlay], ["Picture in picture", PIP, onPictureInPicture]] as const).map(([name, drawn, open]) => open && (
            <button key={name} type="button" className="switch-row row-button" onClick={() => { open(); close(); }}>{name}<Icon d={drawn} size={22} /></button>
          ))}
        </div>
      )}
    >
      {rate === 1 ? <Icon d={GEAR} size={22} /> : speedName(rate)}
    </PlayerPopup>
  );
}
