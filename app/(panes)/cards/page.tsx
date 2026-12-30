import { Flashcards } from "@/components/pages/Flashcards";
import { Study } from "@/components/pages/Study";
import { Pane } from "@/components/Shell";
import { readParams } from "@/lib/params";
import { requireUser } from "@/lib/session";
import { studyDecks } from "@/lib/study";
import { countWords } from "@/lib/words";

export const metadata = { title: "Flashcards" };

export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await requireUser();
  const { c: connection, deck, more } = await readParams(searchParams);
  if (connection && deck) return <Pane user={user}><Study key={`${connection}/${deck}`} connection={connection} deck={deck} wantsMore={more !== undefined} /></Pane>;
  const [cards, words] = await Promise.all([studyDecks(user.id), countWords(user.id)]);
  return <Pane user={user}><Flashcards cards={cards} words={words} /></Pane>;
}
