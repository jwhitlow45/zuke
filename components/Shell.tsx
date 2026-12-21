import type { ReactNode } from "react";
import type { User } from "@/lib/auth";
import { one } from "@/lib/db";
import { VesselProvider } from "./Lively";
import { Nav } from "./Nav";

/** The frame around every signed in page. With `stage`, the page itself is empty and its video follows from the stage. */
export async function Shell({ user, stage, children }: { user: User; stage?: boolean; children: ReactNode }) {
  const waiting = await one<{ n: number }>("SELECT count(*)::int AS n FROM entries WHERE user_id = $1 AND status = 'review'", [user.id]);
  return (
    <VesselProvider value={user.vessel}>
      <div className={stage ? "shell before-stage" : "shell"}>
        <Nav reviewCount={waiting?.n ?? 0} account={user.id} />
        {stage ? children : <main>{children}</main>}
      </div>
    </VesselProvider>
  );
}
