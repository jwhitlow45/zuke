import { redirect } from "next/navigation";
import { SignUp } from "@/components/pages/Auth";
import { hasUsers } from "@/lib/auth";

export default async function Page() {
  if (await hasUsers()) redirect("/login");
  return <SignUp />;
}
