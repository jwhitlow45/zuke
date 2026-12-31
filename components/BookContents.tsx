"use client";

import { useEffect, useRef, useState } from "react";
import { chapterName } from "@/lib/bookText";
import type { OpenBook } from "@/lib/books";
import { plural } from "@/lib/format";
import { chapterKey } from "@/lib/items";
import { languageName } from "@/lib/languages";
import { C } from "@/lib/theme";
import { api } from "./api";
import { useShares } from "./shares";
import { Pick, RemoveTool } from "./Tools";
import { Notice } from "./ui";
import { useAction } from "./useAction";

/** What a book is, the way around in it, and the way to get rid of it. */
export function BookContents({ book, chapter, page, rightToLeft, language, languages, onChapter, onPage, onLanguage, onDeleted }: {
  book: OpenBook; chapter: number;
  /** For a manga, which has pages and no chapters. */
  page: number | null; rightToLeft: boolean;
  language: string; languages: string[];
  onChapter: (number: number) => void; onPage: (page: number) => void; onLanguage: (language: string) => void; onDeleted: () => void;
}) {
  const several = page === null && book.chapters.length > 1;
  const key = (n: number) => chapterKey(book.id, n);
  const shares = useShares(several && language === "ja" ? book.chapters.map((_, n) => key(n)) : []);
  const { busy, error, run } = useAction();
  const [asking, setAsking] = useState(false);
  const here = useRef<HTMLLIElement>(null);
  useEffect(() => {
    const row = here.current, box = row?.closest<HTMLElement>(".sheet-body, .book-aside");
    // Moves only this list. scrollIntoView would also drag the page.
    if (row && box) box.scrollTop += row.getBoundingClientRect().top - box.getBoundingClientRect().top - box.clientHeight / 3;
  }, []);
  const choices = [...new Set([language, ...languages])];
  return (
    <div>
      <div style={{ paddingRight: "var(--close-room, 46px)" }}>
        <strong style={{ display: "block", fontSize: 18, lineHeight: 1.3, overflowWrap: "anywhere" }} lang={language}>{book.title}</strong>
        {book.author && <span style={{ fontSize: 14, color: C.muted }}>{book.author}</span>}
      </div>
      {page !== null && (
        <input
          type="range" aria-label="Page" aria-valuetext={`Page ${page + 1} of ${book.pictures.length}`} min={0} max={book.pictures.length - 1} value={page} dir={rightToLeft ? "rtl" : "ltr"}
          onChange={(e) => onPage(Number(e.target.value))} style={{ marginTop: 8 }}
        />
      )}
      {several && (
        <ul className="rows first-plain" style={{ marginTop: 6 }}>
          {book.chapters.map((c, n) => (
            <li key={n} ref={n === chapter ? here : undefined}>
              <button type="button" className="tap-row row-button chapter" aria-current={n === chapter || undefined} onClick={() => onChapter(n)}>
                <span className="one-line" lang={language}>{chapterName(c.title, n)}</span>
                {shares.has(key(n)) && <small>{shares.get(key(n))}%{"\u00a0"}known</small>}
              </button>
            </li>
          ))}
        </ul>
      )}
      {(choices.length > 1) && (
        <Pick label="Language" value={languageName(language)}>
          <select aria-label="Language" value={language} disabled={busy} onChange={(e) => { const to = e.target.value; void run(async () => { await api(`books/${book.id}`, { method: "PATCH", body: { language: to } }); onLanguage(to); }); }}>
            {choices.map((l) => <option key={l} value={l}>{languageName(l)}</option>)}
          </select>
        </Pick>
      )}
      {error && <Notice tone="error">{error}</Notice>}
      <div className="panel-line" style={{ color: C.muted }}>
        <span role="status" style={{ fontSize: 14 }}>{asking ? "Confirm? What you read stays in\u00a0History." : book.letters ? plural(book.letters, "character") : plural(book.pictures.length, "page")}</span>
        <RemoveTool verb="Delete" of={book.title} onAsk={setAsking} disabled={busy} onRemove={() => void run(async () => { await api(`books/${book.id}`, { method: "DELETE" }); onDeleted(); })} />
      </div>
    </div>
  );
}
