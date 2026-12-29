"use client";

import { useRouter } from "next/navigation";
import { Fragment, useEffect, useRef, useState, type ReactNode } from "react";
import { plural } from "@/lib/format";
import type { LibraryPage } from "@/lib/libraryPage";
import { USUAL, withHidden, type SectionId } from "@/lib/sections";
import { findLink, pageForLink } from "@/lib/youtubeIds";
import { api } from "../api";
import { ICON } from "../Icon";
import { putAway, putDeckAway } from "../places";
import { clearStage, inCorner, useInCorner } from "../Stage";
import { useTabs } from "../TabBar";
import { Action, Tool } from "../Tools";
import { Card, Notice, PageTitle } from "../ui";
import { useAction } from "../useAction";
import { choose } from "../usePlaylist";
import { Books } from "./Books";
import { Shelves } from "./Library";
import { LibraryEdit } from "./LibraryEdit";
import { DueDecks, Easiest, LastSongs, Newest, NewWords, PlaylistRow, Surprise, Videos } from "./LibrarySections";
import { SavedShelf } from "./Saved";
import { SongPlaying } from "./Song";

type Listed = LibraryPage & { search: string };

/** The Library page itself. Being here puts an open video away, unless it went on in the corner. */
export function WatchHome(listed: Listed) {
  const cornered = useInCorner();
  // Asked again rather than taken from the last drawing, which was before the video left its own page.
  const ownCards = useTabs().includes("/cards");
  useEffect(() => { if (!inCorner()) { clearStage(); putAway(); if (!ownCards) putDeckAway(); } }, [cornered, ownCards]);
  return <WatchList {...listed} />;
}

/**
 * The search field, with what is under it. What is typed is kept in here, or
 * every section of the page would render at each letter. It stays while the
 * sections are edited, which takes the field away.
 */
function Find({ search, titles, away, children }: {
  search: string;
  /** Whether there is a library to search, rather than only links to open. */
  titles: boolean; away: boolean; children: ReactNode;
}) {
  const router = useRouter();
  const [text, setText] = useState(search);
  useEffect(() => setText(search), [search]);
  const { error, run } = useAction();
  if (away) return null;
  return (
    <div className="columns">
      <Card>
        <form style={{ display: "grid", gap: 10 }} onSubmit={(e) => { e.preventDefault(); void run(async () => {
          const link = findLink(text), page = link && pageForLink(link);
          // Anything else leads to the Log page.
          const opens = page?.startsWith("/watch?") ? page : null;
          if (!opens && (link || !titles)) throw new Error("Paste a link to a YouTube video or\u00a0playlist.");
          const video = opens && new URLSearchParams(opens.slice("/watch".length)).get("v");
          if (video) choose(`youtube:${video}`);
          router.push(opens ?? `/watch?q=${encodeURIComponent(text.trim())}`);
        }); }}>
          <div style={{ display: "flex", gap: 8 }}>
            <input className="field" type={titles ? "search" : "text"} inputMode={titles ? undefined : "url"} autoCapitalize={titles ? undefined : "none"} aria-label={titles ? "Title or YouTube link" : "YouTube link"} placeholder={titles ? "A title, or a YouTube link" : "Paste a YouTube link"} value={text} onChange={(e) => setText(e.target.value)} required />
            <button className="button primary">{titles ? "Find" : "Watch"}</button>
          </div>
          {error && <Notice tone="error">{error}</Notice>}
        </form>
      </Card>
      {children}
    </div>
  );
}

/** What is on the Library page, which also shows from under a video as it is pulled down. */
export function WatchList({ search, ...page }: Listed) {
  const { song, sections, words, cards, libraries } = page;
  const router = useRouter();
  const [editing, setEditing] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  /** Changed at once. What is in a section that was added follows. */
  const [order, setOrder] = useState(page.order);
  const saving = useRef(0), saved = page.order.join();
  // One that was drawn before the last change would put it back for a moment.
  useEffect(() => { if (saving.current === 0) setOrder(saved ? (saved.split(",") as SectionId[]) : []); }, [saved]);
  const change = (shown: SectionId[] | null) => {
    const next = shown && withHidden(shown, order, sections);
    setOrder(next ?? [...USUAL]);
    setProblem(null);
    saving.current++;
    void api("settings", { body: { library: next } }).catch((err: Error) => setProblem(err.message)).then(() => { if (--saving.current === 0) router.refresh(); });
  };
  const name = (id: SectionId) => sections.find((s) => s.id === id)!.name;
  const on = order.filter((id) => sections.some((s) => s.id === id));
  const draw = (id: SectionId) => {
    switch (id) {
      case "continue": return <Shelves search="" several={libraries.length > 1} />;
      case "flashcards": return <DueDecks name={name(id)} apps={cards} />;
      case "saved": return <SavedShelf saved={page.saved} />;
      case "new": return <Newest name={name(id)} tells={!on.includes("continue")} />;
      case "books": return <Books books={page.books} />;
      case "recent": return <Videos name={name(id)} of={page.recent} />;
      case "easy": return <Easiest name={name(id)} />;
      case "words": return <NewWords name={name(id)} words={page.newWords} count={words} />;
      case "songs": return <LastSongs name={name(id)} songs={page.songs} />;
      case "again": return <Videos name={name(id)} of={page.again} none={"Nothing finished over a month\u00a0ago"} />;
      case "surprise": return <Surprise name={name(id)} of={page.surprise} />;
      default: { const list = page.lists.find((l) => `playlist:${l.id}` === id); return list && <PlaylistRow list={list} />; }
    }
  };
  /** Where there is a section for it, that leads there. */
  const links = !editing && [
    cards.length > 0 && (search || !on.includes("flashcards")) && <Action key="cards" icon={ICON.deck} href="/cards">Flashcards</Action>,
    words > 0 && (search || !on.includes("words")) && <Action key="words" icon={ICON.words} href="/words">{plural(words, "word")}</Action>,
  ];
  return (
    <>
      <PageTitle
        note={search || editing || words > 0 ? undefined : "Videos and books opened here are logged automatically. Tap a word to look it\u00a0up."} back={search ? "/watch" : undefined}
        aside={<span className="library-links">{links}{!search && <span className="tools title-tools"><Tool name={editing ? "Done" : "Edit sections"} icon={editing ? ICON.check : ICON.edit} aria-pressed={editing} onClick={() => setEditing(!editing)} /></span>}</span>}
      >Library</PageTitle>
      {editing && <>{problem && <div style={{ marginBottom: 12 }}><Notice tone="error">{problem}</Notice></div>}<LibraryEdit order={on} sections={sections} onOrder={change} /></>}
      <Find search={search} titles={libraries.length > 0} away={editing}>
        {search ? libraries.length > 0 && <Shelves search={search} several={libraries.length > 1} /> : <><SongPlaying first={song} />{on.map((id) => <Fragment key={id}>{draw(id)}</Fragment>)}</>}
      </Find>
    </>
  );
}
