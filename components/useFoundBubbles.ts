"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { bubblesOf, type FoundBubble } from "@/lib/pictureText";
import { copyOf, readText, wordsOf } from "./PictureText";

/** A page that was asked about and has no bubbles: Zuke still reads it, found none, or could not read it. */
type Asked = "reads" | "nothing" | { trouble: string };

async function readPage(book: string, page: number, signal: AbortSignal): Promise<FoundBubble[]> {
  const picture = new Image();
  picture.src = `/api/books/${book}/pictures/${page}`;
  await picture.decode().catch(() => { throw new Error("This picture is not on the server\u00a0anymore."); });
  return bubblesOf(await readText(copyOf(picture, picture.naturalWidth, picture.naturalHeight), signal), page, wordsOf());
}

/** The speech bubbles Zuke reads itself, on pages of a manga that came without any. They are there for as long as the book is open. */
export function useFoundBubbles(book: string) {
  const [bubbles, setBubbles] = useState<FoundBubble[]>([]);
  const [asked, setAsked] = useState<ReadonlyMap<number, Asked>>(new Map());
  const closing = useRef<AbortController>(null);
  useEffect(() => {
    const own = (closing.current = new AbortController());
    return () => own.abort();
  }, [book]);

  const reads = useRef(new Set<number>()), last = useRef(Promise.resolve());
  const read = useCallback((pages: number[]) => {
    const { signal } = closing.current!;
    const settle = (page: number, how: Asked | null) => setAsked((all) => { const next = new Map(all); if (how) next.set(page, how); else next.delete(page); return next; });
    // One after another, since the server reads no more than two pictures of a person at once. One that is no longer on screen is read all the same.
    for (const page of pages.filter((p) => !reads.current.has(p))) {
      reads.current.add(page);
      settle(page, "reads");
      last.current = last.current.then(() => readPage(book, page, signal)).then((found) => {
        if (signal.aborted) return;
        setBubbles((all) => [...all, ...found]);
        settle(page, found.length ? null : "nothing");
      }, (err: Error) => { if (!signal.aborted) settle(page, { trouble: err.message }); }).finally(() => reads.current.delete(page));
    }
  }, [book]);
  return { bubbles, asked, read };
}
