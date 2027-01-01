import type { ReactNode } from "react";
import type { User } from "@/lib/auth";
import { barOf } from "@/lib/bar";
import { menuCounts } from "@/lib/menu";
import { lookOf } from "@/lib/themes";
import { version } from "@/lib/version";
import { BarProvider } from "./TabBar";
import { Beneath } from "./Drawer";
import { FollowTheme } from "./FollowTheme";
import { Fresh } from "./Fresh";
import { FullTitle } from "./FullTitle";
import { Told } from "./Told";
import { VesselProvider } from "./Lively";
import { Nav } from "./Nav";
import { NewVersion } from "./NewVersion";
import { SavedMark } from "./SavedMark";
import { Waiting } from "./waiting";


/** The menu and whatever else stays while the pages inside change. See app/(panes)/layout.tsx. */
export async function Shell({ user, children }: { user: User; children: ReactNode }) {
  const [first, build] = await Promise.all([menuCounts(user), version()]);
  return (
    <VesselProvider value={user.vessel}>
      <div className="shell">
        <SavedMark />
        <BarProvider bar={barOf(user.bar)}>
          <Nav first={first} account={user.id} />
          <NewVersion build={build} />
          <FollowTheme first={lookOf(user)} />
          {children}
          <FullTitle />
          <Told />
        </BarProvider>
      </div>
    </VesselProvider>
  );
}

/** One page inside the Shell. With `beneath`, the page itself is empty and its video follows from the stage, over what is given here. */
export async function Pane({ user, beneath, children }: { user: User; beneath?: ReactNode; children: ReactNode }) {
  return (
    <>
      <Waiting {...await menuCounts(user)} />
      {beneath ? <><Beneath>{beneath}</Beneath>{children}</> : <main><Fresh>{children}</Fresh></main>}
    </>
  );
}
