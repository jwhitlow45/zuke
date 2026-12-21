import { redirect } from "next/navigation";
import { Login } from "@/components/pages/Auth";
import { hasUsers } from "@/lib/auth";
import { currentUser, safeReturn } from "@/lib/session";
import { readParams } from "@/lib/params";

export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const next = safeReturn((await readParams(searchParams)).next);
  if (await currentUser()) redirect(next);
  if (!(await hasUsers())) redirect("/setup");
  return <Login next={next} />;
}
