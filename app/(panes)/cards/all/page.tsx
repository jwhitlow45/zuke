import { redirect } from "next/navigation";
import { DeckCards } from "@/components/pages/DeckCards";
import { Pane } from "@/components/Shell";
import { readSearch } from "@/lib/deckCards";
import { readParams } from "@/lib/params";
import { requireUser } from "@/lib/session";
import { studyDecks } from "@/lib/study";

export const metadata = { title: "Cards" };

export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await requireUser();
  const { c: connection, deck, from, q, show, order } = await readParams(searchParams);
  const app = (await studyDecks(user.id)).apps.find((a) => a.id === connection);
  if (!app || !deck) redirect("/cards");
  const search = readSearch({ q, show, order });
  return <Pane user={user}><DeckCards asked={{ connection: app.id, deck, from, q: search.words.join(" ") || undefined, show: search.show ?? undefined, order: search.order === "oldest" ? "oldest" : undefined }} app={app.name} /></Pane>;
}
