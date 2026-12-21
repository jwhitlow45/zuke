import Link from "next/link";
import { Frame } from "@/components/Frame";
import { Quiet } from "@/components/Lively";
import { Shell } from "@/components/Shell";
import { Card, PageTitle } from "@/components/ui";
import { currentUser } from "@/lib/session";

/** With the menu, because on a home screen there is no other way back. */
export default async function NotFound() {
  const user = await currentUser().catch(() => null);
  if (!user) return <Frame title="Nothing here" note="There is no page at this address."><Link className="button" href="/">Go to Zuke</Link></Frame>;
  return (
    <Shell user={user}>
      <PageTitle>Nothing here</PageTitle>
      <Card><Quiet>There is no page at this address. <Link href="/">Go to Today</Link></Quiet></Card>
    </Shell>
  );
}
