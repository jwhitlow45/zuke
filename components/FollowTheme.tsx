"use client";

import { usePathname, useRouter } from "next/navigation";
import { useEffect, useLayoutEffect } from "react";
import type { SharedLook } from "@/lib/themes";
import { useVessel } from "./Lively";
import { catchUp, startIn } from "./look";
import { isOutdated, isUp } from "./NewVersion";

const EVERY = 20_000;

/**
 * Shows what was chosen on another device: the theme, and what fills up. An app
 * on a home screen stays open for days, and going from page to page does not
 * draw again what is around them.
 */
export function FollowTheme({ first }: { first: SharedLook }) {
  const router = useRouter(), path = usePathname(), vessel = useVessel();
  // Only as it opens. Later ones come from here, or are known already.
  useLayoutEffect(() => startIn(first), []);
  useEffect(() => {
    const look = async () => {
      // The colors are there by now. This brings the icons and what fills up.
      if (document.visibilityState === "visible" && (await catchUp(vessel)) && (await isUp()) && !isOutdated()) router.refresh();
    };
    void look();
    const timer = setInterval(look, EVERY);
    window.addEventListener("focus", look);
    document.addEventListener("visibilitychange", look);
    return () => { clearInterval(timer); window.removeEventListener("focus", look); document.removeEventListener("visibilitychange", look); };
  }, [router, path, vessel]);
  return null;
}
