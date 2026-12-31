"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { chapterName, lettersIn, sentenceAround, type BookLine, type linkedPlace } from "@/lib/bookText";
import type { OpenBook, OpenChapter } from "@/lib/books";
import type { Ruby } from "@/lib/ruby";
import { languageName } from "@/lib/languages";
import type { VocabularyWord } from "@/lib/vocabulary";
import { api } from "../api";
import { Back } from "../Back";
import { BookContents } from "../BookContents";
import { BookPages, type PagesHandle } from "../BookPages";
import { BookText, type TextHandle, type Where } from "../BookText";
import { BottomSheet } from "../BottomSheet";
import { ICON } from "../Icon";
import { nearestWord, read, useHeldPlace, useInView, useLookup, useMarker, useParts, useSheetFrame, Words } from "../Lookup";
import { putAway } from "../places";
import { Action, Tool } from "../Tools";
import { SENT_ALONG } from "../textWords";
import { LettersIcon, TranscriptOptions, useFurigana, useTextSize } from "../TranscriptOptions";
import { Card, Notice } from "../ui";
import { useFoundBubbles } from "../useFoundBubbles";
import { useMedia } from "../useMedia";
import { placeToGoOn, useReading, type BookPlace, type OnScreen } from "../useReading";
import { ShareRing, useVocabulary, VideoWords } from "../VideoWords";
import { ViewingStatus } from "../ViewingStatus";

/** As in the styles: beside the text there is room for the contents, or for what was looked up. */
const BESIDE = "(min-width: 820px) and (min-aspect-ratio: 1/1)";

/** The readings the book itself has, and ours where it has none. */
function withOwn(line: BookLine, ours: Ruby[] | undefined): Ruby[] | undefined {
  const own = line.rubies;
  if (!own?.length || !ours?.length) return own?.length ? own : ours;
  return [...own, ...ours.filter(([at, length]) => !own.some(([from, long]) => at < from + long && at + length > from))].sort((a, b) => a[0] - b[0]);
}

type Start = BookPlace & Where;

/** A book or a manga with a dictionary behind every word. `asked` is where a link led to, and otherwise it goes on where it was left. */
export function Book({ book, first, asked, languages }: { book: OpenBook; first: OpenChapter; asked: ReturnType<typeof linkedPlace> | null; languages: string[] }) {
  const router = useRouter();
  const manga = book.kind === "manga";
  const [language, setLanguage] = useState(book.language);
  const [open, setOpen] = useState<{ chapter: OpenChapter; start: Start }>({ chapter: first, start: asked === null ? { chapter: book.chapter, place: book.place, resume: true } : { chapter: first.number, place: asked.place, found: true } });
  const { chapter, start } = open, { lines: own } = chapter;
  const { bubbles: found, asked: askedPages, read: readPages } = useFoundBubbles(book.id);
  /** What Zuke read comes after what the book has. Only that is counted, and is what the list of words is about. */
  const lines = useMemo(() => (found.length ? [...own, ...found] : own), [own, found]);
  const [visiting, setVisiting] = useState(asked !== null && book.at > 0);
  const [menu, setMenu] = useState<"contents" | "words" | "options" | null>(null);
  const [bubble, setBubble] = useState<number | null>(asked?.bubble ?? null);
  const [pages, setPages] = useState<number[]>([]);
  const [trouble, setTrouble] = useState<{ message: string; to: Start } | null>(null);
  // The address only leads there once, or loading the page again would jump back to it.
  useEffect(() => { if (asked !== null) router.replace(`/read?b=${book.id}`, { scroll: false }); }, [asked, router, book.id]);

  const list = useRef<HTMLDivElement>(null), ruler = useRef<HTMLDivElement>(null);
  const textHandle = useRef<TextHandle>(null), pagesHandle = useRef<PagesHandle>(null);
  const screen = useRef<() => OnScreen | null>(() => null);
  const [frame, followSheet] = useSheetFrame(list);

  const text = useTextSize();
  const address = language === "ja" ? `book=${book.id}&chapter=${chapter.number}` : undefined;
  const vocabulary = useVocabulary(address, own, true);
  /** Those on the pages that are on screen, whose words come along with every turn of a page. A whole volume could be too much at once. */
  const here = useMemo(() => found.filter((b) => pages.includes(b.page)), [found, pages]);
  const foundWords = useVocabulary(language === "ja" ? SENT_ALONG : undefined, here);
  const { hold, restore } = useHeldPlace(list, () => list.current?.querySelector<HTMLElement>(`[data-line="${screen.current()?.place}"]`));
  // The pages of a manga have theirs in the picture.
  const furigana = useFurigana(own, language, hold, vocabulary.known, manga ? undefined : { book: book.id, chapter: chapter.number });
  const foundKana = useFurigana(here, language, hold, foundWords.known).rubies;
  const rubies = useMemo(() => [
    ...own.map((l, i) => (language === "ja" && furigana.mode === "off" ? undefined : withOwn(l, furigana.rubies?.[i]))),
    ...found.map((b) => foundKana?.[here.indexOf(b)]),
  ], [own, language, furigana.mode, furigana.rubies, found, here, foundKana]);
  useLayoutEffect(restore, [restore, text.size, rubies]);

  // The server draws this too, where there is no address and nothing to save.
  const cite = useCallback((line: BookLine, number: number) => ({ title: book.title, url: `${globalThis.location?.origin ?? ""}/read?b=${book.id}&ch=${chapter.number}&${number < own.length ? `p=${number}` : `page=${line.page}`}`, image_url: null }), [book, chapter, own]);
  const sentenceIn = useCallback((text: string, from: number, to: number) => (manga ? text : sentenceAround(text, from, to, language).text), [manga, language]);
  const { canLookUp, picked, pick, close, matched, looking, word, error, segmenter, saveFromList, isSaved, saved, marks } = useLookup({ lines, language, cite, sentenceIn, rubies, frame });
  const marker = useMarker({ lines: own, language, words: vocabulary.words, at: address }, saved), foundMarker = useMarker({ lines: here, language, words: foundWords.words, at: SENT_ALONG }, saved);

  const chapters = useRef(new Map([[first.number, Promise.resolve(first)]]));
  const load = useCallback((number: number) => {
    const known = chapters.current.get(number) ?? api<OpenChapter>(`books/${book.id}/chapters/${number}`);
    chapters.current.set(number, known);
    known.catch(() => chapters.current.delete(number));
    return known;
  }, [book.id]);
  const showing = useRef(open);
  showing.current = open;
  const asks = useRef(0);
  const turnTo = useCallback(async (to: Start) => {
    const request = ++asks.current;
    setTrouble(null);
    try {
      const chapter = await load(to.chapter);
      if (request !== asks.current) return;
      close();
      setBubble(null);
      if (chapter.number !== showing.current.chapter.number) setOpen({ chapter, start: to });
      else if (manga) pagesHandle.current?.show(to.place);
      else textHandle.current?.show(to);
    } catch (err) {
      if (request === asks.current) setTrouble({ message: (err as Error).message, to });
    }
  }, [load, close, manga]);
  // This page can know the place better than the server did as it drew it.
  const goOn = useCallback(() => {
    const place = placeToGoOn(book);
    if (place !== book) void turnTo({ ...place, resume: true });
  }, [book, turnTo]);
  const begun = useRef(false);
  useEffect(() => { if (!begun.current && asked === null) goOn(); begun.current = true; }, [asked, goOn]);

  const tracked = languages.includes(language);
  const reading = useReading({ book, chapter: chapter.number, tracked, visiting, screen, onMoved: (to) => void turnTo(to) });
  const away = visiting && !reading.settled;

  const place = reading.place ?? start.place;
  const before = useMemo(() => { let sum = 0; return [...own.map((l) => { const at = sum; sum += lettersIn(l.text); return at; }), sum]; }, [own]);
  const whole = Math.max(1, book.letters), earlier = useMemo(() => book.chapters.slice(0, chapter.number).reduce((sum, c) => sum + c.letters, 0), [book, chapter]);
  const percent = Math.floor(((earlier + (before[place] ?? 0)) / whole) * 100);
  const next = manga ? undefined : book.chapters[chapter.number + 1];
  // Ready before somebody gets to the end, so the next chapter opens at once.
  const soon = Boolean(next) && place > own.length * 0.6;
  useEffect(() => { if (soon) load(chapter.number + 1).catch(() => {}); }, [soon, load, chapter]);

  useInView(list, picked, (box) => { const row = box.querySelector<HTMLElement>(`[data-line="${picked!.line}"]`); return row?.querySelector<HTMLElement>('[data-active="true"]') ?? row; });
  const onPick = useCallback<typeof pick>((line, index, from) => { setMenu(null); pick(line, index, from); }, [pick]);
  const drawing = useMemo(() => ({ book: book.id, pictures: book.pictures, language, segmenter, marker, lookup: canLookUp, onPick }), [book, language, segmenter, marker, canLookUp, onPick]);
  const onBubble = useCallback((line: number | null) => { close(); setBubble(line); if (line !== null) setMenu(null); }, [close]);
  const rightToLeft = language === "ja";
  const blank = useMemo(() => { const written = new Set(lines.map((l) => l.page)); return manga && language === "ja" ? pages.filter((p) => !written.has(p)) : []; }, [manga, language, lines, pages]);
  const how = blank.map((p) => askedPages.get(p)), reads = how.includes("reads"), failed = how.find((h) => typeof h === "object");
  // For a moment, in the place of what is said about the page otherwise, for the page itself to stay where it is.
  const nothing = blank.length > 0 && how.every((h) => h === "nothing"), [saysNothing, setSaysNothing] = useState(false);
  useEffect(() => {
    setSaysNothing(nothing);
    if (!nothing) return;
    const timer = setTimeout(() => setSaysNothing(false), 4000);
    return () => clearTimeout(timer);
  }, [nothing]);

  /** A word of the list opens over it, and once it is closed the list is there again, unless it is a bubble that opened. */
  const wordsPlace = useRef({ top: 0, all: false });
  const wordsTall = useRef(false);
  const openFromList = (w: VocabularyWord) => {
    const [line, index] = [w.spots[0]!, w.spots[1]!];
    if (manga) { setMenu(null); pagesHandle.current?.show(lines[line]!.page!); setBubble(line); }
    pick(line, index);
  };
  const resize = (by: number) => { hold.current(); text.change(by); };
  const toggle = (which: NonNullable<typeof menu>) => { close(); setBubble(null); setMenu(menu === which ? null : which); };

  const beside = useMedia(BESIDE);
  const contents = (
    <BookContents
      book={book} chapter={chapter.number} page={manga ? (pages[0] ?? start.place) : null} rightToLeft={rightToLeft} language={language} languages={languages} onLanguage={setLanguage}
      onChapter={(number) => { setMenu(null); setVisiting(false); void turnTo({ chapter: number, place: 0 }); }} onPage={(page) => pagesHandle.current?.show(page)}
      onDeleted={() => { putAway(); router.replace("/watch"); router.refresh(); }}
    />
  );
  /** A sheet can cover all of the text, never the way back. */
  const top = () => frame.current!.querySelector(".book-head")!.getBoundingClientRect().bottom + 8;
  // Each has a key, because how far one was pulled up is not for the next.
  const sheet = bubble !== null && lines[bubble] ? (
    <BottomSheet key="bubble" label="Dictionary" about={`${bubble}`} grows={{ top }} onSlide={followSheet} onClose={() => onBubble(null)}>
      <Bubble line={lines[bubble]!} rubies={rubies[bubble]} size={text.size} picked={picked?.line === bubble ? picked.index : null} matched={matched} looking={looking} drawing={bubble < own.length ? drawing : { ...drawing, marker: foundMarker }} onPick={(index, from) => pick(bubble, index, from)} />
      {word}
    </BottomSheet>
  ) : picked && !manga ? (
    <BottomSheet key="word" label="Dictionary" about={`${picked.line}/${picked.index}`} grows={{ top }} onSlide={followSheet} onClose={close}>{word}</BottomSheet>
  ) : menu === "words" && vocabulary.words ? (
    <BottomSheet key="words" label="Words" about="words" grows={{ top, anywhere: true, kept: wordsTall }} onSlide={followSheet} onClose={() => { wordsTall.current = false; setMenu(null); }}>
      <VideoWords vocabulary={vocabulary} language={language} isSaved={isSaved} error={error} place={wordsPlace} onOpen={openFromList} onSave={(w) => void saveFromList(w)} />
    </BottomSheet>
  ) : menu === "options" ? (
    <BottomSheet key="options" label="Text options" about="options" grows={{ top }} onSlide={followSheet} onClose={() => setMenu(null)}>
      <TranscriptOptions text={{ larger: text.largest ? undefined : () => resize(1), smaller: text.smallest ? undefined : () => resize(-1) }} marks={marks} furigana={language === "ja" ? furigana : null} />
    </BottomSheet>
  ) : menu === "contents" && !beside ? (
    <BottomSheet key="contents" label="Contents" about="contents" grows={{ top, anywhere: true }} onSlide={followSheet} onClose={() => setMenu(null)}>{contents}</BottomSheet>
  ) : null;

  return (
    <div ref={frame} className="watch book" data-kind={book.kind} data-lookup={sheet ? true : undefined}>
      <div ref={ruler} className="book-ruler" aria-hidden />
      <header className="book-head">
        <div style={{ display: "flex", alignItems: "center" }}>
          <Back href="/watch" />
          <h1 className="one-line" title={book.title} lang={language} style={{ fontSize: 17, flex: 1 }}>{book.title}</h1>
          <span className="book-tools">
            {vocabulary.share !== null && <Tool name={`${vocabulary.share}% known`} className="pop-in" aria-expanded={menu === "words"} onClick={() => toggle("words")}><ShareRing share={vocabulary.share} /></Tool>}
            {blank.length > 0 && <Tool name={reads ? "Reading the picture" : "Read text in the picture"} icon={reads ? undefined : ICON.readPicture} aria-busy={reads || undefined} onClick={() => readPages(blank)}><span className="ring" /></Tool>}
            {!beside && <Tool name="Contents" icon={ICON.contents} aria-expanded={menu === "contents"} onClick={() => toggle("contents")} />}
            {(book.letters > 0 || found.length > 0) && <Tool name="Text options" aria-expanded={menu === "options"} onClick={() => toggle("options")}><LettersIcon /></Tool>}
          </span>
        </div>
        <div className="book-facts">
          {saysNothing ? <span role="status">No text found on {blank.length > 1 ? "these" : "this"}{"\u00a0"}page{blank.length > 1 && "s"}.</span> : away ? <Action icon={ICON.back} style={{ marginBlock: -10 }} onClick={() => { setVisiting(false); void turnTo({ ...placeToGoOn(book), resume: true }); }}>Back to your{"\u00a0"}place</Action> : (
            <>
              {manga ? <span>{pages.length > 1 ? "Pages" : "Page"}{"\u00a0"}{pages.length ? pages.map((p) => p + 1).join("\u2013") : start.place + 1} of{"\u00a0"}{book.pictures.length}</span> : (
                <>
                  {book.chapters.length > 1 && <span className="one-line" lang={language}>{chapterName(book.chapters[chapter.number]?.title ?? null, chapter.number)}</span>}
                  <span>{percent}%</span>
                </>
              )}
            </>
          )}
          <span style={{ flex: 1 }} />
          <ViewingStatus viewing={reading} uncounted={tracked ? null : `${languageName(language)}, not\u00a0counted`} waiting={"Logs after\u00a030s"} />
        </div>
      </header>
      <Card style={{ padding: 0, borderWidth: "var(--border)", borderRadius: "var(--round)", overflow: "hidden" }}>
        {trouble && <div style={{ padding: "0 14px 8px" }}><Notice tone="error">{trouble.message} <button type="button" className="link" onClick={() => void turnTo(trouble.to)}>Try{"\u00a0"}again</button></Notice></div>}
        {failed && <div style={{ padding: "0 14px 8px" }}><Notice tone="error">{failed.trouble} <button type="button" className="link" onClick={() => readPages(blank)}>Try{"\u00a0"}again</button></Notice></div>}
        {manga ? (
          <BookPages key={book.id} book={book.id} lines={lines} counted={own.length} pictures={book.pictures} title={book.title} language={language} rightToLeft={rightToLeft} start={start.place} bubble={bubble} onBubble={onBubble} onPage={setPages} screen={screen} handle={pagesHandle} ruler={ruler} />
        ) : (
          <BookText
            key={chapter.number} chapter={chapter.number} lines={own} rubies={rubies} size={text.size} chosen={{ picked, matched, looking }} screen={screen} list={list} handle={textHandle} start={start} drawing={drawing}
            after={
              <footer lang="en" className="book-end">
                {next ? (
                  <>
                    <button type="button" className="button" onClick={() => { setVisiting(false); void turnTo({ chapter: chapter.number + 1, place: 0 }); }}>Next chapter</button>
                    <span className="one-line" lang={language}>{chapterName(next.title, chapter.number + 1)}</span>
                  </>
                ) : <span>The end of the{"\u00a0"}book</span>}
              </footer>
            }
          />
        )}
      </Card>
      {sheet ?? (beside && <Card style={{ padding: "12px 16px", minHeight: 0, overflowY: "auto" }}>{contents}</Card>)}
    </div>
  );
}

/** What is in a speech bubble, large enough to tap its words. */
function Bubble({ line, rubies, size, picked, matched, looking, drawing: { language, segmenter, marker, lookup }, onPick }: {
  line: BookLine; rubies: Ruby[] | undefined; size: number; picked: number | null; matched: [number, number] | null; looking: boolean;
  drawing: Pick<Parameters<typeof BookText>[0]["drawing"], "language" | "segmenter" | "marker" | "lookup">; onPick: (index: number, from?: HTMLElement) => void;
}) {
  const parts = useParts(line.text, rubies, language, segmenter, marker);
  return (
    <p className="passage bubble-text" lang={language} data-read={rubies?.length ? true : undefined} data-looking={looking || undefined} style={{ "--size": `${size}px` } as React.CSSProperties} onClick={(e) => { const hit = lookup && nearestWord(e); if (hit) onPick(Number(hit.dataset.index)); }}>
      {lookup ? <Words parts={parts} rubies={rubies} picked={picked} matched={matched} onPick={onPick} /> : read({ text: line.text, index: 0 }, rubies)}
    </p>
  );
}
