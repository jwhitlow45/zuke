import type { ReactNode } from "react";
import type { User } from "@/lib/auth";
import { reviewCount } from "@/lib/review";
import { VesselProvider } from "./Lively";
import { Beneath } from "./Drawer";
import { Fresh } from "./Fresh";
import { Nav } from "./Nav";
import { SavedMark } from "./SavedMark";

/** The frame around every signed in page. With `beneath`, the page itself is empty and its video follows from the stage, over what is given here. */
export async function Shell({ user, beneath, children }: { user: User; beneath?: ReactNode; children: ReactNode }) {
  return (
    <VesselProvider value={user.vessel}>
      <div className={beneath ? "shell before-stage" : "shell"}>
        <SavedMark />
        <Nav reviewCount={await reviewCount(user.id)} account={user.id} />
        {beneath ? <><Beneath>{beneath}</Beneath>{children}</> : <main><Fresh>{children}</Fresh></main>}
      </div>
    </VesselProvider>
  );
}
