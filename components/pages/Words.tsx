"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { plural, together } from "@/lib/format";
import { languageName } from "@/lib/languages";
import { C } from "@/lib/theme";
import type { WordView } from "@/lib/words";
import { api } from "../api";
import { Icon, ICON } from "../Icon";
import { SaveFile } from "../SaveFile";
import { Quiet } from "../Lively";
import { Card, Notice, PageTitle } from "../ui";
import { useAction } from "../useAction";

function Sentence({ word }: { word: WordView }) {
  const at = word.matched ? word.sentence.indexOf(word.matched) : -1;
  if (at < 0) return <>{word.sentence}</>;
  return <>{word.sentence.slice(0, at)}<mark style={{ background: "none", color: C.accent, fontWeight: 600 }}>{word.matched}</mark>{word.sentence.slice(at + word.matched!.length)}</>;
}

/** Opens the AnkiMobile app with the card filled in. It has no share target, only this address. */
function ankiMobile(w: WordView): string {
  const back = [w.reading, w.meaning, w.sentence, w.url].filter(Boolean).join("<br><br>").replace(/\n/g, "<br>");
  const fields = { type: "Basic", deck: "Default", fldFront: w.word, fldBack: back, tags: "zuke", "x-success": location.href };
  return `anki://x-callback-url/addnote?${Object.entries(fields).map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join("&")}`;
}

function Row({ word: w, showLanguage, phone }: { word: WordView; showLanguage: boolean; phone: "ios" | "share" | null }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [removing, setRemoving] = useState(false);
  const { busy, error, run } = useAction();
  const failed = w.sent.find((s) => s.error);
  const done = w.sent.filter((s) => !s.error).map((s) => s.name);
  return (
    <li style={{ borderTop: `1px solid ${C.line}` }}>
      <button type="button" className="tap-row" aria-expanded={open} onClick={() => { setOpen(!open); setRemoving(false); }} style={{ width: "100%", border: 0, background: "none", textAlign: "left", padding: "8px 0", display: "grid", gap: 1, lineHeight: 1.45 }}>
        <span style={{ display: "flex", alignItems: "baseline", gap: 10 }}>
          <strong lang={w.language} style={{ fontSize: 19, flex: "none" }}>{w.word}</strong>
          {w.reading && <span lang={w.language} className="one-line" style={{ color: C.muted, fontSize: 14 }}>{w.reading}</span>}
          <span className="one-line" style={{ marginLeft: "auto", flex: "none", maxWidth: "45%", fontSize: 13, color: failed ? C.danger : done.length ? C.good : C.muted }}>{failed ? "Not sent" : done.length ? `In ${done.join(", ")}` : showLanguage ? languageName(w.language) : null}</span>
        </span>
        <span className={open ? undefined : "one-line"} style={{ fontSize: 15, whiteSpace: open ? "pre-line" : undefined }}>{open ? w.meaning : w.meaning.split("\n")[0]}</span>
        {w.sentence && <span lang={w.language} className={open ? undefined : "one-line"} style={{ fontSize: 15, color: C.muted }}><Sentence word={w} /></span>}
      </button>
      {open && (
        <div style={{ paddingBottom: 12, display: "grid", gap: 10 }}>
          {failed && <Notice tone="error">{failed.name}: {failed.error}</Notice>}
          {error && <Notice tone="error">{error}</Notice>}
          <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
            {w.url && <Link className="button small" href={w.url.replace("https://www.youtube.com/watch?v=", "/watch?v=")}><Icon d={ICON.play} size={15} />Watch again</Link>}
            {phone === "ios" && <a className="button small" href={ankiMobile(w)}>AnkiMobile</a>}
            {phone && <button type="button" className="button small" onClick={() => void navigator.share({ title: w.word, text: [w.reading, w.meaning, w.sentence].filter(Boolean).join("\n") }).catch(() => {})}><Icon d={ICON.share} size={16} />Share</button>}
            {/* A card can have years of reviews, so losing one takes a second tap. */}
            <button type="button" className="button small danger" disabled={busy} onClick={() => (done.length && !removing ? setRemoving(true) : run(async () => { await api(`words/${w.id}`, { method: "DELETE" }); router.refresh(); }))}>{removing ? `Also from ${done.join(" and ")}?` : "Remove"}</button>
          </div>
        </div>
      )}
    </li>
  );
}

export function Words({ words }: { words: WordView[] }) {
  // Depends on the device, which the server cannot know.
  const [phone, setPhone] = useState<"ios" | "share" | null>(null);
  useEffect(() => { if (typeof navigator.share === "function") setPhone(/iPhone|iPad/.test(navigator.userAgent) ? "ios" : "share"); }, []);
  const languages = new Set(words.map((w) => w.language));
  return (
    <>
      <PageTitle back="/watch" note={<>Save a word from a transcript and it lands here with its sentence. Connect a flash card app in <Link href="/sources">Sources</Link>, and manage its cards in{"\u00a0"}<Link href="/settings/decks">Decks</Link>.</>}>Saved words</PageTitle>
      {words.length === 0 ? <Card><Quiet>Nothing saved yet. Open a video in <Link href="/watch">Watch</Link>, tap a word, then{"\u00a0"}Save.</Quiet></Card> : (
        <Card style={{ paddingBottom: 8 }} title={words.length === 500 ? together("500 newest") : plural(words.length, "word")} aside={<span style={{ display: "flex", gap: 14, fontSize: 14, fontWeight: 600 }}><SaveFile path="/api/words.txt" name="zuke-anki.txt" className="link" ask={{ title: "Save an Anki file?", about: <>All saved words, ready to import into{"\u00a0"}Anki.</> }}>Anki file</SaveFile><SaveFile path="/api/words.csv" name="zuke-words.csv" className="link" ask={{ title: "Save a spreadsheet?", about: <>All saved words, as a CSV{"\u00a0"}file.</> }}>Spreadsheet</SaveFile></span>}>
          <ul>{words.map((w) => <Row key={w.id} word={w} showLanguage={languages.size > 1} phone={phone} />)}</ul>
        </Card>
      )}
    </>
  );
}
