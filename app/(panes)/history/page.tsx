import { History, Tabs } from "@/components/pages/History";
import { Pane } from "@/components/Shell";
import { PageTitle } from "@/components/ui";
import { redirect } from "next/navigation";
import { lookAtPlaylists } from "@/lib/connections";
import { PAGE, readHistory } from "@/lib/history";
import { historyHref, readFilter } from "@/lib/historyFilter";
import { reviewCount } from "@/lib/review";
import { requireUser } from "@/lib/session";
import { placeLabel, placeOf } from "@/lib/places";
import { readParams } from "@/lib/params";

export const metadata = { title: "History" };

export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await requireUser();
  const params = await readParams(searchParams);
  const filter = readFilter(params);
  const page = Math.min(10_000, Math.max(1, Math.trunc(Number(params.page)) || 1));
  const [history, waiting] = await Promise.all([
    readHistory(user, filter, page),
    reviewCount(user.id),
    lookAtPlaylists(user.id),
  ]);
  // Deleting the last entry of the last page leaves nothing to show there, which would read as if nothing was logged.
  if (page > 1 && history.rows.length === 0) redirect(historyHref(filter, Math.max(1, Math.ceil((await readHistory(user, filter, 1)).totals.count / PAGE))));
  return (
    <Pane user={user}>
      <PageTitle>History</PageTitle>
      <Tabs current="history" reviewCount={waiting} />
      <History
        entries={history.rows.map((r) => ({ ...r, occurred_at: r.occurred_at.toISOString(), place: placeOf(r).site, from: placeLabel(r) }))}
        languages={user.languages.map((l) => l.language)} places={history.placesUsed} timezone={user.timezone}
        filter={filter} totals={history.totals} options={history.options} page={page} hasMore={history.hasMore}
      />
    </Pane>
  );
}
