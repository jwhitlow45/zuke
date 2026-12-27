"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useLayoutEffect, useOptimistic, useRef, useState, useTransition, type CSSProperties, type MouseEvent, type ReactNode } from "react";
import { C } from "@/lib/theme";
import { vesselInfo } from "@/lib/vessels";
import { useTabsAhead } from "./ahead";
import { Mark, opensElsewhere, useMark } from "./Choice";
import { focusOnPage } from "./focus";
import { Filling, Logo, useVessel } from "./Lively";
import { openVideo, placesOf } from "./places";
import { TAB_ICON } from "./tabIcon";
import { addressOf, KEPT, keepTab, land, leftAt, returnTo, startOver, tabOf, type Left, type Tab } from "./tabs";
import { useWaiting } from "./waiting";

const icon = (path: string) => (
  <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <path d={path} />
  </svg>
);

const LINKS: { href: Tab; label: string; icon: ReactNode }[] = [
  // Without an icon here, because it is whatever the person fills.
  { href: "/", label: "Today", icon: null },
  { href: "/watch", label: "Library", icon: icon("M4 4.5h4v15H4zM8 7.5h4v12H8zM13.6 6.4l3.8-1 3.6 13.4-3.8 1z") },
  { href: "/log", label: "Log", icon: icon("M12 5v14M5 12h14") },
  { href: "/history", label: "History", icon: icon("M5 6h14M5 12h14M5 18h9") },
  { href: "/settings", label: "Settings", icon: icon("M4 8h9M17 8h3M4 16h3M11 16h9M15 6v4M9 14v4") },
];

/** On a phone Library is in the middle, because it has the most in it, between the two that are looked at most. A wide screen reads from left to right, so there Today comes first. */
const PRIMARY: Tab = "/watch";
const IN_BAR = (["/log", "/", PRIMARY, "/history", "/settings"] satisfies Tab[]).map((href) => LINKS.find((l) => l.href === href)!);

/** Stays in place while the pages under it change, so its mark can slide from one tab to the next. */
export function Nav({ reviewCount: counted, account }: { reviewCount: number; account: string }) {
  const reviewCount = useWaiting(counted);
  useTabsAhead();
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
  // A page that somebody goes back to is there at once, as Next kept it, but what is on it may have changed since.
  const reopened = useRef(false);
  useEffect(() => {
    const note = () => { reopened.current = true; };
    window.addEventListener("popstate", note);
    return () => window.removeEventListener("popstate", note);
  }, []);
  useLayoutEffect(() => {
    if (reopened.current) router.refresh();
    reopened.current = false;
  }, [pathname, params, router]);
  // A tab goes back to where it was left, and Library to the video that was open. Tapped again from there, it goes to its first page.
  const [video, setVideo] = useState<string | null>(null);
  const [left, setLeft] = useState<Partial<Record<Tab, Left | null>>>({});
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
  // The mark goes to a tab as it is tapped, ahead of its page.
  const [moving, startMoving] = useTransition();
  const [marked, setMarked] = useOptimistic(section);
  const tab = (href: Tab) => {
    const back = left[href] ?? null, to = (href === "/watch" && video) || back?.href || href;
    return {
      href: to, className: "nav-link", "aria-current": section === href ? ("page" as const) : undefined, "data-on": marked === href || undefined,
      onClick: (e: MouseEvent) => {
        if (opensElsewhere(e)) return;
        e.preventDefault();
        returnTo(account, href, back);
        startMoving(() => {
          setMarked(href);
          // One that was left further down is scrolled there once it is back, in place of to its top.
          router.push(to, { scroll: !back });
        });
        // A video goes on playing, and Library has nothing else to put back.
        if (address !== href || href === "/watch") return;
        // With a shared link still in the address, starting over would only look it up again.
        if (params.size) again.current = true;
        else startOver(account, href);
      },
    };
  };
  const [more, setMore] = useState(false);
  const lastCount = useRef(0);
  useEffect(() => { setMore(reviewCount > lastCount.current); lastCount.current = reviewCount; }, [reviewCount]);
  const top = useRef<HTMLElement>(null);
  const { mark, ready } = useMark(top, marked);
  const waiting = reviewCount > 0 && <span className="count" data-more={more || undefined}>{reviewCount > 99 ? "99+" : reviewCount}<span className="sr-only"> to review</span></span>;
  return (
    <>
      <button type="button" className="skip" onClick={focusOnPage}>Skip to content</button>
      <nav ref={top} className="topbar" aria-label="Main" data-ready={ready || undefined} style={{ alignItems: "center", gap: 6, marginBottom: 28 }}>
        <Mark mark={mark} />
        <Link href="/" style={{ color: C.text, textDecoration: "none", marginRight: "auto" }}><Logo width={34} /></Link>
        {LINKS.map((l) => (
          <Link key={l.href} {...tab(l.href)} style={{ display: "inline-flex", alignItems: "center", gap: 6, padding: "6px 12px" }}>
            {l.label}
            {l.href === "/history" && waiting}
          </Link>
        ))}
      </nav>
      <nav className="tabbar" aria-label="Main" data-moving={moving || undefined}>
        {marked && <span className="mark" aria-hidden data-primary={marked === PRIMARY || undefined} style={{ "--tab": IN_BAR.findIndex((l) => l.href === marked) } as CSSProperties} />}
        {IN_BAR.map((l) => (
          <Link key={l.href} {...tab(l.href)} data-primary={l.href === PRIMARY || undefined}>
            <span className="tab-icon">
              {l.icon ?? today}
              {l.href === "/history" && waiting}
            </span>
            {l.label}
          </Link>
        ))}
      </nav>
      {moving && <div className="on-the-way"><Filling size={64} /></div>}
    </>
  );
}
