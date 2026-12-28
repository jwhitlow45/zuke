"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useLayoutEffect, useOptimistic, useRef, useState, useTransition, type CSSProperties, type MouseEvent, type ReactNode } from "react";
import { isOn, PAGE_OF, placeOf, TAB_NAMES, type Bar, type TabId } from "@/lib/bar";
import { C } from "@/lib/theme";
import { vesselInfo } from "@/lib/vessels";
import { useTabsAhead } from "./ahead";
import { useBar, useSwaps } from "./TabBar";
import { Mark, opensElsewhere, useMark } from "./Choice";
import { focusOnPage } from "./focus";
import { Filling, Logo, useVessel } from "./Lively";
import { openVideo, placesOf } from "./places";
import { TAB_ICON } from "./tabIcon";
import { addressOf, KEPT, keepTab, land, leftAt, returnTo, startOver, tabOf, type Left, type Tab } from "./tabs";
import { useAway } from "./useAway";
import { useWaiting } from "./waiting";

const icon = (path: string) => (
  <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <path d={path} />
  </svg>
);

const ICONS = {
  library: icon("M4 4.5h4v15H4zM8 7.5h4v12H8zM13.6 6.4l3.8-1 3.6 13.4-3.8 1z"),
  log: icon("M12 5v14M5 12h14"),
  history: icon("M5 6h14M5 12h14M5 18h9"),
  settings: icon("M4 8h9M17 8h3M4 16h3M11 16h9M15 6v4M9 14v4"),
};
/** That of Today is whatever the person fills. */
export const useTabIcons = (): Record<TabId, ReactNode> => ({ ...ICONS, today: icon(TAB_ICON[vesselInfo(useVessel()).id]) });

/** A wide screen reads from left to right, so there Today comes first whatever the bar of a phone looks like. */
const IN_MENU: TabId[] = ["today", "library", "log", "history", "settings"];
/** What the styles need to know about a bar, and about one tab in it. */
export const barLook = (bar: Bar) => ({
  "data-kind": bar.kind, "data-labels": bar.kind === "named" ? "one" : isOn(bar, "labels") ? "all" : "none",
  "data-mark": bar.mark, "data-place": placeOf(bar), "data-colored": bar.colored || undefined, "data-clear": bar.clear > 0 || undefined,
});
/** Never all clear, and a colored one less so, because its tabs have to be read on whatever is under it. */
export const barStyle = (bar: Bar) => ({ "--tabs": bar.order.length, "--solid": `${100 - bar.clear * (bar.colored ? 0.45 : 0.75)}%`, "--near": `${bar.clear}%` }) as CSSProperties;
export const tabLook = (bar: Bar, id: TabId) => ({ "data-round": (id === bar.start && isOn(bar, "round")) || undefined, "data-lit": (id === bar.start && isOn(bar, "highlight")) || undefined });

/** The wrapper moves an icon and its name together, where the name stands beside it. */
export const TabFace = ({ icon, name, children }: { icon: ReactNode; name: string; children?: ReactNode }) => (
  <span className="tab-face"><span className="tab-icon">{icon}{children}</span><span className="tab-name">{name}</span></span>
);

/** Stays in place while the pages under it change, so its mark can slide from one tab to the next. */
export function Nav({ reviewCount: counted, account }: { reviewCount: number; account: string }) {
  const reviewCount = useWaiting(counted);
  useTabsAhead();
  const params = useSearchParams(), pathname = usePathname(), router = useRouter();
  const section = tabOf(pathname, params), address = addressOf(pathname, params);
  const { bar } = useBar(), icons = useTabIcons();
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
  const top = useRef<HTMLElement>(null), bottom = useRef<HTMLElement>(null);
  useSwaps(bottom, bar.order);
  useAway(bar.hides, address);
  const { mark, ready } = useMark(top, marked);
  const waiting = reviewCount > 0 && <span className="count" data-more={more || undefined}>{reviewCount > 99 ? "99+" : reviewCount}<span className="sr-only"> to review</span></span>;
  return (
    <>
      <button type="button" className="skip" onClick={focusOnPage}>Skip to content</button>
      <nav ref={top} className="topbar" aria-label="Main" data-ready={ready || undefined} style={{ alignItems: "center", gap: 6, marginBottom: 28 }}>
        <Mark mark={mark} />
        <Link href={PAGE_OF[bar.start]} style={{ color: C.text, textDecoration: "none", marginRight: "auto" }}><Logo width={34} /></Link>
        {IN_MENU.map((id) => (
          <Link key={id} {...tab(PAGE_OF[id])} style={{ display: "inline-flex", alignItems: "center", gap: 6, padding: "6px 12px" }}>
            {TAB_NAMES[id]}
            {id === "history" && waiting}
          </Link>
        ))}
      </nav>
      <nav ref={bottom} className="tabbar" aria-label="Main" {...barLook(bar)} data-moving={moving || undefined} style={barStyle(bar)}>
        {marked && <span className="mark" aria-hidden data-round={(marked === PAGE_OF[bar.start] && isOn(bar, "round")) || undefined} style={{ "--tab": bar.order.findIndex((id) => PAGE_OF[id] === marked) } as CSSProperties} />}
        {bar.order.map((id) => (
          <Link key={id} {...tab(PAGE_OF[id])} className="nav-link tab" data-tab={id} {...tabLook(bar, id)}>
            <TabFace icon={icons[id]} name={TAB_NAMES[id]}>{id === "history" && waiting}</TabFace>
          </Link>
        ))}
      </nav>
      {moving && <div className="on-the-way"><Filling size={64} /></div>}
    </>
  );
}
