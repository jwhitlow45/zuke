"use client";

import { useEffect } from "react";

/** Has the browser keep the page that shows while Zuke cannot be reached. Browsers do that only at an https address. */
export function OfflinePage() {
  useEffect(() => { navigator.serviceWorker?.register("/sw.js", { updateViaCache: "none" }).catch(() => {}); }, []);
  return null;
}
