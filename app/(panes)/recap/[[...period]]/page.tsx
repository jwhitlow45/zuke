import { redirect } from "next/navigation";
import { Tabs } from "@/components/pages/History";
import { Recap } from "@/components/pages/Recap";
import { Pane } from "@/components/Shell";
import { PageTitle } from "@/components/ui";
import { languageFrom, readParams } from "@/lib/params";
import { periodName, recapHref } from "@/lib/periods";
import { recap } from "@/lib/recap";
import { reviewCount } from "@/lib/review";
import { requireUser } from "@/lib/session";

export async function generateMetadata({ params }: { params: Promise<{ period?: string[] }> }) {
  const [period = ""] = (await params).period ?? [];
  return { title: /^\d{4}(-(0[1-9]|1[0-2]))?$/.test(period) ? periodName(period) : "Months" };
}

/** A month as /recap/2026-11, a year as /recap/2026, and the newest month as /recap. */
export default async function Page({ params, searchParams }: { params: Promise<{ period?: string[] }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await requireUser();
  const language = languageFrom(user, await readParams(searchParams));
  const [wanted, ...more] = (await params).period ?? [];
  const [data, waiting] = await Promise.all([recap(user, language, wanted), reviewCount(user.id)]);
  // A month with nothing in it has no page, such as any before the first entry.
  if (wanted && (more.length > 0 || data?.period !== wanted)) redirect(recapHref(null, language));
  return (
    <Pane user={user}>
      {/* The same heading as beside it in History, so the tabs stay under the finger that taps them. */}
      <PageTitle>History</PageTitle>
      <Tabs current="recap" reviewCount={waiting} />
      <Recap data={data} languages={user.languages.map((l) => l.language)} language={language} />
    </Pane>
  );
}
