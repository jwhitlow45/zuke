import { redirect } from "next/navigation";
import { Login } from "@/components/pages/Auth";
import { shownName } from "@/components/ssoNotice";
import { inDesktopWindow } from "@/lib/desktop";
import { hasUsers, passwordLogin } from "@/lib/auth";
import { currentUser, safeReturn } from "@/lib/session";
import { ssoConfig } from "@/lib/sso";
import { readParams } from "@/lib/params";

export const metadata = { title: "Sign in" };

export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const params = await readParams(searchParams);
  const next = safeReturn(params.next);
  if (await currentUser()) redirect(next);
  if (!(await hasUsers())) redirect("/setup");
  const sso = ssoConfig();
  return <Login desktop={await inDesktopWindow()} next={next} passwords={passwordLogin()} sso={sso && { name: shownName(sso.name), outcome: params.sso ?? null }} />;
}
