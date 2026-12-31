"use client";

import type { ReactNode } from "react";
import { Segmented } from "./Choice";
import { ICON } from "./Icon";
import { SubtitlesMenu } from "./PlayerMenu";
import { SaveVideo } from "./SaveTool";
import { FullScreenButton, useScreen } from "./Screen";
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

/** What a video is called and what can be done with it: on two lines under it, or on one with the views of a computer. */
export function AboutVideo({ problem, back, title, name = title, by, steps, status, listen, framed = false }: {
  /** Why it does not play, when it does not. */
  problem: ReactNode;
  back: ReactNode; title: string;
  /** The title with what it belongs to. */
  name?: string;
  /** Who made it, or a choice between its languages. */
  by: ReactNode;
  steps: ReactNode; status: ReactNode;
  /** For its sound without the picture. Null where that has no use, as on a computer. */
  listen: { on: boolean; ready: boolean; turn: (on: boolean) => void } | null;
  /** The player is another site's, and has no buttons for subtitles and full screen that Zuke knows of. */
  framed?: boolean;
}) {
  const { views = null, tools } = useScreen()!;
  const trouble = problem && <div style={{ marginBottom: 10 }}>{problem}</div>;
  const headphones = listen && <Tool name="Sound only" icon={ICON.headphones} aria-pressed={listen.on} disabled={!listen.ready && !listen.on} onClick={() => listen.turn(!listen.on)} />;
  const heading = <h1 className={views ? "one-line" : "clamp"} title={name} style={{ fontSize: 17, overflowWrap: "anywhere", flex: views ? undefined : 1 }}>{title}</h1>;
  if (!views) return (
    <>
      {trouble}
      <div style={{ display: "flex", alignItems: "center" }}>
        {back}
        {heading}
        {headphones}
        <SaveVideo />
        {framed && !listen?.on && <><SubtitlesMenu /><FullScreenButton /></>}
      </div>
      <div className="under-title">{by}{steps}{status}</div>
    </>
  );
  return (
    <>
      {trouble}
      <div className="about-row">
        {back}
        {heading}
        {by}
        <span className="about-tools">
          {steps}
          {status}
          {tools}
          {headphones}
          <SaveVideo />
          {framed && views.now === "line" && <SubtitlesMenu />}
          <Views />
          {framed && <FullScreenButton />}
        </span>
      </div>
    </>
  );
}
