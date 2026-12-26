import { BadInvite, ResetPassword, SignUp } from "@/components/pages/Auth";
import { inviteKind } from "@/lib/auth";
import { readParams } from "@/lib/params";

export const metadata = { title: "Invitation" };

export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const token = (await readParams(searchParams)).token ?? "";
  const kind = token ? await inviteKind(token) : null;
  return kind === "signup" ? <SignUp invite={token} /> : kind === "reset" ? <ResetPassword token={token} /> : <BadInvite />;
}
