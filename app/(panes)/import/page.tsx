import { Import } from "@/components/pages/Import";
import { SettingsFrame } from "@/components/SettingsFrame";
import { Pane } from "@/components/Shell";
import { PageTitle } from "@/components/ui";
import { one, query } from "@/lib/db";
import { requireUser } from "@/lib/session";

export const metadata = { title: "Import" };

export default async function Page() {
  const user = await requireUser();
  const [waiting, failed] = await Promise.all([
    one<{ n: number }>("SELECT count(*)::int AS n FROM import_items WHERE user_id = $1 AND error IS NULL", [user.id]),
    query<{ title: string | null; url: string; error: string }>("SELECT title, url, error FROM import_items WHERE user_id = $1 AND error IS NOT NULL ORDER BY id DESC LIMIT 20", [user.id]),
  ]);
  return (
    <Pane user={user}>
      <SettingsFrame user={user} current="/import">
        <PageTitle back="/settings" note={"Importing a file again only adds what is\u00a0new."}>Import</PageTitle>
        <Import waiting={waiting?.n ?? 0} failed={failed} />
      </SettingsFrame>
    </Pane>
  );
}
