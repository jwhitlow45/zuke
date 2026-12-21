import { Words } from "@/components/pages/Words";
import { Shell } from "@/components/Shell";
import { requireUser } from "@/lib/session";
import { listWords } from "@/lib/words";

export default async function Page() {
  const user = await requireUser();
  return <Shell user={user}><Words words={await listWords(user.id)} /></Shell>;
}
