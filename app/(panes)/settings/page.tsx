import { Filling, Learning } from "@/components/pages/Settings";
import { SettingsFrame } from "@/components/SettingsFrame";
import { Pane } from "@/components/Shell";
import { requireUser } from "@/lib/session";

export const metadata = { title: "Settings" };

export default async function Page() {
  const user = await requireUser();
  return (
    <Pane user={user}>
      <SettingsFrame user={user} current="/settings">
        <div className="columns"><Learning user={user} /><Filling user={user} /></div>
      </SettingsFrame>
    </Pane>
  );
}
