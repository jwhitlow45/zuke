import { Filling, Learning } from "@/components/pages/Settings";
import { SettingsFrame } from "@/components/SettingsFrame";
import { Shell } from "@/components/Shell";
import { requireUser } from "@/lib/session";

export default async function Page() {
  const user = await requireUser();
  return (
    <Shell user={user}>
      <SettingsFrame user={user} current="/settings">
        <div className="columns"><Learning user={user} /><Filling user={user} /></div>
      </SettingsFrame>
    </Shell>
  );
}
