"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { isBefore } from "./above";
import { opensElsewhere } from "./Choice";
import { Icon, ICON } from "./Icon";
import { useTabs } from "./TabBar";
import { tabOf, tabOfAddress } from "./tabs";

/** Leads to the page above this one, wherever somebody came from. A page with a tab of its own has none above it. Without `href`, it leads to Settings from a page whose tab was taken away. */
export function Back({ href }: { href?: string }) {
  const tabs = useTabs(), path = usePathname(), own = tabOf(path, useSearchParams(), tabs);
  if (href) return own === tabOfAddress(href, tabs) ? <Arrow href={href} /> : null;
  return own === "/settings" && !path.startsWith("/settings") ? <Arrow href="/settings" narrow /> : null;
}

/** `narrow` is only for a phone, since a wide screen has every tab. */
function Arrow({ href, narrow }: { href: string; narrow?: boolean }) {
  const router = useRouter();
  return (
    <Link
      href={href}
      // In its place, so the browser's own way back does not lead down here again.
      replace
      aria-label="Back"
      className={narrow ? "back on-phone" : "back"}
      onClick={(e) => {
        // Going back keeps the page above as it was left.
        if (opensElsewhere(e) || !isBefore(href)) return;
        e.preventDefault();
        router.back();
      }}
    >
      <Icon d={ICON.back} size={24} />
    </Link>
  );
}
