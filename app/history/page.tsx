import { History, Tabs, type HistoryEntry } from "@/components/pages/History";
import { Shell } from "@/components/Shell";
import { PageTitle } from "@/components/ui";
import { one, query } from "@/lib/db";
import { requireUser } from "@/lib/session";
import { placeLabel, placeOf, type Origin } from "@/lib/places";
import { DAY, leftOut, ORIGIN_KEY, PLAYED, placesUsed } from "@/lib/stats";
import { readParams } from "@/lib/params";

const PAGE = 60;

export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await requireUser();
  const params = await readParams(searchParams);
  const search = (params.q ?? "").trim().slice(0, 100);
  const page = Math.min(10_000, Math.max(1, Math.trunc(Number(params.page)) || 1));
  const out = await leftOut(user.id);
  const counts = `NOT ${ORIGIN_KEY} = ANY($7::text[])`;
  const [rows, waiting, places] = await Promise.all([
    query<Omit<HistoryEntry, "occurred_at" | "place" | "from"> & Origin & { occurred_at: Date }>(
      `SELECT id, ${DAY}::text AS day, COALESCE(sum(seconds) FILTER (WHERE ${counts}) OVER (PARTITION BY ${DAY}), 0)::int AS day_seconds, ${counts} AS counts, language, category, title, series, source, library, site, ${PLAYED} AS played, url, occurred_at, seconds,
         estimated, subtitle_language, tagged_language, language_reason, units, unit_name, notes, media_ref->>'youtube' AS video
       FROM entries WHERE user_id = $1 AND status = 'logged' AND ($4 = '' OR strpos(lower(title || ' ' || COALESCE(series, '')), lower($4)) > 0)
       ORDER BY occurred_at DESC, id LIMIT $5 OFFSET $6`,
      [user.id, user.timezone, user.day_start_hour, search, PAGE + 1, (page - 1) * PAGE, out],
    ),
    one<{ n: number }>("SELECT count(*)::int AS n FROM entries WHERE user_id = $1 AND status = 'review'", [user.id]),
    placesUsed(user.id),
  ]);
  return (
    <Shell user={user}>
      <PageTitle>History</PageTitle>
      <Tabs current="history" reviewCount={waiting?.n ?? 0} />
      <History entries={rows.slice(0, PAGE).map((r) => ({ ...r, occurred_at: r.occurred_at.toISOString(), place: placeOf(r).site, from: placeLabel(r) }))} languages={user.languages.map((l) => l.language)} places={places} timezone={user.timezone} search={search} page={page} hasMore={rows.length > PAGE} />
    </Shell>
  );
}
