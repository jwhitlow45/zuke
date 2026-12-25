import Link from "next/link";
import { Sources } from "@/components/pages/Sources";
import { SettingsFrame } from "@/components/SettingsFrame";
import { Shell } from "@/components/Shell";
import { PageTitle } from "@/components/ui";
import { listConnections, listMembers } from "@/lib/connections";
import { one } from "@/lib/db";
import { EXTENSION_TOKEN } from "@/lib/extension";
import { requireUser } from "@/lib/session";
import { readParams } from "@/lib/params";

export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { problem } = await readParams(searchParams);
  const user = await requireUser();
  const [connections, members, browser] = await Promise.all([
    listConnections(user.id),
    listMembers(user),
    one<{ at: string }>("SELECT to_char(max(last_used_at) AT TIME ZONE $2, 'Mon FMDD') AS at FROM api_tokens WHERE user_id = $1 AND name = $3 HAVING max(last_used_at) IS NOT NULL", [user.id, user.timezone, EXTENSION_TOKEN]),
  ]);
  return (
    <Shell user={user}>
      <SettingsFrame user={user} current="/sources">
        <PageTitle back="/settings" note={<>Once connected, most of these log your time for{"\u00a0"}you. For the rest, <Link href="/log">log it</Link> or <Link href="/import">import a file</Link>.</>}>Sources</PageTitle>
        <Sources problem={problem?.slice(0, 300)} browser={browser?.at ?? null} connections={connections} languages={user.languages.map((l) => l.language)} members={members} me={user.id} />
      </SettingsFrame>
    </Shell>
  );
}
