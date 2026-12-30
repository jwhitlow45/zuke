import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { arrange } from "@/lib/deckGroups";
import type { StudyDecks, StudyDue } from "@/lib/study";
import { api } from "./api";
import { tellDue } from "./waiting";

/** While an app gets what was done on other devices, what is due can still change. */
const LOOK_AGAIN_MS = 2000;
/** Coming back to the page after this long, it is looked up again. */
const OLD_MS = 60_000;

/** What an app said last. Null as `now` until it has said anything. */
export type Told = { now: StudyDue | null; error: string | null };
export const isDone = (told: Told | undefined) => told !== undefined && (told.error !== null || !told.now!.syncing);

/** What is due in every app, and where its decks are on the page. Some apps take a while to say, and those that are quicker need not wait. */
export function useDue({ apps, groups }: StudyDecks) {
  const [told, setTold] = useState<Record<string, Told>>({});
  const asking = useRef(new Set<string>()), all = apps.map((a) => a.id).join();
  const load = useCallback((app: string) => {
    if (asking.current.has(app)) return;
    asking.current.add(app);
    const tell = (say: (had: Told | undefined) => Told) => { asking.current.delete(app); setTold((all) => ({ ...all, [app]: say(all[app]) })); };
    api<StudyDue>(`study/${app}`).then((now) => { tell(() => ({ now, error: now.trouble })); tellDue(now.all); }, (err: Error) => tell((had) => ({ now: had?.now ?? null, error: err.message })));
  }, []);
  const loadAll = useCallback(() => { if (all) all.split(",").forEach(load); }, [all, load]);
  useEffect(loadAll, [loadAll]);
  useEffect(() => {
    const syncing = Object.keys(told).filter((app) => !isDone(told[app]));
    if (!syncing.length) return;
    const again = setTimeout(() => syncing.forEach(load), LOOK_AGAIN_MS);
    return () => clearTimeout(again);
  }, [told, load]);
  useEffect(() => {
    let hidden = 0;
    const change = () => { if (document.hidden) hidden = Date.now(); else if (Date.now() - hidden > OLD_MS) loadAll(); };
    document.addEventListener("visibilitychange", change);
    return () => document.removeEventListener("visibilitychange", change);
  }, [loadAll]);
  /** One that has just been connected has no decks until its first sync is over. */
  const decks = useMemo(() => Object.fromEntries(Object.entries(told).flatMap(([app, { now, error }]) => (error || (now!.syncing && !now!.decks.length) ? [] : [[app, now!.decks]]))), [told]);
  const arranged = useMemo(() => arrange(groups, apps, decks), [groups, apps, decks]);
  return { told, decks, arranged };
}
