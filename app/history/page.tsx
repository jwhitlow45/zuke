import { History, Tabs } from "@/components/pages/History";
import { Shell } from "@/components/Shell";
import { PageTitle } from "@/components/ui";
import { one } from "@/lib/db";
import { redirect } from "next/navigation";
import { PAGE, readHistory } from "@/lib/history";
import { historyHref, readFilter } from "@/lib/historyFilter";
import { requireUser } from "@/lib/session";
import { placeLabel, placeOf } from "@/lib/places";
import { readParams } from "@/lib/params";

export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await requireUser();
  const params = await readParams(searchParams);
  const filter = readFilter(params);
  const page = Math.min(10_000, Math.max(1, Math.trunc(Number(params.page)) || 1));
  const [history, waiting] = await Promise.all([
    readHistory(user, filter, page),
    one<{ n: number }>("SELECT count(*)::int AS n FROM entries WHERE user_id = $1 AND status = 'review'", [user.id]),
  ]);
  // Deleting the last entry of the last page leaves nothing to show there, which would read as if nothing was logged.
  if (page > 1 && history.rows.length === 0) redirect(historyHref(filter, Math.max(1, Math.ceil((await readHistory(user, filter, 1)).totals.count / PAGE))));
  return (
    <Shell user={user}>
      <PageTitle>History</PageTitle>
      <Tabs current="history" reviewCount={waiting?.n ?? 0} />
      <History
        entries={history.rows.map((r) => ({ ...r, occurred_at: r.occurred_at.toISOString(), place: placeOf(r).site, from: placeLabel(r) }))}
        languages={user.languages.map((l) => l.language)} places={history.placesUsed} timezone={user.timezone}
        filter={filter} totals={history.totals} options={history.options} page={page} hasMore={history.hasMore}
      />
    </Shell>
  );
}
