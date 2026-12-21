import type { ReactNode } from "react";
import type { User } from "@/lib/auth";
import { one } from "@/lib/db";
import { VesselProvider } from "./Lively";
import { Nav } from "./Nav";

/** The frame around every signed in page. */
export async function Shell({ user, wide, children }: { user: User; wide?: boolean; children: ReactNode }) {
  const waiting = await one<{ n: number }>("SELECT count(*)::int AS n FROM entries WHERE user_id = $1 AND status = 'review'", [user.id]);
  return (
    <VesselProvider value={user.vessel}>
      <div className={wide ? "shell wide" : "shell"}>
        <Nav reviewCount={waiting?.n ?? 0} />
        <main>{children}</main>
      </div>
    </VesselProvider>
  );
}
