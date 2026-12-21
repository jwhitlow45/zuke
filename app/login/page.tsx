import { redirect } from "next/navigation";
import { Login } from "@/components/pages/Auth";
import { hasUsers } from "@/lib/auth";
import { currentUser, safeReturn } from "@/lib/session";

export default async function Page({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  const next = safeReturn((await searchParams).next);
  if (await currentUser()) redirect(next);
  if (!(await hasUsers())) redirect("/setup");
  return <Login next={next} />;
}
