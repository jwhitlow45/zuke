import { Flashcards } from "@/components/pages/Flashcards";
import { Study } from "@/components/pages/Study";
import { Pane } from "@/components/Shell";
import { readParams } from "@/lib/params";
import { requireUser } from "@/lib/session";
import { studies } from "@/lib/study";

export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await requireUser();
  const { c: connection, deck } = await readParams(searchParams);
  if (connection && deck) return <Pane user={user}><Study key={`${connection}/${deck}`} connection={connection} deck={deck} /></Pane>;
  return <Pane user={user}><Flashcards connected={await studies(user.id)} /></Pane>;
}
