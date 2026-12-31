"use client";

import type { ReactNode } from "react";
import { Segmented } from "./Choice";
import { ICON } from "./Icon";
import { SubtitlesMenu } from "./PlayerMenu";
import { SaveVideo } from "./SaveTool";
import { BigVideoButton, FullScreenButton, useScreen } from "./Screen";
import { Tool } from "./Tools";
import type { View } from "./videoViews";

/** The page as it looks in each view: where the picture is, and where the lines are. */
const DRAWN: Record<View, string> = { beside: "M14 5v14M17 9h1M17 12h1M17 15h1", below: "M3 13h18M7 16h10", line: "M8 15.5h8" };
const NAMED: Record<View, string> = { beside: "Transcript beside the video (T)", below: "Transcript below the video (T)", line: "One line (C)" };

function Views() {
  const { now, line, choose } = useScreen()!.views!;
  return (
    <Segmented
      label="Lines" value={now} onChange={choose}
      options={(["beside", "below", "line"] as const).map((value) => ({
        value, name: NAMED[value], disabled: value === "line" && !line,
        label: <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><rect x="3" y="5" width="18" height="14" rx="3" /><path d={DRAWN[value]} /></svg>,
      }))}
    />
  );
}

function SoundOnly() {
  const listen = useScreen()!.listen;
  return listen && <Tool name="Sound only" icon={ICON.headphones} aria-pressed={listen.on} disabled={!listen.ready && !listen.on} onClick={() => listen.turn(!listen.on)} />;
}

/** What a video is called, over its picture, and a line under that. Where a computer has the room, that line also has all that can be done with the video. */
export function AboutVideo({ problem, back, title, name = title, by, status }: {
  /** Why it does not play, when it does not. */
  problem: ReactNode;
  back: ReactNode; title: string;
  /** The title with what it belongs to. */
  name?: string;
  /** Who made it, or a choice between its languages. */
  by: ReactNode;
  status: ReactNode;
}) {
  const { views, tools, steps, framed } = useScreen()!;
  return (
    <>
      {problem && <div style={{ marginBottom: 10 }}>{problem}</div>}
      <div className="about-title">
        {back}
        <h1 className={views ? "one-line" : "clamp"} title={name}>{title}</h1>
        <SaveVideo />
      </div>
      {views ? (
        <div className="about-row">
          {by}
          {status}
          <span className="about-tools">
            {steps}
            {tools}
            <SoundOnly />
            {framed && views.now === "line" && <SubtitlesMenu />}
            <Views />
            {framed && <FullScreenButton />}
          </span>
        </div>
      ) : <div className="under-title">{by}{status}</div>}
    </>
  );
}

/**
 * What can be done with a video on a phone, in one row under its lines, where a thumb reaches it. Zuke's own player has
 * the buttons for the picture on it. Nothing may cover another site's, so for that one they are here too.
 */
export function VideoButtons({ note, children }: {
  /** What kind of lines these are, said where the buttons leave room for it. */
  note?: string;
  /** Those of the transcript. */
  children: ReactNode;
}) {
  const { steps, framed } = useScreen()!;
  return (
    <div className="video-buttons" data-framed={framed || undefined}>
      {steps}
      <span className="lines-note">{note && <span>{note}</span>}</span>
      <SoundOnly />
      {framed && <><SubtitlesMenu /><FullScreenButton /></>}
      {children}
      {framed && <BigVideoButton />}
    </div>
  );
}
