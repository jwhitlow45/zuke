import { Filling, Learning } from "@/components/pages/Settings";
import { SettingsFrame } from "@/components/SettingsFrame";
import { Pane } from "@/components/Shell";
import { goalsOf } from "@/lib/goals";
import { requireUser } from "@/lib/session";
import { localDay } from "@/lib/time";

export const metadata = { title: "Settings" };

export default async function Page() {
  const user = await requireUser(), goals = await goalsOf(user);
  return (
    <Pane user={user}>
      <SettingsFrame user={user} current="/settings">
        <div className="columns"><Learning user={user} goals={goals} today={localDay(new Date(), user.timezone, user.day_start_hour)} /><Filling user={user} /></div>
      </SettingsFrame>
    </Pane>
  );
}
