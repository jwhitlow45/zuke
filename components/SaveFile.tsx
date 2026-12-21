"use client";

import { useState, type ReactNode } from "react";
import { Notice } from "./ui";
import { useAction } from "./useAction";

/**
 * Hands over a file made by the server. A plain link would do on a computer,
 * but an iPhone opens it on top of Zuke with no way back. So phones get the
 * share sheet, which can save it, send it, or open it in another app.
 */
export function SaveFile({ path, method, name, className, children }: { path: string; method?: "POST"; name: string; className?: string; children: ReactNode }) {
  const [ready, setReady] = useState<File | null>(null);
  const { busy, error, run } = useAction();
  const save = async () => {
    let file = ready;
    if (!file) {
      const res = await fetch(path, { method });
      if (!res.ok) throw new Error("The file could not be made. Try again.");
      const type = (res.headers.get("content-type") ?? "").split(";")[0]!;
      const [base, ending] = name.split(".");
      file = new File([await res.blob()], `${base}-${new Date().toLocaleDateString("sv")}.${ending}`, { type });
    }
    if (matchMedia("(pointer: coarse)").matches && navigator.canShare?.({ files: [file] })) {
      try {
        await navigator.share({ files: [file] });
      } catch (err) {
        // A long log takes a while to arrive, and then the phone wants a fresh tap.
        if ((err as Error).name === "NotAllowedError") return setReady(file);
        if ((err as Error).name !== "AbortError") throw err;
      }
      return setReady(null);
    }
    const url = URL.createObjectURL(file);
    Object.assign(document.createElement("a"), { href: url, download: file.name }).click();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  };
  return (
    <>
      <button type="button" className={className} disabled={busy} onClick={() => void run(save)}>{busy ? "Preparing" : ready ? "Ready. Tap to save" : children}</button>
      {error && <Notice tone="error">{error}</Notice>}
    </>
  );
}
