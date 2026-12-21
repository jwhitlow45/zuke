"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";

/** Returns to the page before this one, or to `href` when Zuke was opened right here. */
export function Back({ href }: { href: string }) {
  const router = useRouter();
  return (
    <Link
      href={href}
      aria-label="Back"
      className="back"
      onClick={(e) => {
        // Counts only pages of this site, so it never leads out of Zuke. Older browsers follow the link.
        if (!(window as { navigation?: { canGoBack: boolean } }).navigation?.canGoBack) return;
        e.preventDefault();
        router.back();
      }}
    >
      <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M15 5l-7 7 7 7" /></svg>
    </Link>
  );
}
