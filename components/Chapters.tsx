"use client";

import { useLayoutEffect, useRef } from "react";
import { chapterAt, type Chapter } from "@/lib/chapters";
import { clock } from "@/lib/format";
import { BottomSheet } from "./BottomSheet";
import { Icon, ICON } from "./Icon";
import { PlayerPopup } from "./PlayerMenu";
import { glyph } from "./playerParts";
import { rove } from "./rove";
import { useTicking, type Ticking } from "./ticking";

const ONWARD = "M9 6l6 6-6 6";

function ChapterRows({ chapters, now, onChoose }: { chapters: Chapter[]; now: number; onChoose: (start: number) => void }) {
  const list = useRef<HTMLUListElement>(null), first = useRef(now);
  // Opens with the one that plays in the middle. Not with the browser's own way, which moves the page as well.
  useLayoutEffect(() => {
    const box = list.current!.closest<HTMLElement>(".sheet-body, .player-panel")!, row = list.current!.children[first.current] as HTMLElement;
    box.scrollTop += row.getBoundingClientRect().top - box.getBoundingClientRect().top - (box.clientHeight - row.offsetHeight) / 2;
  }, []);
  return (
    <ul ref={list} className="switches check-rows" onKeyDown={rove}>
      {chapters.map(({ title, start }, i) => (
        <li key={start}>
          <button type="button" className="switch-row row-button" aria-current={i === now || undefined} tabIndex={i === now ? 0 : -1} onClick={() => onChoose(start)}>
            <Icon d={ICON.check} size={18} weight={2.6} />
            <span>{title}</span>
            <span>{clock(start)}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}

/** Beside the time: the name of what plays, which opens all of them. */
export function ChaptersMenu({ chapters, position, dragged, shown, onChoose, onOpen }: {
  chapters: Chapter[]; position: Ticking; dragged: number | null; shown: boolean; onChoose: (start: number) => void; onOpen: (open: boolean) => void;
}) {
  const plays = useTicking(position, (now) => chapterAt(chapters, now)), { title } = chapters[dragged === null ? plays : chapterAt(chapters, dragged)]!;
  const rows = (close: () => void) => <ChapterRows chapters={chapters} now={plays} onChoose={(start) => { onChoose(start); close(); }} />;
  return (
    <PlayerPopup
      name="Chapters" says={`Chapter: ${title}`} role="dialog" className="player-chapter" shown={shown} onOpen={onOpen} popup={rows}
      sheet={(close) => (
        <BottomSheet modal label="Chapters" onClose={close}>
          <h2 tabIndex={-1} ref={(el) => el?.setAttribute("autofocus", "")} className="sheet-title">Chapters</h2>
          {rows(close)}
        </BottomSheet>
      )}
    >
      <span className="one-line">{title}</span>{glyph(ONWARD)}
    </PlayerPopup>
  );
}
