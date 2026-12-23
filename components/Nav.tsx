"use client";

import Link, { useLinkStatus } from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { useEffect, useLayoutEffect, useState, type ReactNode } from "react";
import { C } from "@/lib/theme";
import { vesselInfo } from "@/lib/vessels";
import { Logo, useVessel } from "./Lively";
import { openVideo, placesOf } from "./places";
import { TAB_ICON } from "./tabIcon";

const icon = (path: string) => (
  <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <path d={path} />
  </svg>
);

const LINKS = [
  // Without an icon here, because it is whatever the person fills.
  { href: "/", label: "Today", icon: null },
  { href: "/watch", label: "Watch", icon: icon("M4 5h16v11H4zM10 8.5v4l3.5-2zM8 20h8") },
  { href: "/log", label: "Log", icon: icon("M12 5v14M5 12h14") },
  { href: "/history", label: "History", icon: icon("M5 6h14M5 12h14M5 18h9") },
  { href: "/settings", label: "Settings", icon: icon("M4 8h9M17 8h3M4 16h3M11 16h9M15 6v4M9 14v4") },
];

/** Pages without a tab of their own, and the tab that stays selected on them. */
const PART_OF: Record<string, string> = { "/sources": "/settings", "/import": "/settings", "/review": "/history", "/words": "/watch" };

/** Bobs until the page it leads to arrives, so a tap never seems to go unheard. */
function TabIcon({ children }: { children: ReactNode }) {
  return <span className="tab-icon" data-pending={useLinkStatus().pending || undefined}>{children}</span>;
}

// Kept outside the component, because every page draws its own navigation.
let lastCount = 0;

export function Nav({ reviewCount, account }: { reviewCount: number; account: string }) {
  // Saved words opened from the decks in Settings stay part of Settings.
  const from = useSearchParams().get("from");
  const pathname = usePathname();
  const path = from === "decks" ? "/settings" : pathname;
  const today = icon(TAB_ICON[vesselInfo(useVessel()).id]);
  // Before the effects of a video opening on this page, which look up where it was left.
  useLayoutEffect(() => placesOf(account), [account]);
  const section = Object.entries(PART_OF).find(([page]) => path.startsWith(page))?.[1] ?? path;
  const current = (href: string) => (href === "/" ? section === "/" : section.startsWith(href));
  // Watch goes back to the video that was open. Tapped again from there, it goes to the list.
  const [video, setVideo] = useState<string | null>(null);
  useEffect(() => setVideo(section.startsWith("/watch") ? null : openVideo()), [section]);
  const to = (href: string) => (href === "/watch" && video) || href;
  const [more, setMore] = useState(false);
  useEffect(() => { setMore(reviewCount > lastCount); lastCount = reviewCount; }, [reviewCount]);
  const waiting = reviewCount > 0 && <span className="count" data-more={more || undefined}>{reviewCount > 99 ? "99+" : reviewCount}<span className="sr-only"> to review</span></span>;
  return (
    <>
      <nav className="topbar" aria-label="Main" style={{ alignItems: "center", gap: 6, marginBottom: 28 }}>
        <Link href="/" style={{ color: C.text, textDecoration: "none", marginRight: "auto" }}><Logo width={34} /></Link>
        {LINKS.map((l) => (
          <Link key={l.href} href={to(l.href)} className="nav-link" aria-current={current(l.href) ? "page" : undefined} style={{ display: "inline-flex", alignItems: "center", gap: 6, padding: "6px 12px" }}>
            {l.label}
            {l.href === "/history" && waiting}
          </Link>
        ))}
      </nav>
      <nav className="tabbar" aria-label="Main">
        {LINKS.map((l) => (
          <Link key={l.href} href={to(l.href)} className="nav-link" aria-current={current(l.href) ? "page" : undefined}>
            <TabIcon>
              {l.icon ?? today}
              {l.href === "/history" && waiting}
            </TabIcon>
            {l.label}
          </Link>
        ))}
      </nav>
    </>
  );
}
