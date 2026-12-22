import { Words } from "@/components/pages/Words";
import { Shell } from "@/components/Shell";
import { requireUser } from "@/lib/session";
import { listWords, wordDecks } from "@/lib/words";

export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await requireUser();
  const params = await searchParams;
  const read = (key: string) => (typeof params[key] === "string" ? params[key] : null);
  const [connection, deck] = [read("c"), read("deck")];
  const only = connection && deck ? { connection, deck } : null;
  const [words, decks] = await Promise.all([listWords(user.id, 500, only), wordDecks(user.id)]);
  return <Shell user={user}><Words words={words} decks={decks} only={only} fromDecks={read("from") === "decks"} /></Shell>;
}
