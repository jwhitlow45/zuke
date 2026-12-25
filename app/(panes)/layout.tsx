import type { ReactNode } from "react";
import { Shell } from "@/components/Shell";
import { currentUser } from "@/lib/session";

/** Around every signed in page. It stays in place from one page to the next, so only what is on them is asked for. */
export default async function Layout({ children }: { children: ReactNode }) {
  const user = await currentUser();
  // The page knows better where to send somebody who is not signed in.
  return user ? <Shell user={user}>{children}</Shell> : children;
}
