import { History, Tabs, type HistoryEntry } from "@/components/pages/History";
import { Shell } from "@/components/Shell";
import { PageTitle } from "@/components/ui";
import { one, query } from "@/lib/db";
import { requireUser } from "@/lib/session";
import { DAY } from "@/lib/stats";
import { readParams } from "@/lib/params";

const PAGE = 60;

export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await requireUser();
  const params = await readParams(searchParams);
  const search = (params.q ?? "").trim().slice(0, 100);
  const page = Math.min(10_000, Math.max(1, Math.trunc(Number(params.page)) || 1));
  const [rows, waiting] = await Promise.all([
    query<Omit<HistoryEntry, "occurred_at"> & { occurred_at: Date }>(
      `SELECT id, ${DAY}::text AS day, sum(seconds) OVER (PARTITION BY ${DAY})::int AS day_seconds, language, category, title, series, source, library, url, occurred_at, seconds,
         estimated, subtitle_language, tagged_language, language_reason, units, unit_name, notes, media_ref->>'youtube' AS video
       FROM entries WHERE user_id = $1 AND status = 'logged' AND ($4 = '' OR strpos(lower(title || ' ' || COALESCE(series, '')), lower($4)) > 0)
       ORDER BY occurred_at DESC, id LIMIT $5 OFFSET $6`,
      [user.id, user.timezone, user.day_start_hour, search, PAGE + 1, (page - 1) * PAGE],
    ),
    one<{ n: number }>("SELECT count(*)::int AS n FROM entries WHERE user_id = $1 AND status = 'review'", [user.id]),
  ]);
  return (
    <Shell user={user}>
      <PageTitle>History</PageTitle>
      <Tabs current="history" reviewCount={waiting?.n ?? 0} />
      <History entries={rows.slice(0, PAGE).map((r) => ({ ...r, occurred_at: r.occurred_at.toISOString() }))} languages={user.languages.map((l) => l.language)} timezone={user.timezone} search={search} page={page} hasMore={rows.length > PAGE} />
    </Shell>
  );
}
