import { Review, Tabs } from "@/components/pages/History";
import { Shell } from "@/components/Shell";
import { PageTitle } from "@/components/ui";
import { reviewCount, reviewGroups } from "@/lib/review";
import { requireUser } from "@/lib/session";
import { C } from "@/lib/theme";
import { readParams } from "@/lib/params";

export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await requireUser();
  const skipped = (await readParams(searchParams)).show === "skipped";
  const [groups, waiting] = await Promise.all([
    reviewGroups(user.id, skipped ? "skipped" : "review"),
    reviewCount(user.id),
  ]);
  return (
    <Shell user={user}>
      {/* The same heading as beside it in History, so the tabs stay under the finger that taps them. */}
      <PageTitle>History</PageTitle>
      <Tabs current={skipped ? "skipped" : "review"} reviewCount={waiting} />
      {(skipped ? groups.length > 0 : groups.some((g) => g.status === "review")) && (
        <p style={{ color: C.muted, fontSize: 15, marginBottom: 12 }}>
          {skipped ? "Skipped time does not count and is deleted after two\u00a0weeks." : "Time counts once its language is\u00a0chosen. Skip is remembered for next\u00a0time, Dismiss is\u00a0not."}
        </p>
      )}
      <Review groups={groups} languages={user.languages.map((l) => l.language)} skipped={skipped} />
    </Shell>
  );
}
