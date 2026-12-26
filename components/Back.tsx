"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { isBefore } from "./above";
import { opensElsewhere } from "./Choice";
import { Icon, ICON } from "./Icon";

/** Leads to the page above this one, wherever somebody came from. */
export function Back({ href }: { href: string }) {
  const router = useRouter();
  return (
    <Link
      href={href}
      // In its place, so the browser's own way back does not lead down here again.
      replace
      aria-label="Back"
      className="back"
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
