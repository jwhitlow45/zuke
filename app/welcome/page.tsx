import { redirect } from "next/navigation";
import { Welcome } from "@/components/pages/Welcome";
import { listConnections, listMembers } from "@/lib/connections";
import { isDesktop } from "@/lib/desktop";
import { requireUser } from "@/lib/session";

export const metadata = { title: "Welcome" };

export default async function Page() {
  const user = await requireUser({ allowNew: true });
  if (user.onboarded) redirect("/");
  const [connections, members] = await Promise.all([listConnections(user.id), listMembers(user)]);
  return <Welcome user={user} timezones={Intl.supportedValuesOf("timeZone")} connections={connections} members={members} desktop={isDesktop()} />;
}
