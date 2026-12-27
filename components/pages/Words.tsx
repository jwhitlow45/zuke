"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { escapeHtml } from "@/lib/cards";
import { clock, plural, together } from "@/lib/format";
import { languageName } from "@/lib/languages";
import type { whereSaid } from "@/lib/said";
import { C } from "@/lib/theme";
import type { DeckFilter, WordDeck, WordView } from "@/lib/words";
import { Aloud } from "../Aloud";
import { api } from "../api";
import { Icon, ICON } from "../Icon";
import { SaveFile } from "../SaveFile";
import { say } from "../say";
import { Quiet } from "../Lively";
import { AudioButton, audioNote, MarkButton } from "../MarkButton";
import { hush } from "../Stage";
import { Action, Actions, OpenRow, RemoveTool, Tool } from "../Tools";
import { Card, Notice, PageTitle, Readings, RowMark } from "../ui";
import { Unfold } from "../Unfold";
import { removes } from "../WordCard";
import { useAction } from "../useAction";

function Sentence({ word }: { word: WordView }) {
  const at = word.matched ? word.sentence.indexOf(word.matched) : -1;
  if (at < 0) return <>{word.sentence}</>;
  return <>{word.sentence.slice(0, at)}<mark style={{ background: "none", color: C.accent, fontWeight: 600 }}>{word.matched}</mark>{word.sentence.slice(at + word.matched!.length)}</>;
}

/** Opens the AnkiMobile app with the card filled in. It has no share target, only this address. */
function ankiMobile(w: WordView): string {
  // Anki reads fields as HTML, so a < in a meaning would hide what follows it.
  const back = [w.reading, w.meaning, w.sentence, w.url].flatMap((s) => (s ? [escapeHtml(s)] : [])).join("<br><br>").replace(/\n/g, "<br>");
  const fields = { type: "Basic", deck: "Default", fldFront: escapeHtml(w.word), fldBack: back, tags: "zuke", "x-success": location.href };
  return `anki://x-callback-url/addnote?${Object.entries(fields).map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join("&")}`;
}

/** Plays the sentence as it was said in the video. */
function Listen({ word: w }: { word: WordView }) {
  const audio = useRef<HTMLAudioElement>(null);
  const [playing, setPlaying] = useState(false);
  /** Starts the video in the corner again, which would otherwise talk over the sentence. */
  const carryOn = useRef<(() => void) | null>(null);
  const over = () => { carryOn.current?.(); carryOn.current = null; };
  useEffect(() => over, []);
  const toggle = () => {
    const el = audio.current!;
    if (playing) return el.pause();
    el.currentTime = 0;
    void el.play().catch(() => setPlaying(false));
  };
  const label = playing ? "Stop" : "Listen to the sentence";
  return (
    <>
      <Tool name={label} icon={playing ? ICON.pause : ICON.headphones} onClick={toggle} />
      <audio ref={audio} src={`/api/words/${w.id}/audio`} preload="none" onPlay={() => { carryOn.current ??= hush(); setPlaying(true); }} onPause={() => { over(); setPlaying(false); }} />
    </>
  );
}

/** How many lines of a video show before somebody asks for all. */
const AT_FIRST = 2, VIDEOS_AT_FIRST = 3;

/** Every other time the word came up in what was watched or read, each a tap away. Found when the word is opened, since it takes a look through everything. */
function SaidElsewhere({ word: w }: { word: WordView }) {
  const [said, setSaid] = useState<Awaited<ReturnType<typeof whereSaid>>>(null);
  const [open, setOpen] = useState(false);
  const [all, setAll] = useState(false);
  useEffect(() => {
    let gone = false;
    // The word is all there without it.
    api<NonNullable<typeof said>>(`words/${w.id}/said`).then((r) => { if (!gone) setSaid(r); }, () => {});
    return () => { gone = true; };
  }, [w.id]);
  const videos = said?.videos ?? [], times = videos.reduce((sum, v) => sum + v.times, 0);
  const shown = all ? videos : videos.slice(0, VIDEOS_AT_FIRST).map((v) => ({ ...v, lines: v.lines.slice(0, AT_FIRST) }));
  const hidden = videos.flatMap((v) => v.lines).length - shown.flatMap((v) => v.lines).length;
  return (
    <Unfold open={times > 0}>
      <button type="button" className="more" aria-expanded={open} onClick={() => setOpen(!open)}>{videos.some((v) => v.written) ? "Comes up" : "Said"} {times} more {times === 1 ? "time" : "times"}<RowMark d={ICON.more} /></button>
      <Unfold open={open}>
        {shown.map((v) => (
          <div key={v.url} style={{ marginBottom: 8 }}>
            <p style={{ display: "flex", gap: 10, fontSize: 13, color: C.muted }}>
              <span className="one-line" style={{ flex: 1 }}>{v.series ? `${v.series}, ${v.title}` : v.title}</span>
              {videos.length > 1 && <span><span aria-hidden>×{v.times}</span><span className="sr-only">{plural(v.times, "time")}</span></span>}
            </p>
            <ul>
              {v.lines.map((l) => (
                <li key={l.at}>
                  {/* A moment early, so the line does not begin before the sound does. */}
                  <Link href={v.written ? `${v.url}&p=${l.at}` : v.timeless ? v.url : `${v.url}&t=${Math.max(0, Math.floor(l.at) - 1)}s`} prefetch={false} className="tap-row said-line" data-written={(v.written && l.page === undefined) || v.timeless}>
                    {(v.written ? l.page !== undefined : !v.timeless) && <span style={{ fontSize: 13, color: C.muted, fontVariantNumeric: "tabular-nums" }}>{v.written ? `p.\u00a0${l.page! + 1}` : clock(l.at)}</span>}
                    <span lang={w.language} style={{ fontSize: 16 }}>{l.text.slice(0, l.from)}<mark style={{ background: "none", color: C.accent, fontWeight: 600 }}>{l.text.slice(l.from, l.from + l.length)}</mark>{l.text.slice(l.from + l.length)}</span>
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        ))}
        {hidden > 0 && <button type="button" className="more" onClick={() => setAll(true)}>{hidden} more<RowMark d={ICON.more} /></button>}
        {said && said.waiting > 0 && <p style={{ fontSize: 13, color: C.muted }}>{plural(said.waiting, "watched video")} still to look{"\u00a0"}through.</p>}
      </Unfold>
    </Unfold>
  );
}

function Row({ word: w, showLanguage, phone, deckName }: { word: WordView; showLanguage: boolean; phone: "ios" | "share" | null; deckName: (deck: string) => string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [removing, setRemoving] = useState(false);
  // Opened from the Library page, which leads to one of them.
  useEffect(() => { if (location.hash === `#${w.id}`) setOpen(true); }, [w.id]);
  const { busy, error, run } = useAction();
  /** Shown at once. The list itself follows, since the same word saved from another sentence changes with it. */
  const [marked, setMarked] = useState(w.highlighted);
  useEffect(() => setMarked(w.highlighted), [w.highlighted]);
  const mark = () => {
    setMarked(!marked);
    void run(async () => {
      await api(`words/${w.id}/highlight`, { body: { on: !marked } }).catch((err: unknown) => { setMarked(marked); throw err; });
      router.refresh();
    });
  };
  const [onCard, setOnCard] = useState(w.on_card);
  useEffect(() => setOnCard(w.on_card), [w.on_card]);
  /** Said only after a tap, since the button alone does not show what happens to the card. */
  const [changed, setChanged] = useState(false);
  const switchAudio = () => {
    setOnCard(!onCard);
    setChanged(true);
    void run(async () => {
      await api(`words/${w.id}/audio`, { body: { on: !onCard } }).catch((err: unknown) => { setOnCard(onCard); setChanged(false); throw err; });
      router.refresh();
    });
  };
  // Zuke can have another address by now than when the word was saved.
  const inBook = /^https?:\/\/[^/]+(\/read\?b=.+)/.exec(w.url ?? "")?.[1];
  const inSong = /^https?:\/\/[^/]+(\/watch\?s=.+)/.exec(w.url ?? "")?.[1];
  const failed = w.sent.find((s) => s.error);
  const done = w.sent.filter((s) => !s.error).map((s) => s.name);
  // The deck says more than the app, when there is only one of each.
  const places = w.sent.filter((s) => !s.error).map((s, _, all) => (all.length === 1 && s.deck ? deckName(s.deck) : s.name));
  return (
    <OpenRow
      id={w.id}
      open={open} onToggle={() => { setOpen(!open); setRemoving(false); setChanged(false); }}
      head={<>
        <span style={{ display: "flex", alignItems: "baseline", gap: 10 }}>
          <span className="word-head" lang={w.language}>
            <strong style={{ fontSize: 19 }}>{w.word}</strong>
            {w.reading && <span style={{ fontSize: 14 }}><Readings of={w.reading} /></span>}
          </span>
          <span className="one-line" style={{ marginLeft: "auto", flex: "none", maxWidth: "45%", fontSize: 13, color: failed ? C.danger : done.length ? C.good : C.muted }}>{failed ? "No card" : places.length ? `In ${places.join(", ")}` : showLanguage ? languageName(w.language) : null}</span>
        </span>
        <span className={open ? undefined : "one-line"} style={{ fontSize: 15, whiteSpace: open ? "pre-line" : undefined }}>{open ? w.meaning : w.meaning.split("\n")[0]}</span>
        {w.sentence && <span lang={w.language} className={open ? undefined : "one-line"} style={{ fontSize: 15, color: C.muted }}><Sentence word={w} /></span>}
      </>}
    >
      {failed && <Notice tone="error">{failed.name}: {failed.error}</Notice>}
      {error && <Notice tone="error">{error}</Notice>}
      {w.audio_error && <p style={{ fontSize: 14, color: C.muted }}>No audio. {w.audio_error}</p>}
      <Actions
        tools={<>
          {w.audio && <Listen word={w} />}
          {onCard !== null && <AudioButton on={onCard} onClick={switchAudio} />}
          <MarkButton on={marked} onClick={mark} />
          {phone && <Tool name="Share" icon={ICON.share} onClick={() => void navigator.share({ title: w.word, text: [w.reading, w.meaning, w.sentence].filter(Boolean).join("\n") }).catch(() => {})} />}
          {/* A card can have years of reviews, so losing one takes a second tap. */}
          <RemoveTool ask={done.length > 0} disabled={busy} onAsk={setRemoving} onRemove={() => void run(async () => { await api(`words/${w.id}`, { method: "DELETE" }); say("Removed"); router.refresh(); })} />
        </>}
      >
        {inBook ? <Action icon={ICON.book} href={inBook}>Read again</Action> : inSong ? <Action icon={ICON.song} href={inSong}>See lyrics</Action> : w.url && <Action icon={ICON.play} href={w.url.replace("https://www.youtube.com/watch?v=", "/watch?v=")}>Watch again</Action>}
        {/* Only while no app has its card, or this would make a second one. */}
        {phone === "ios" && done.length === 0 && <Action icon={ICON.plus} href={ankiMobile(w)}>AnkiMobile</Action>}
      </Actions>
      <Unfold open={changed && onCard !== null && !removing}><Aloud style={{ paddingBottom: 8, fontSize: 14, color: C.muted }}>{audioNote(onCard === true)}</Aloud></Unfold>
      <SaidElsewhere word={w} />
      {removing && <Aloud style={{ fontSize: 14, color: C.muted }}>{removes(done)}</Aloud>}
    </OpenRow>
  );
}

const leafOf = (deck: string) => deck.split("::").at(-1)!;
const deckKey = (d: DeckFilter) => `${d.connection}\n${d.deck}`;
/** A deck by its last part, unless another deck of these ends the same way. */
const namer = (names: string[]) => (name: string) => (names.filter((o) => leafOf(o) === leafOf(name) && o !== name).length ? name.split("::").join(" \u203a ") : leafOf(name));

/** Every deck saved words went into. */
function DeckSelect({ decks, only, fromDecks, deckName }: { decks: WordDeck[]; only: DeckFilter | null; fromDecks: boolean; deckName: (deck: string) => string }) {
  const router = useRouter();
  const all = only && !decks.some((d) => deckKey(d) === deckKey(only)) ? [...decks, { ...only, app: "", name: only.deck, words: 0 }] : decks;
  const label = (d: WordDeck) => deckName(d.name);
  const apps = [...new Set(all.map((d) => d.app))];
  const options = (list: WordDeck[]) => list.map((d) => <option key={deckKey(d)} value={deckKey(d)}>{label(d)}</option>);
  const go = (key: string) => {
    const [connection, deck] = key.split("\n");
    const params = new URLSearchParams(connection && deck ? { c: connection, deck } : {});
    if (fromDecks) params.set("from", "decks");
    router.replace(`/words${params.size ? `?${params}` : ""}`);
  };
  return (
    <span className="plain-select" style={{ fontSize: 15 }}>
      <select aria-label="Deck" value={only ? deckKey(only) : ""} onChange={(e) => go(e.target.value)}>
        <option value="">All decks</option>
        {apps.length > 1 ? apps.map((app) => <optgroup key={app} label={app || "Other"}>{options(all.filter((d) => d.app === app))}</optgroup>) : options(all)}
      </select>
    </span>
  );
}

/** `cards` says whether an app that takes saved words is connected. */
export function Words({ words, decks, only, fromDecks, cards }: { words: WordView[]; decks: WordDeck[]; only: DeckFilter | null; fromDecks: boolean; cards: boolean }) {
  // Depends on the device, which the server cannot know.
  const [phone, setPhone] = useState<"ios" | "share" | null>(null);
  useEffect(() => { if (typeof navigator.share === "function") setPhone(/iPhone|iPad/.test(navigator.userAgent) ? "ios" : "share"); }, []);
  const languages = new Set(words.map((w) => w.language));
  // Every deck with saved words, and the parents around them, any of which could share a last part.
  const deckName = namer([...new Set(decks.flatMap((d) => d.name.split("::").map((_, i, parts) => parts.slice(0, i + 1).join("::"))))]);
  return (
    <>
      <PageTitle back={fromDecks ? "/settings/decks" : "/watch"} aside={(decks.length > 1 || only) && <DeckSelect decks={decks} only={only} fromDecks={fromDecks} deckName={deckName} />} note={words.length > 0 && !cards && <>Connect Anki, jpdb, or{"\u00a0"}Mochi in <Link href="/sources">Sources</Link> to turn these into{"\u00a0"}cards.</>}>Saved words</PageTitle>
      {words.length === 0 ? <Card><Quiet>{only ? "No saved words in this deck." : <>Nothing saved yet. Open a video or a{"\u00a0"}book in <Link href="/watch">Library</Link>, tap a word, then{"\u00a0"}<span role="img" aria-label="Save" style={{ display: "inline-block", verticalAlign: "-3px" }}><Icon d={ICON.save} size={17} /></span>.</>}</Quiet></Card> : (
        <Card style={{ paddingBottom: 8 }} title={words.length === 500 ? together("500 newest") : plural(words.length, "word")} aside={<span className="saves"><SaveFile path="/api/words.txt" name="zuke-anki.txt" className="action" ask={{ title: "Save an Anki file?", about: <>All saved words, ready to import into{"\u00a0"}Anki.</> }}><Icon d={ICON.download} size={16} />Anki file</SaveFile><SaveFile path="/api/words.csv" name="zuke-words.csv" className="action" ask={{ title: "Save a spreadsheet?", about: <>All saved words, as a CSV{"\u00a0"}file.</> }}><Icon d={ICON.download} size={16} />Spreadsheet</SaveFile></span>}>
          <ul className="rows">{words.map((w) => <Row key={w.id} word={w} showLanguage={languages.size > 1} phone={phone} deckName={deckName} />)}</ul>
        </Card>
      )}
    </>
  );
}
