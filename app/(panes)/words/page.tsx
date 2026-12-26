import { Words } from "@/components/pages/Words";
import { Pane } from "@/components/Shell";
import { readParams } from "@/lib/params";
import { requireUser } from "@/lib/session";
import { listWords, takesWords, wordDecks } from "@/lib/words";

export const metadata = { title: "Saved words" };

export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await requireUser();
  const { c: connection, deck, from } = await readParams(searchParams);
  const only = connection && deck ? { connection, deck } : null;
  const [words, decks, cards] = await Promise.all([listWords(user.id, 500, only), wordDecks(user.id), takesWords(user.id)]);
  return <Pane user={user}><Words words={words} decks={decks} only={only} fromDecks={from === "decks"} cards={cards} /></Pane>;
}
