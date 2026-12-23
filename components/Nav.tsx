"use client";

import Link, { useLinkStatus } from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useLayoutEffect, useRef, useState, type MouseEvent, type ReactNode } from "react";
import { C } from "@/lib/theme";
import { vesselInfo } from "@/lib/vessels";
import { isApp, leadUp } from "./above";
import { opensElsewhere } from "./Choice";
import { Logo, useVessel } from "./Lively";
import { openVideo, placesOf } from "./places";
import { TAB_ICON } from "./tabIcon";
import { addressOf, KEPT, keepTab, land, leftAt, returnTo, startOver, tabOf, type Left, type Tab } from "./tabs";

const icon = (path: string) => (
  <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <path d={path} />
  </svg>
);

const LINKS: { href: Tab; label: string; icon: ReactNode }[] = [
  // Without an icon here, because it is whatever the person fills.
  { href: "/", label: "Today", icon: null },
  { href: "/watch", label: "Watch", icon: icon("M4 5h16v11H4zM10 8.5v4l3.5-2zM8 20h8") },
  { href: "/log", label: "Log", icon: icon("M12 5v14M5 12h14") },
  { href: "/history", label: "History", icon: icon("M5 6h14M5 12h14M5 18h9") },
  { href: "/settings", label: "Settings", icon: icon("M4 8h9M17 8h3M4 16h3M11 16h9M15 6v4M9 14v4") },
];

/** On a phone Today is in the middle, because the app is about what logs itself. A wide screen reads from left to right, so there it comes first. */
const IN_BAR = (["/watch", "/log", "/", "/history", "/settings"] satisfies Tab[]).map((href) => LINKS.find((l) => l.href === href)!);

/** Bobs until the page it leads to arrives, so a tap never seems to go unheard. */
function TabIcon({ children }: { children: ReactNode }) {
  return <span className="tab-icon" data-pending={useLinkStatus().pending || undefined}>{children}</span>;
}

// Kept outside the component, because every page draws its own navigation.
let lastCount = 0;

export function Nav({ reviewCount, account }: { reviewCount: number; account: string }) {
  const params = useSearchParams(), pathname = usePathname(), router = useRouter();
  const section = tabOf(pathname, params), address = addressOf(pathname, params);
  const today = icon(TAB_ICON[vesselInfo(useVessel()).id]);
  // Before the effects of a video opening on this page, which look up where it was left.
  useLayoutEffect(() => placesOf(account), [account]);
  // How far down the page is, read as it moves: once it is left, what is there belongs to the next one.
  const y = useRef(0);
  useLayoutEffect(() => {
    land(address);
    y.current = window.scrollY;
    const keep = () => keepTab(account, section, address, y.current);
    const move = () => { y.current = window.scrollY; };
    keep();
    window.addEventListener("scroll", move, { passive: true });
    window.addEventListener("pagehide", keep);
    return () => { keep(); window.removeEventListener("scroll", move); window.removeEventListener("pagehide", keep); };
  }, [account, section, address]);
  useLayoutEffect(() => leadUp(pathname, params, router), [pathname, params, router]);
  // A tab goes back to where it was left, and Watch to the video that was open. Tapped again from there, it goes to its first page.
  const [video, setVideo] = useState<string | null>(null);
  const [left, setLeft] = useState<Partial<Record<Tab, Left | null>>>({});
  // Tabs are beside each other in an app, not one after another, and all of them lead back to Today.
  const [beside, setBeside] = useState(false);
  useEffect(() => setBeside(isApp() && section !== "/"), [section]);
  useEffect(() => {
    setVideo(section === "/watch" ? null : openVideo());
    setLeft(Object.fromEntries(KEPT.map((t) => [t, section === t ? null : leftAt(account, t)])));
  }, [account, section]);
  const again = useRef(false);
  useEffect(() => {
    if (!again.current || !section) return;
    again.current = false;
    // After the form has kept itself for the last time, which it does along with this.
    queueMicrotask(() => startOver(account, section));
  }, [account, section, params]);
  const tab = (href: Tab) => {
    const back = left[href] ?? null;
    return {
      href: (href === "/watch" && video) || back?.href || href, className: "nav-link", "aria-current": section === href ? ("page" as const) : undefined,
      // Scrolled to where it was once it is there, in place of to its top.
      scroll: back ? false : undefined,
      replace: beside,
      onClick: (e: MouseEvent) => {
        if (opensElsewhere(e)) return;
        returnTo(account, href, back);
        // A video goes on playing, and Watch has nothing else to put back.
        if (address !== href || href === "/watch") return;
        // With a shared link still in the address, starting over would only look it up again.
        if (params.size) again.current = true;
        else startOver(account, href);
      },
    };
  };
  const [more, setMore] = useState(false);
  useEffect(() => { setMore(reviewCount > lastCount); lastCount = reviewCount; }, [reviewCount]);
  const waiting = reviewCount > 0 && <span className="count" data-more={more || undefined}>{reviewCount > 99 ? "99+" : reviewCount}<span className="sr-only"> to review</span></span>;
  return (
    <>
      <nav className="topbar" aria-label="Main" style={{ alignItems: "center", gap: 6, marginBottom: 28 }}>
        <Link href="/" style={{ color: C.text, textDecoration: "none", marginRight: "auto" }}><Logo width={34} /></Link>
        {LINKS.map((l) => (
          <Link key={l.href} {...tab(l.href)} style={{ display: "inline-flex", alignItems: "center", gap: 6, padding: "6px 12px" }}>
            {l.label}
            {l.href === "/history" && waiting}
          </Link>
        ))}
      </nav>
      <nav className="tabbar" aria-label="Main">
        {IN_BAR.map((l) => (
          <Link key={l.href} {...tab(l.href)}>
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
