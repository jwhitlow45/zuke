"use client";

import { useState } from "react";
import { C } from "@/lib/theme";
import { api } from "./api";
import { ICON } from "./Icon";
import { Tool } from "./Tools";
import { Notice } from "./ui";
import { Unfold } from "./Unfold";
import { useAction } from "./useAction";

const ZUKE = "https://github.com/jwhitlow45/zuke";

/** Says that a newer Zuke is out. Put away, it stays away until the next one. */
export function NewRelease({ newest }: { newest: string }) {
  const [gone, setGone] = useState(false);
  const { error, run } = useAction();
  const dismiss = () => {
    setGone(true);
    void run(() => api<void>("settings", { body: { dismissed_release: newest } }).catch((err: Error) => { setGone(false); throw err; }));
  };
  const link = (href: string, text: string) => <a href={href} target="_blank" rel="noreferrer">{text}</a>;
  return (
    <Unfold open={!gone}>
      <section className="new-release" aria-label="New version">
        <div>
          <strong>Zuke {newest} is{"\u00a0"}out</strong>
          <p style={{ color: C.muted }}>{link(`${ZUKE}/releases`, "What's\u00a0new")} {link(`${ZUKE}/blob/main/docs/self-hosting.md#updates`, "How\u00a0to\u00a0update")}</p>
          {error && <Notice tone="error">{error}</Notice>}
        </div>
        <Tool name="Dismiss" icon={ICON.cross} size={18} onClick={dismiss} />
      </section>
    </Unfold>
  );
}
