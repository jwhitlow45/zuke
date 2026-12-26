"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { api } from "./api";
import { ICON } from "./Icon";
import { say } from "./say";
import { Tool } from "./Tools";

/** Keeps a video or a playlist on the Library page, or lets go of it. `item` is how lib/saved.ts names it. */
export function SaveTool({ item, saved: first, title, series, seconds }: { item: string; saved: boolean; title?: string; series?: string | null; seconds?: number | null }) {
  const router = useRouter();
  const [saved, setSaved] = useState(first);
  useEffect(() => setSaved(first), [item, first]);
  const toggle = async () => {
    setSaved(!saved);
    try {
      await (saved ? api(`saved/${encodeURIComponent(item)}`, { method: "DELETE" }) : api("saved", { body: { item, title, series, seconds } }));
      say(saved ? "Removed" : "Saved");
      // The list under a video that is pulled down has it too.
      router.refresh();
    } catch (err) {
      setSaved(saved);
      say((err as Error).message);
    }
  };
  return <Tool name={saved ? "Saved" : "Save"} icon={ICON.save} size={22} weight={2} className="keep-button" aria-pressed={saved} onClick={() => void toggle()} />;
}
