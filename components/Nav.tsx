"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useOffline } from "next/offline";
import { useEffect, useId, useLayoutEffect, useMemo, useOptimistic, useRef, useState, useTransition, type CSSProperties, type MouseEvent, type ReactNode } from "react";
import { isOn, PAGE_OF, placeOf, TAB_NAMES, tabsIn, type Bar, type TabId } from "@/lib/bar";
import type { Counts } from "@/lib/menu";
import { C } from "@/lib/theme";
import { vesselInfo } from "@/lib/vessels";
import { useTabsAhead } from "./ahead";
import { useBar, useSwaps, useTabs } from "./TabBar";
import { Mark, opensElsewhere, useMark } from "./Choice";
import { focusOnPage } from "./focus";
import { Filling, Logo, useVessel } from "./Lively";
import { openDeck, openVideo, placesOf } from "./places";
import { PAGE_ICON, TAB_BODY, TAB_ICON } from "./tabIcon";
import { TabMenu, useHold } from "./TabMenu";
import { addressOf, goingBack, isOpen, KEPT, keepTab, land, landBack, leaveAt, leftAt, returnTo, startOver, tabOf, tabOfAddress, wholeAddress, type Left, type Tab } from "./tabs";
import { useAway } from "./useAway";
import { useWaiting } from "./waiting";

const icon = (path: string, under?: ReactNode) => (
  <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    {under}
    <path d={path} />
  </svg>
);

/** A little of it shows from the first minute on. */
const LEAST = 0.08;
/** The outline covers this much of the bottom, so the level starts above it. */
const OUTLINE = 1;
/** What the person fills, as full as today is. */
function Vessel({ share }: { share: number | null }) {
  const id = vesselInfo(useVessel()).id, clip = useId(), { body, from, to, line } = TAB_BODY[id];
  if (share === null) return icon(TAB_ICON[id]);
  const level = share > 0 ? Math.max(LEAST, share) : 0;
  return icon(line ? TAB_ICON[id].replace(line, "") : TAB_ICON[id], (
    <>
      <clipPath id={clip}><path d={body} /></clipPath>
      <g clipPath={`url(#${clip})`}><rect className="tab-level" width="24" height="24" stroke="none" fill="currentColor" style={{ translate: `0 ${level > 0 ? to - OUTLINE - (to - OUTLINE - from) * level : to}px` }} /></g>
    </>
  ));
}

const ICONS = Object.fromEntries(Object.entries(PAGE_ICON).map(([id, path]) => [id, icon(path)])) as Record<keyof typeof PAGE_ICON, ReactNode>;
/** That of Today is whatever the person fills, up to `share` of it. */
export const useTabIcons = (share: number | null): Record<TabId, ReactNode> => ({ ...ICONS, today: <Vessel share={share} /> });

/** What the styles need to know about a bar, and about one tab in it. */
export const barLook = (bar: Bar) => ({
  "data-kind": bar.kind, "data-labels": bar.kind === "named" ? "one" : isOn(bar, "labels") ? "all" : "none",
  "data-many": bar.order.length > 5 || undefined, "data-mark": bar.mark, "data-place": placeOf(bar), "data-colored": bar.colored || undefined, "data-clear": bar.clear > 0 || undefined,
});
/** Never all clear, and a colored one less so, because its tabs have to be read on whatever is under it. */
export const barStyle = (bar: Bar) => ({ "--tabs": bar.order.length, "--solid": `${100 - bar.clear * (bar.colored ? 0.45 : 0.75)}%`, "--near": `${bar.clear}%` }) as CSSProperties;
export const tabLook = (bar: Bar, id: TabId) => ({ "data-round": (id === bar.start && isOn(bar, "round")) || undefined, "data-lit": (id === bar.start && isOn(bar, "highlight")) || undefined });

/** The wrapper moves an icon and its name together, where the name stands beside it. */
export const TabFace = ({ icon, name, children }: { icon: ReactNode; name: string; children?: ReactNode }) => (
  <span className="tab-face"><span className="tab-icon">{icon}{children}</span><span className="tab-name">{name}</span></span>
);

/** As in the styles, from where on the bar makes way for a menu at the top. */
const WIDE = "(min-width: 820px)";
const most = (count: number) => (count > 99 ? "99+" : count);

/** Stays in place while the pages under it change, so its mark can slide from one tab to the next. */
export function Nav({ first, account }: { first: Counts; account: string }) {
  const { review: reviewCount, due, today } = useWaiting(first);
  const params = useSearchParams(), pathname = usePathname(), router = useRouter();
  const { bar } = useBar(), icons = useTabIcons(isOn(bar, "level") ? today : null), inBar = useTabs(), inMenu = useMemo(() => tabsIn(bar, true), [bar]);
  useTabsAhead(inMenu);
  /** The bar can have less tabs than the menu of a wide screen, and then another one is open on the same page. */
  const sections = { bar: tabOf(pathname, params, inBar), menu: tabOf(pathname, params, inMenu.map((id) => PAGE_OF[id])) };
  const address = addressOf(pathname, params), here = wholeAddress(pathname, params);
  // Before the effects of a video opening on this page, which look up where it was left.
  useLayoutEffect(() => placesOf(account), [account]);
  // How far down the page is, read as it moves: once it is left, what is there belongs to the next one.
  const y = useRef(0);
  useLayoutEffect(() => {
    const arrived = goingBack.end === null ? null : landBack(here, goingBack.end);
    goingBack.from = here;
    y.current = window.scrollY;
    // The address is the next one's before this hears of it, and what scrolls then is no longer this page.
    const move = () => { if (isOpen(here)) y.current = window.scrollY; };
    window.addEventListener("scroll", move, { passive: true });
    return () => { arrived?.(); leaveAt(here, y.current); window.removeEventListener("scroll", move); };
  }, [here]);
  useLayoutEffect(() => {
    land(address);
    y.current = window.scrollY;
    const keep = () => keepTab(account, matchMedia(WIDE).matches ? sections.menu : sections.bar, address, y.current);
    keep();
    window.addEventListener("pagehide", keep);
    return () => { keep(); window.removeEventListener("pagehide", keep); };
  }, [account, sections.bar, sections.menu, address]);
  // A page that somebody goes back to is there at once, as Next kept it, but what is on it may have changed since.
  useLayoutEffect(() => {
    if (goingBack.end !== null) router.refresh();
    goingBack.end = null;
  }, [pathname, params, router]);
  // A tab goes back to where it was left, Library to the video that was open, and Cards to the deck. Tapped again from there, it goes to its first page.
  const [opened, setOpened] = useState<Partial<Record<Tab, string | null>>>({});
  const [left, setLeft] = useState<Partial<Record<Tab, Left | null>>>({});
  const ownCards = inBar.includes("/cards");
  useEffect(() => {
    setOpened({ "/watch": openVideo(!ownCards), "/cards": openDeck() });
    setLeft(Object.fromEntries(KEPT.map((t) => [t, leftAt(account, t)])));
  }, [account, sections.bar, sections.menu, ownCards]);
  const again = useRef<Tab | null>(null);
  useEffect(() => {
    const tab = again.current;
    if (!tab) return;
    again.current = null;
    // After the form has kept itself for the last time, which it does along with this.
    queueMicrotask(() => startOver(account, tab));
  }, [account, params]);
  // The mark goes to a tab as it is tapped, ahead of its page.
  const [moving, startMoving] = useTransition(), unreached = useOffline();
  const [ahead, setAhead] = useOptimistic<Tab | undefined>(undefined);
  const go = (to: string, tab: Tab | undefined, scroll = true) => startMoving(() => {
    setAhead(tab);
    router.push(to, { scroll });
  });
  const tab = (href: Tab, section: Tab | undefined) => {
    const here = section === href, back = (!here && left[href]) || null, to = (!here && opened[href]) || back?.href || href;
    return {
      href: to, className: "nav-link", "aria-current": here ? ("page" as const) : undefined, "data-on": (ahead ?? section) === href || undefined,
      onClick: (e: MouseEvent) => {
        if (opensElsewhere(e)) return;
        e.preventDefault();
        returnTo(account, href, back);
        // One that was left further down is scrolled there once it is back, in place of to its top.
        go(to, href, !back);
        // A video goes on playing, and Library has nothing else to put back.
        if (address !== href || href === "/watch") return;
        // With a shared link still in the address, starting over would only look it up again.
        if (params.size) again.current = href;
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
  const { mark, ready } = useMark(top, ahead ?? sections.menu);
  const marked = ahead ?? sections.bar;
  const { held, close, beside, listen } = useHold(isOn(bar, "menus"));
  /** On the way to what it is about, which is Settings for a page whose tab was taken away. */
  const reviewed: Tab = inBar.includes("/history") ? "/history" : "/settings";
  const badge = (href: Tab, reviewed: Tab) =>
    href === reviewed ? reviewCount > 0 && <span className="count" data-more={more || undefined}>{most(reviewCount)}<span className="sr-only"> to review</span></span>
      : href === "/cards" && isOn(bar, "due") && due > 0 && <span className="count calm">{most(due)}<span className="sr-only"> due</span></span>;
  const share = isOn(bar, "level") && today !== null && <span className="sr-only">, {Math.round(today * 100)}% of the goal</span>;
  return (
    <>
      <button type="button" className="skip" onClick={focusOnPage}>Skip to content</button>
      <nav ref={top} className="topbar" aria-label="Main" data-ready={ready || undefined} style={{ alignItems: "center", gap: 6, marginBottom: 28 }}>
        <Mark mark={mark} />
        <Link href={PAGE_OF[bar.start]} style={{ color: C.text, textDecoration: "none", marginRight: "auto" }}><Logo width={34} /></Link>
        {inMenu.map((id) => (
          <Link key={id} {...tab(PAGE_OF[id], sections.menu)} style={{ display: "inline-flex", alignItems: "center", gap: 6, padding: "6px 12px" }}>
            {TAB_NAMES[id]}
            {badge(PAGE_OF[id], "/history")}
          </Link>
        ))}
      </nav>
      <nav ref={bottom} className="tabbar" aria-label="Main" {...barLook(bar)} data-moving={moving || undefined} style={barStyle(bar)} {...listen}>
        {marked && <span className="mark" aria-hidden data-round={(marked === PAGE_OF[bar.start] && isOn(bar, "round")) || undefined} style={{ "--tab": bar.order.findIndex((id) => PAGE_OF[id] === marked) } as CSSProperties} />}
        {bar.order.map((id) => (
          <Link key={id} {...tab(PAGE_OF[id], sections.bar)} className="nav-link tab" draggable={false} data-tab={id} {...tabLook(bar, id)}>
            <TabFace icon={icons[id]} name={TAB_NAMES[id]}>{badge(PAGE_OF[id], reviewed)}{id === "today" && share}</TabFace>
          </Link>
        ))}
      </nav>
      {held && <TabMenu key={held.id} held={held} bar={bar} review={reviewCount} onGo={(to) => go(to, tabOfAddress(to, inBar))} onClose={close} onBeside={beside} />}
      {moving && !unreached && <div className="on-the-way"><Filling size={64} /></div>}
    </>
  );
}
