import { Shell } from "@/components/Shell";
import { currentUser } from "@/lib/session";
import Missing from "./(panes)/not-found";

/** With the menu, because on a home screen there is no other way back. */
export default async function NotFound() {
  const user = await currentUser().catch(() => null);
  return user ? <Shell user={user}><Missing /></Shell> : <Missing />;
}
