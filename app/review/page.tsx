import { Review, Tabs } from "@/components/pages/History";
import { Shell } from "@/components/Shell";
import { PageTitle } from "@/components/ui";
import { one } from "@/lib/db";
import { reviewGroups } from "@/lib/review";
import { requireUser } from "@/lib/session";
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
      <PageTitle back="/history" note={skipped ? "Other languages are not counted. They stay here for two weeks, in case one was skipped by mistake." : "The audio language was unclear. Your answer can cover the whole show or library."}>
        {skipped ? "Skipped" : "Was this your language?"}
      </PageTitle>
      <Tabs current={skipped ? "skipped" : "review"} reviewCount={waiting?.n ?? 0} />
      <Review groups={groups} languages={user.languages.map((l) => l.language)} skipped={skipped} />
    </Shell>
  );
}
