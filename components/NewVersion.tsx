"use client";

import { useOffline } from "next/offline";
import { useEffect, useSyncExternalStore } from "react";
import { api } from "./api";
import { Icon, ICON } from "./Icon";
import { reloadZuke } from "./reload";
import { useAction } from "./useAction";

/**
 * An app on a home screen stays open for days, so after an update of Zuke it
 * goes on with the old one. It asks the server which build it runs, and offers
 * to start again once that is another one than its own. While Zuke cannot be
 * reached, it says that instead.
 */

/** The build this page came from, which stays the same for as long as it is open. */
let mine: string | null = null;
let outdated = false;
let listeners: (() => void)[] = [];
const subscribe = (listen: () => void) => {
  listeners = [...listeners, listen];
  return () => { listeners = listeners.filter((l) => l !== listen); };
};

/** With another build on the server, Next answers a refresh by loading the whole page again, and a video in the corner would stop. */
export const isOutdated = () => outdated;

/** Whether Zuke can be reached. Notes along the way whether it was updated. */
export async function isUp(): Promise<boolean> {
  const running = await api<{ version: string }>("health").catch(() => null);
  if (!running) return false;
  if (mine && running.version !== mine && !outdated) {
    outdated = true;
    for (const listen of listeners) listen();
  }
  return true;
}

const EVERY = 5 * 60_000;

export function NewVersion({ build }: { build: string }) {
  const ready = useSyncExternalStore(subscribe, isOutdated, () => false), unreached = useOffline();
  useEffect(() => {
    mine ??= build;
    if (ready) return;
    const look = () => { if (document.visibilityState === "visible") void isUp(); };
    const timer = setInterval(look, EVERY);
    document.addEventListener("visibilitychange", look);
    return () => { clearInterval(timer); document.removeEventListener("visibilitychange", look); };
  }, [build, ready]);
  const { busy, error, run } = useAction();
  return (
    <div role="status">
      {unreached ? <p className="update" data-unreached><Icon d={ICON.reload} size={17} weight={2.4} />Zuke could not be{"\u00a0"}reached</p> : ready && (
        <button type="button" className="update" disabled={busy} onClick={() => void run(() => reloadZuke())}>
          <Icon d={ICON.reload} size={17} weight={2.4} />
          {error ?? <>Zuke was updated.<strong>Reload</strong></>}
        </button>
      )}
    </div>
  );
}
