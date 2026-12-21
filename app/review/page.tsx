import { Review, Tabs } from "@/components/pages/History";
import { Shell } from "@/components/Shell";
import { PageTitle } from "@/components/ui";
import { one } from "@/lib/db";
import { reviewGroups } from "@/lib/review";
import { requireUser } from "@/lib/session";
import { C } from "@/lib/theme";
import { readParams } from "@/lib/params";

export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await requireUser();
  const skipped = (await readParams(searchParams)).show === "skipped";
  const [groups, waiting] = await Promise.all([
    reviewGroups(user.id, skipped ? "skipped" : "review"),
    one<{ n: number }>("SELECT count(*)::int AS n FROM entries WHERE user_id = $1 AND status = 'review'", [user.id]),
  ]);
  return (
    <Shell user={user}>
      {/* The same heading as beside it in History, so the tabs stay under the finger that taps them. */}
      <PageTitle>History</PageTitle>
      <Tabs current={skipped ? "skipped" : "review"} reviewCount={waiting?.n ?? 0} />
      {groups.length > 0 && (
        <p style={{ color: C.muted, fontSize: 15, marginBottom: 12 }}>
          {skipped ? "Other languages are not counted. They stay here for two weeks, in case one was skipped by\u00a0mistake." : "Was this your language? The audio did not say. One answer can cover a whole\u00a0show."}
        </p>
      )}
      <Review groups={groups} languages={user.languages.map((l) => l.language)} skipped={skipped} />
    </Shell>
  );
}
