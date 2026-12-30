import { Dashboard } from "@/components/pages/Dashboard";
import { Pane } from "@/components/Shell";
import { isRange } from "@/lib/categories";
import { lookAtPlaylists } from "@/lib/connections";
import { one } from "@/lib/db";
import { requireUser } from "@/lib/session";
import { dashboard } from "@/lib/today";
import { languageFrom, readParams } from "@/lib/params";

export const metadata = { title: "Today" };

export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await requireUser();
  const params = await readParams(searchParams);
  const languages = user.languages.map((l) => l.language);
  const language = languageFrom(user, params);
  const asked = Number(params.range);
  const range = isRange(asked) ? asked : user.today_range;
  const [data, any] = await Promise.all([dashboard(user, language, range), one("SELECT 1 FROM entries WHERE user_id = $1 LIMIT 1", [user.id]), lookAtPlaylists(user.id)]);
  return (
    <Pane user={user}>
      <Dashboard data={data} languages={languages} language={language} range={range} usual={user.today_range} isNew={!any} vessel={user.vessel} recaps={user.recaps} />
    </Pane>
  );
}
