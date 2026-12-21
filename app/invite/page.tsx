import { BadInvite, ResetPassword, SignUp } from "@/components/pages/Auth";
import { inviteKind } from "@/lib/auth";

export default async function Page({ searchParams }: { searchParams: Promise<{ token?: string }> }) {
  const token = (await searchParams).token ?? "";
  const kind = token ? await inviteKind(token) : null;
  return kind === "signup" ? <SignUp invite={token} /> : kind === "reset" ? <ResetPassword token={token} /> : <BadInvite />;
}
