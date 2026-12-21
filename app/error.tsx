"use client";

import { Frame } from "@/components/Frame";

/** Plain links and a full reload, because whatever broke may have taken the rest of the app with it. */
export default function ErrorPage() {
  return (
    <Frame title="This page did not load" note="Zuke may still be starting. If it keeps happening, look at the server's logs.">
      <div style={{ display: "flex", gap: 8 }}>
        <button type="button" className="button primary" onClick={() => location.reload()}>Try again</button>
        <a className="button" href="/">Go to Today</a>
      </div>
    </Frame>
  );
}
