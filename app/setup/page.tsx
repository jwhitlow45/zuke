import { redirect } from "next/navigation";
import { SignUp } from "@/components/pages/Auth";
import { hasUsers } from "@/lib/auth";

export const metadata = { title: "Set up" };

export default async function Page() {
  if (await hasUsers()) redirect("/login");
  return <SignUp />;
}
