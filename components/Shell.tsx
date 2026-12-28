import { cache, type ReactNode } from "react";
import type { User } from "@/lib/auth";
import { barOf } from "@/lib/bar";
import { reviewCount } from "@/lib/review";
import { lookOf } from "@/lib/themes";
import { version } from "@/lib/version";
import { BarProvider } from "./TabBar";
import { Beneath } from "./Drawer";
import { FollowTheme } from "./FollowTheme";
import { Fresh } from "./Fresh";
import { VesselProvider } from "./Lively";
import { Nav } from "./Nav";
import { NewVersion } from "./NewVersion";
import { SavedMark } from "./SavedMark";
import { Waiting } from "./waiting";

/** Counted once when the menu and the page in it are drawn together. */
const waiting = cache(reviewCount);

/** The menu and whatever else stays while the pages inside change. See app/(panes)/layout.tsx. */
export async function Shell({ user, children }: { user: User; children: ReactNode }) {
  const [count, build] = await Promise.all([waiting(user.id), version()]);
  return (
    <VesselProvider value={user.vessel}>
      <div className="shell">
        <SavedMark />
        <BarProvider bar={barOf(user.bar)}>
          <Nav reviewCount={count} account={user.id} />
          <NewVersion build={build} />
          <FollowTheme first={lookOf(user)} />
          {children}
        </BarProvider>
      </div>
    </VesselProvider>
  );
}

/** One page inside the Shell. With `beneath`, the page itself is empty and its video follows from the stage, over what is given here. */
export async function Pane({ user, beneath, children }: { user: User; beneath?: ReactNode; children: ReactNode }) {
  return (
    <>
      <Waiting count={await waiting(user.id)} />
      {beneath ? <><Beneath>{beneath}</Beneath>{children}</> : <main><Fresh>{children}</Fresh></main>}
    </>
  );
}
