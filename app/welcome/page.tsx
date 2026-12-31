import { redirect } from "next/navigation";
import { Welcome } from "@/components/pages/Welcome";
import { listConnections, listMembers } from "@/lib/connections";
import { isDesktop } from "@/lib/desktop";
import { goalsOf } from "@/lib/goals";
import { requireUser } from "@/lib/session";
import { localDay } from "@/lib/time";
import { youtubeKeyFor } from "@/lib/youtubeKey";

export const metadata = { title: "Welcome" };

export default async function Page() {
  const user = await requireUser({ allowNew: true });
  if (user.onboarded) redirect("/");
  const [connections, members, goals] = await Promise.all([listConnections(user.id), listMembers(user), goalsOf(user)]);
  return <Welcome user={user} timezones={Intl.supportedValuesOf("timeZone")} connections={connections} members={members} desktop={isDesktop()} youtubeKey={youtubeKeyFor(user)} goals={goals} today={localDay(new Date(), user.timezone, user.day_start_hour)} />;
}
