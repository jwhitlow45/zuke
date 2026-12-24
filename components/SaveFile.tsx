"use client";

import { useRef, useState, type ReactNode } from "react";
import { fileSize } from "@/lib/format";
import { C } from "@/lib/theme";
import { BottomSheet } from "./BottomSheet";
import { Notice } from "./ui";
import { useAction } from "./useAction";

/** An iPad says it is a Mac, but no Mac has a touch screen. */
const isApplePhone = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
const canShare = (file?: File) => matchMedia("(pointer: coarse)").matches && typeof navigator.canShare === "function" && (!file || navigator.canShare({ files: [file] }));

function download(file: File) {
  const url = URL.createObjectURL(file);
  Object.assign(document.createElement("a"), { href: url, download: file.name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/** False when the phone wants a fresh tap first, which it does when the file took a while to arrive. */
async function share(file: File): Promise<boolean> {
  try {
    await navigator.share({ files: [file] });
  } catch (err) {
    if ((err as Error).name === "NotAllowedError") return false;
    if ((err as Error).name !== "AbortError") throw err;
  }
  return true;
}

/**
 * Hands over a file made by the server. A plain link would do on a computer,
 * but an iPhone opens it on top of Zuke with no way back. So phones get the
 * share sheet, which can save it, send it, or open it in another app.
 *
 * With `ask`, a stray press never leaves a file behind. On an iPhone the share
 * sheet is already that question. A computer saves without a word, and what
 * Android shares cannot be saved to the phone, so there Zuke asks by itself.
 * `always` asks on an iPhone too, for a file with something to know about it.
 *
 * `label` is for a button that shows only an icon. A name with a date in it is used as it is.
 */
export function SaveFile({ path, method, name, ask, label, className, children }: { path: string; method?: "POST"; name: string; ask?: { title: string; about: ReactNode; always?: boolean }; label?: string; className?: string; children: ReactNode }) {
  const [ready, setReady] = useState<File | null>(null);
  const [asking, setAsking] = useState(false);
  /** Counts the times it was asked for, so a file that arrives after Cancel is let go. */
  const asked = useRef(0);
  const { busy, error, setError, run } = useAction();
  const make = async () => {
    const res = await fetch(path, { method });
    if (!res.ok) throw new Error("The file could not be made. Try again.");
    const type = (res.headers.get("content-type") ?? "").split(";")[0]!;
    const [base, ending] = name.split(".");
    return new File([await res.blob()], /\d/.test(name) ? name : `${base}-${new Date().toLocaleDateString("sv")}.${ending}`, { type });
  };
  const hand = async () => {
    const file = ready ?? (await make());
    if (!canShare(file)) download(file);
    else if (!(await share(file))) return setReady(file);
    setReady(null);
  };
  const press = () => {
    if (!ask || (!ask.always && isApplePhone() && canShare())) return void run(hand);
    setAsking(true);
    const turn = ++asked.current;
    void run(async () => { const file = await make(); if (turn === asked.current) setReady(file); });
  };
  const close = () => { asked.current++; setAsking(false); setReady(null); setError(null); };
  // A download there opens on top of Zuke, and its share sheet can save too.
  const onlyShares = asking && isApplePhone() && canShare(ready ?? undefined);
  return (
    <>
      <button type="button" className={className} aria-label={label} title={label} disabled={busy && !asking} onClick={press}>{label ? children : busy && !asking ? "Preparing" : ready && !asking ? "Ready. Tap to save" : children}</button>
      {error && !asking && <Notice tone="error">{error}</Notice>}
      {asking && ask && (
        <BottomSheet modal label={ask.title} onClose={close}>
          {(leave) => (
            <div style={{ display: "grid", gap: 12 }}>
              <div>
                <h2 style={{ fontSize: 19 }}>{ask.title}</h2>
                <p style={{ fontSize: 15, textWrap: "pretty" }}>{ask.about}</p>
                <p role="status" className="one-line" style={{ fontSize: 14, color: C.muted, minHeight: 21 }}>{ready ? <>{ready.name}, {fileSize(ready.size)}</> : !error && "Preparing"}</p>
              </div>
              {error && <Notice tone="error">{error}</Notice>}
              <div style={{ display: "flex", gap: 8 }}>
                {!onlyShares && <button type="button" className="button primary" disabled={!ready} onClick={() => { download(ready!); leave(); }}>Download</button>}
                {(onlyShares || (ready && canShare(ready))) && <button type="button" className={onlyShares ? "button primary" : "button"} disabled={!ready} onClick={() => void run(async () => { if (await share(ready!)) leave(); })}>Share</button>}
                <button type="button" className="button quiet" onClick={leave}>Cancel</button>
              </div>
            </div>
          )}
        </BottomSheet>
      )}
    </>
  );
}
