import { redirect } from "next/navigation";
import { barOf, PAGE_OF } from "@/lib/bar";
import { one } from "@/lib/db";
import { readParams } from "@/lib/params";
import { requireUser } from "@/lib/session";

/** Opening Zuke leads to the page each person starts with. */
export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await requireUser();
  const { range, language } = await readParams(searchParams);
  // Today was at this address once, and its links may still be around.
  if (range || language) redirect(`${PAGE_OF.today}?${new URLSearchParams({ ...(range && { range }), ...(language && { language }) })}`);
  // Today says how to begin, and the other pages would be empty.
  if (!user.bar?.start && !(await one("SELECT 1 FROM entries WHERE user_id = $1 LIMIT 1", [user.id]))) redirect(PAGE_OF.today);
  redirect(PAGE_OF[barOf(user.bar).start]);
}
