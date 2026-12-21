import Link from "next/link";
import { Sources } from "@/components/pages/Sources";
import { SettingsFrame } from "@/components/SettingsFrame";
import { Shell } from "@/components/Shell";
import { PageTitle } from "@/components/ui";
import { listConnections, listMembers } from "@/lib/connections";
import { requireUser } from "@/lib/session";

export default async function Page({ searchParams }: { searchParams: Promise<{ problem?: string }> }) {
  const { problem } = await searchParams;
  const user = await requireUser();
  const [connections, members] = await Promise.all([
    listConnections(user.id),
    listMembers(user),
  ]);
  return (
    <Shell user={user}>
      <SettingsFrame user={user} current="/sources">
        <PageTitle back="/settings" note={<>These track on their own, on every device. For the rest, <Link href="/log">log it</Link> or <Link href="/import">import a file</Link>.</>}>Sources</PageTitle>
        <Sources problem={problem?.slice(0, 300)} connections={connections} languages={user.languages.map((l) => l.language)} members={members} me={user.id} />
      </SettingsFrame>
    </Shell>
  );
}
