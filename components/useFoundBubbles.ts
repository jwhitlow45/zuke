"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { bubblesOf, type FoundBubble } from "@/lib/pictureText";
import { copyOf, readText } from "./readText";

/** A page that was asked about and has no bubbles: Zuke still reads it, found none, or could not read it. */
type Asked = "reads" | "nothing" | { trouble: string };

/** How long it says that there is no text. */
const SAID_FOR = 4000;

async function readPage(book: string, page: number, signal: AbortSignal): Promise<FoundBubble[]> {
  signal.throwIfAborted();
  const picture = new Image();
  picture.src = `/api/books/${book}/pictures/${page}`;
  await picture.decode().catch(() => { throw new Error("This picture is not on the server\u00a0anymore."); });
  signal.throwIfAborted();
  return bubblesOf(await readText(copyOf(picture, picture.naturalWidth, picture.naturalHeight), signal), page);
}

/**
 * The speech bubbles Zuke reads itself, on pages of a manga that came without any. They are there for as long as the book
 * is open. `wordless` are the pages on screen that came without, and `blank` those of them that still have none.
 */
export function useFoundBubbles(book: string, wordless: number[]) {
  const [bubbles, setBubbles] = useState<FoundBubble[]>([]);
  const [asked, setAsked] = useState<ReadonlyMap<number, Asked>>(new Map());
  const closing = useRef<AbortController>(null);
  useEffect(() => {
    const own = (closing.current = new AbortController());
    return () => own.abort();
  }, [book]);

  const blank = useMemo(() => wordless.filter((p) => !bubbles.some((b) => b.page === p)), [wordless, bubbles]);
  const how = blank.map((p) => asked.get(p)), nothing = blank.length > 0 && how.every((h) => h === "nothing");
  const [saysNothing, setSaysNothing] = useState(false);
  useEffect(() => {
    setSaysNothing(nothing);
    if (!nothing) return;
    const timer = setTimeout(() => setSaysNothing(false), SAID_FOR);
    return () => clearTimeout(timer);
  }, [nothing]);

  const busy = useRef(new Set<number>()), last = useRef(Promise.resolve());
  const read = useCallback(() => {
    const { signal } = closing.current!;
    const settle = (page: number, how: Asked | null) => setAsked((all) => { const next = new Map(all); if (how) next.set(page, how); else next.delete(page); return next; });
    // One after another, since the server reads no more than two pictures of a person at once. One that is no longer on screen is read all the same.
    for (const page of blank.filter((p) => !busy.current.has(p))) {
      busy.current.add(page);
      settle(page, "reads");
      last.current = last.current.then(() => readPage(book, page, signal)).then((found) => {
        if (signal.aborted) return;
        setBubbles((all) => [...all, ...found]);
        settle(page, found.length ? null : "nothing");
      }, (err: Error) => { if (!signal.aborted) settle(page, { trouble: err.message }); }).finally(() => busy.current.delete(page));
    }
  }, [book, blank]);
  return { bubbles, blank, reads: how.includes("reads"), trouble: how.find((h) => typeof h === "object")?.trouble, saysNothing, read };
}
