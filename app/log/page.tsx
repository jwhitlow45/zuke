import { Log, type Recent } from "@/components/pages/Log";
import { Shell } from "@/components/Shell";
import { query } from "@/lib/db";
import { requireUser } from "@/lib/session";
import { readParams } from "@/lib/params";

/** Also where the phone's share sheet lands: see the manifest in app/icons. */
export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const params = await readParams(searchParams);
  // Android apps disagree about which field carries the link. YouTube uses text.
  const shared = [params.url, params.text, params.title].find((v) => v && /https?:\/\//i.test(v)) ?? null;
  const user = await requireUser({ returnTo: shared ? `/log?url=${encodeURIComponent(shared)}` : undefined });
  const recent = await query<Recent>(
    `SELECT title, series, category, language, seconds, subtitle_language, url FROM (
       SELECT DISTINCT ON (lower(coalesce(series, title))) * FROM entries
       WHERE user_id = $1 AND status = 'logged' AND source IN ('manual', 'timer') ORDER BY lower(coalesce(series, title)), occurred_at DESC
     ) latest ORDER BY occurred_at DESC LIMIT 6`,
    [user.id],
  );
  return (
    <Shell user={user}>
      <Log languages={user.languages.map((l) => l.language)} timezone={user.timezone} recent={recent} shared={shared} />
    </Shell>
  );
}
