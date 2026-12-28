import Link from "next/link";
import { Frame } from "@/components/Frame";
import { Quiet } from "@/components/Lively";
import { Pane } from "@/components/Shell";
import { Card, PageTitle } from "@/components/ui";
import { currentUser } from "@/lib/session";

export default async function NotFound() {
  const user = await currentUser().catch(() => null);
  if (!user) return <Frame title="There is no page at this address"><Link className="button" href="/">Go to Zuke</Link></Frame>;
  return (
    <Pane user={user}>
      <PageTitle>Page not found</PageTitle>
      <Card><Quiet><Link href="/today">Go to Today</Link></Quiet></Card>
    </Pane>
  );
}
