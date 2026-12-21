import { redirect } from "next/navigation";
import { Login } from "@/components/pages/Auth";
import { hasUsers } from "@/lib/auth";
import { currentUser } from "@/lib/session";

export default async function Page() {
  if (await currentUser()) redirect("/");
  if (!(await hasUsers())) redirect("/setup");
  return <Login />;
}
