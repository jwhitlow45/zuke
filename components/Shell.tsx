import type { ReactNode } from "react";
import type { User } from "@/lib/auth";
import { one } from "@/lib/db";
import { VesselProvider } from "./Lively";
import { Beneath } from "./Drawer";
import { Fresh } from "./Fresh";
import { Nav } from "./Nav";
import { SavedMark } from "./SavedMark";

/** The frame around every signed in page. With `beneath`, the page itself is empty and its video follows from the stage, over what is given here. */
export async function Shell({ user, beneath, children }: { user: User; beneath?: ReactNode; children: ReactNode }) {
  const waiting = await one<{ n: number }>("SELECT count(*)::int AS n FROM entries WHERE user_id = $1 AND status = 'review'", [user.id]);
  return (
    <VesselProvider value={user.vessel}>
      <div className={beneath ? "shell before-stage" : "shell"}>
        <SavedMark />
        <Nav reviewCount={waiting?.n ?? 0} account={user.id} />
        {beneath ? <><Beneath>{beneath}</Beneath>{children}</> : <main><Fresh>{children}</Fresh></main>}
      </div>
    </VesselProvider>
  );
}
