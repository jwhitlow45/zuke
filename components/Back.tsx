"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { Icon, ICON } from "./Icon";

/** Returns to the page before this one, or to `href` when Zuke was opened right here. With `always`, it goes to `href` every time. */
export function Back({ href, always }: { href: string; always?: boolean }) {
  const router = useRouter();
  return (
    <Link
      href={href}
      aria-label="Back"
      className="back"
      onClick={(e) => {
        // Counts only pages of this site, so it never leads out of Zuke. Older browsers follow the link.
        if (always || !(window as { navigation?: { canGoBack: boolean } }).navigation?.canGoBack) return;
        e.preventDefault();
        router.back();
      }}
    >
      <Icon d={ICON.back} size={24} />
    </Link>
  );
}
