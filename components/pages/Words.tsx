"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { escapeHtml } from "@/lib/cards";
import { plural, together } from "@/lib/format";
import { languageName } from "@/lib/languages";
import { C } from "@/lib/theme";
import type { DeckFilter, WordDeck, WordView } from "@/lib/words";
import { api } from "../api";
import { Icon, ICON } from "../Icon";
import { SaveFile } from "../SaveFile";
import { Quiet } from "../Lively";
import { MarkButton } from "../MarkButton";
import { hush } from "../Stage";
import { Card, Notice, PageTitle, Readings } from "../ui";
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
      <button type="button" className="round" aria-label={label} title={label} onClick={toggle}><Icon d={playing ? ICON.pause : ICON.sound} size={20} /></button>
      <audio ref={audio} src={`/api/words/${w.id}/audio`} preload="none" onPlay={() => { carryOn.current ??= hush(); setPlaying(true); }} onPause={() => { over(); setPlaying(false); }} />
    </>
  );
}

function Row({ word: w, showLanguage, phone, deckName }: { word: WordView; showLanguage: boolean; phone: "ios" | "share" | null; deckName: (deck: string) => string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [removing, setRemoving] = useState(false);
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
  const failed = w.sent.find((s) => s.error);
  const done = w.sent.filter((s) => !s.error).map((s) => s.name);
  // The deck says more than the app, when there is only one of each.
  const places = w.sent.filter((s) => !s.error).map((s, _, all) => (all.length === 1 && s.deck ? deckName(s.deck) : s.name));
  return (
    <li style={{ borderTop: `1px solid ${C.line}` }}>
      <button type="button" className="tap-row" aria-expanded={open} onClick={() => { setOpen(!open); setRemoving(false); }} style={{ width: "100%", border: 0, background: "none", textAlign: "left", padding: "8px 0", display: "grid", gap: 1, lineHeight: 1.45 }}>
        <span style={{ display: "flex", alignItems: "baseline", gap: 10 }}>
          <span className="word-head" lang={w.language}>
            <strong style={{ fontSize: 19 }}>{w.word}</strong>
            {w.reading && <span style={{ fontSize: 14 }}><Readings of={w.reading} /></span>}
          </span>
          <span className="one-line" style={{ marginLeft: "auto", flex: "none", maxWidth: "45%", fontSize: 13, color: failed ? C.danger : done.length ? C.good : C.muted }}>{failed ? "No card" : places.length ? `In ${places.join(", ")}` : showLanguage ? languageName(w.language) : null}</span>
        </span>
        <span className={open ? undefined : "one-line"} style={{ fontSize: 15, whiteSpace: open ? "pre-line" : undefined }}>{open ? w.meaning : w.meaning.split("\n")[0]}</span>
        {w.sentence && <span lang={w.language} className={open ? undefined : "one-line"} style={{ fontSize: 15, color: C.muted }}><Sentence word={w} /></span>}
      </button>
      {open && (
        <div style={{ paddingBottom: 12, display: "grid", gap: 10 }}>
          {failed && <Notice tone="error">{failed.name}: {failed.error}</Notice>}
          {error && <Notice tone="error">{error}</Notice>}
          {w.audio_error && <p style={{ fontSize: 14, color: C.muted }}>No audio. {w.audio_error}</p>}
          <div className="word-actions">
            {w.url && <Link className="button small" href={w.url.replace("https://www.youtube.com/watch?v=", "/watch?v=")}><Icon d={ICON.play} size={15} />Watch again</Link>}
            {/* Only while no app has its card, or this would make a second one. */}
            {phone === "ios" && done.length === 0 && <a className="button small" href={ankiMobile(w)}>AnkiMobile</a>}
            <span className="word-tools">
              {w.audio && <Listen word={w} />}
              <MarkButton on={marked} onClick={mark} />
              {phone && <button type="button" className="round" aria-label="Share" title="Share" onClick={() => void navigator.share({ title: w.word, text: [w.reading, w.meaning, w.sentence].filter(Boolean).join("\n") }).catch(() => {})}><Icon d={ICON.share} size={20} /></button>}
              {/* A card can have years of reviews, so losing one takes a second tap. The check takes the trash can's place at the same size, so that tap lands where the first did. */}
              <button
                type="button" className={removing ? "round armed" : "round"} disabled={busy}
                aria-label={removing ? "Confirm remove" : "Remove"} title={removing ? "Confirm remove" : "Remove"}
                onClick={() => (done.length && !removing ? setRemoving(true) : run(async () => { await api(`words/${w.id}`, { method: "DELETE" }); router.refresh(); }))}
              >
                <Icon d={removing ? ICON.check : ICON.trash} size={20} weight={removing ? 2.6 : 2.2} />
              </button>
            </span>
          </div>
          {removing && <p role="status" style={{ fontSize: 14, color: C.muted }}>Removes its card from {done.join(" and ")}{" "}too.</p>}
        </div>
      )}
    </li>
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

export function Words({ words, decks, only, fromDecks }: { words: WordView[]; decks: WordDeck[]; only: DeckFilter | null; fromDecks: boolean }) {
  // Depends on the device, which the server cannot know.
  const [phone, setPhone] = useState<"ios" | "share" | null>(null);
  useEffect(() => { if (typeof navigator.share === "function") setPhone(/iPhone|iPad/.test(navigator.userAgent) ? "ios" : "share"); }, []);
  const languages = new Set(words.map((w) => w.language));
  // Every deck with saved words, and the parents around them, any of which could share a last part.
  const deckName = namer([...new Set(decks.flatMap((d) => d.name.split("::").map((_, i, parts) => parts.slice(0, i + 1).join("::"))))]);
  return (
    <>
      <PageTitle back={fromDecks ? "/settings/decks" : "/watch"} aside={(decks.length > 1 || only) && <DeckSelect decks={decks} only={only} fromDecks={fromDecks} deckName={deckName} />} note={<>Save a word from a transcript and it lands here with its sentence. Connect a flash card app in <Link href="/sources">Sources</Link>, and manage its cards in{"\u00a0"}<Link href="/settings/decks">Decks</Link>.</>}>Saved words</PageTitle>
      {words.length === 0 ? <Card><Quiet>{only ? "No saved words in this deck." : <>Nothing saved yet. Open a video in <Link href="/watch">Watch</Link>, tap a word, then{"\u00a0"}<span role="img" aria-label="Save" style={{ display: "inline-block", verticalAlign: "-3px" }}><Icon d={ICON.save} size={17} /></span>.</>}</Quiet></Card> : (
        <Card style={{ paddingBottom: 8 }} title={words.length === 500 ? together("500 newest") : plural(words.length, "word")} aside={<span style={{ display: "flex", gap: 14, fontSize: 14, fontWeight: 600 }}><SaveFile path="/api/words.txt" name="zuke-anki.txt" className="file-link" ask={{ title: "Save an Anki file?", about: <>All saved words, ready to import into{"\u00a0"}Anki.</> }}><Icon d={ICON.download} size={16} weight={2.4} />Anki file</SaveFile><SaveFile path="/api/words.csv" name="zuke-words.csv" className="file-link" ask={{ title: "Save a spreadsheet?", about: <>All saved words, as a CSV{"\u00a0"}file.</> }}><Icon d={ICON.download} size={16} weight={2.4} />Spreadsheet</SaveFile></span>}>
          <ul>{words.map((w) => <Row key={w.id} word={w} showLanguage={languages.size > 1} phone={phone} deckName={deckName} />)}</ul>
        </Card>
      )}
    </>
  );
}
