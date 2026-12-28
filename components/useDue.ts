import { useCallback, useEffect, useState } from "react";
import type { StudyDue } from "@/lib/study";
import { api } from "./api";
import { tellDue } from "./waiting";

/** While an app gets what was done on other devices, what is due can still change. */
const LOOK_AGAIN_MS = 2000;
/** Coming back to the page after this long, it is looked up again. */
const OLD_MS = 60_000;

/** What is due in one app. Some take a while to say, and those that are quicker need not wait. */
export function useDue(app: string): { now: StudyDue | null; error: string | null } {
  const [now, setNow] = useState<StudyDue | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const load = useCallback(() => api<StudyDue>(`study/${app}`).then((r) => { setNow(r); setFailed(null); tellDue(r.all); }, (err: Error) => setFailed(err.message)), [app]);
  useEffect(() => void load(), [load]);
  useEffect(() => {
    if (!now?.syncing) return;
    const again = setTimeout(() => void load(), LOOK_AGAIN_MS);
    return () => clearTimeout(again);
  }, [now, load]);
  useEffect(() => {
    let hidden = 0;
    const change = () => { if (document.hidden) hidden = Date.now(); else if (Date.now() - hidden > OLD_MS) void load(); };
    document.addEventListener("visibilitychange", change);
    return () => document.removeEventListener("visibilitychange", change);
  }, [load]);
  return { now, error: failed ?? now?.error ?? null };
}
