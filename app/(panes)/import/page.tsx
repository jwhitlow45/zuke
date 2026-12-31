import { Import } from "@/components/pages/Import";
import { SettingsFrame } from "@/components/SettingsFrame";
import { Pane } from "@/components/Shell";
import { PageTitle } from "@/components/ui";
import { importQueue } from "@/lib/importQueue";
import { requireUser } from "@/lib/session";

export const metadata = { title: "Import" };

export default async function Page() {
  const user = await requireUser();
  const queue = await importQueue(user.id);
  return (
    <Pane user={user}>
      <SettingsFrame user={user} current="/import">
        <PageTitle back="/settings" note={"Importing a file again only adds what is\u00a0new."}>Import</PageTitle>
        <Import {...queue} />
      </SettingsFrame>
    </Pane>
  );
}
