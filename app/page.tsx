import { Dashboard } from "@/components/pages/Dashboard";
import { Shell } from "@/components/Shell";
import { RANGES, type Range } from "@/lib/categories";
import { one } from "@/lib/db";
import { requireUser } from "@/lib/session";
import { dashboard } from "@/lib/stats";
import { readParams } from "@/lib/params";

export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await requireUser();
  const params = await readParams(searchParams);
  const languages = user.languages.map((l) => l.language);
  const language = languages.length === 1 ? null : languages.includes(params.language ?? "") ? params.language! : null;
  const range = (RANGES as readonly number[]).includes(Number(params.range)) ? (Number(params.range) as Range) : 30;
  const [data, any] = await Promise.all([dashboard(user, language, range), one("SELECT 1 FROM entries WHERE user_id = $1 LIMIT 1", [user.id])]);
  return (
    <Shell user={user}>
      <Dashboard data={data} languages={languages} language={language} range={range} isNew={!any} vessel={user.vessel} />
    </Shell>
  );
}
