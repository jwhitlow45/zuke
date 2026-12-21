import { Learning } from "@/components/pages/Settings";
import { SettingsFrame } from "@/components/SettingsFrame";
import { Shell } from "@/components/Shell";
import { PageTitle } from "@/components/ui";
import { requireUser } from "@/lib/session";

/** The list of settings. Wide screens show the first one beside it instead of an empty half. */
export default async function Page() {
  const user = await requireUser();
  return (
    <Shell user={user}>
      <SettingsFrame user={user} current="/settings">
        <PageTitle>Languages and goals</PageTitle>
        <Learning user={user} timezones={Intl.supportedValuesOf("timeZone")} />
      </SettingsFrame>
    </Shell>
  );
}
