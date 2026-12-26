"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import type { BookTile } from "@/lib/books";
import { C } from "@/lib/theme";
import { api, ApiError } from "../api";
import { BookCover } from "../BookPicture";
import { ICON } from "../Icon";
import { say } from "../say";
import { Share, useShares } from "../shares";
import { Action } from "../Tools";
import { Card, Notice } from "../ui";
import { More } from "../Unfold";
import { useAction } from "../useAction";

const AT_FIRST = 12;

/** Sends a file and says how much of it has gone, which `fetch` cannot. A volume of a manga takes a while from a phone. */
const send = (file: File, onProgress: (share: number) => void) => new Promise<string>((resolve, reject) => {
  const request = new XMLHttpRequest();
  request.open("POST", `/api/books?name=${encodeURIComponent(file.name)}`);
  request.setRequestHeader("Content-Type", "application/octet-stream");
  request.upload.onprogress = (e) => { if (e.lengthComputable) onProgress(e.loaded / e.total); };
  request.onerror = () => reject(new ApiError("Zuke could not be reached. Check your connection."));
  request.onload = () => {
    let answer: { id?: string; error?: string } = {};
    try { answer = JSON.parse(request.responseText) as typeof answer; } catch {}
    if (answer.id) resolve(answer.id);
    else reject(new ApiError(answer.error ?? `The server answered with status ${request.status}.`, request.status));
  };
  request.send(file);
});

const isMokuro = (file: File) => /\.mokuro$/i.test(file.name);
const bare = (name: string) => name.replace(/\.[^.]+$/, "").normalize("NFKC").toLowerCase();

/** Each book with the text that belongs to it, which Mokuro names like the volume. A single pair can have any names. */
function pairs(files: File[]): { file: File; text?: File }[] {
  const texts = files.filter(isMokuro), books = files.filter((f) => !isMokuro(f));
  if (!books.length) return texts.map((file) => ({ file }));
  return books.map((file) => ({ file, text: texts.length === 1 && books.length === 1 ? texts[0] : texts.find((t) => bare(t.name) === bare(file.name)) }));
}

/** Without any books only a line says that there can be some. */
export function Books({ books }: { books: BookTile[] }) {
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const [progress, setProgress] = useState<string | null>(null);
  const { busy, error, run } = useAction();
  const shares = useShares(books.map((b) => `book:${b.id}`));
  const add = (chosen: File[]) => void run(async () => {
    const all = pairs(chosen);
    let last = "";
    say(all.length > 1 ? "Adding books" : "Adding book");
    try {
      for (const [i, { file, text }] of all.entries()) {
        const which = all.length > 1 ? `${i + 1} of ${all.length}, ` : "";
        setProgress(`${which}0%`);
        // The last part is the server taking the book apart.
        last = await send(file, (share) => setProgress(`${which}${Math.min(99, Math.floor(share * 100))}%`)).catch((err: Error) => { throw all.length > 1 ? new Error(`${file.name}: ${err.message}`) : err; });
        if (text) await api(`books/${last}/text`, { raw: text });
      }
    } finally {
      setProgress(null);
      if (last) router.refresh();
    }
    if (all.length === 1) router.push(`/read?b=${last}`);
    else say("Added");
  });
  const adding = (
    <>
      <Action icon={ICON.plus} title="EPUB, plain text, or a manga with its Mokuro file" disabled={busy} onClick={() => input.current?.click()}><span style={{ fontVariantNumeric: "tabular-nums" }}>{progress ? `Adding\u00a0${progress}` : "Add\u00a0book"}</span></Action>
      {/* Not limited to some kinds of files, because a phone would not let anybody choose the ones it has no name for. */}
      <input ref={input} type="file" multiple hidden onChange={(e) => { const chosen = [...(e.target.files ?? [])]; e.target.value = ""; if (chosen.length) add(chosen); }} />
    </>
  );
  if (!books.length) return (
    <div style={{ display: "grid", gap: 8, padding: "0 var(--title-edge)" }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, fontSize: 14, color: C.muted }}><span>EPUB, plain text, or manga with its Mokuro{"\u00a0"}file</span>{adding}</div>
      {error && <Notice tone="error">{error}</Notice>}
    </div>
  );
  const tile = (b: BookTile) => (
    <li key={b.id}>
      <Link href={`/read?b=${b.id}`} className="row-link">
        <span className="picture cover">
          {b.cover !== null && <BookCover book={b.id} number={b.cover} />}
          <Share of={shares.get(`book:${b.id}`)} />
          {b.begun && <span className="picture-place" style={{ width: `${Math.max(2, b.progress * 100)}%` }} />}
        </span>
        <span className="clamp" style={{ fontSize: 13, fontWeight: 600, lineHeight: 1.35, marginTop: 6, overflowWrap: "anywhere" }}>{b.title}</span>
      </Link>
    </li>
  );
  return (
    <Card title="Books" aside={adding}>
      {error && <div style={{ marginBottom: 10 }}><Notice tone="error">{error}</Notice></div>}
      <ul className="tiles scroll-x row covers">{books.slice(0, AT_FIRST).map(tile)}</ul>
      {books.length > AT_FIRST && <More label={`${books.length - AT_FIRST}\u00a0more`} style={{ marginTop: 6 }}><ul className="tiles covers" style={{ paddingTop: 6 }}>{books.slice(AT_FIRST).map(tile)}</ul></More>}
    </Card>
  );
}
