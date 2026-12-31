import { cache } from "react";
import { Book } from "@/components/pages/Read";
import { Pane } from "@/components/Shell";
import { Card, Empty, PageTitle } from "@/components/ui";
import { linkedPlace } from "@/lib/bookText";
import { openBook as open, openChapter } from "@/lib/books";
import { readParams } from "@/lib/params";
import { currentUser, requireUser } from "@/lib/session";

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

/** Asked for once, though both the page and its title need it. */
const openBook = cache(open);

export async function generateMetadata({ searchParams }: Props) {
  const [user, { b: id = "" }] = await Promise.all([currentUser(), readParams(searchParams)]);
  return { title: (user && (await openBook(user.id, id))?.title) ?? "Read" };
}

/** A link from a saved word names a chapter and a line or a page in it. Otherwise the book goes on where it was left. */
export default async function Page({ searchParams }: Props) {
  const { b: id = "", ch, p, page } = await readParams(searchParams);
  const user = await requireUser({ returnTo: `/read?${new URLSearchParams({ b: id, ...(ch && { ch }), ...(p && { p }), ...(page && { page }) })}` });
  const book = await openBook(user.id, id);
  const asked = book && ch ? await openChapter(user.id, id, Number(ch)) : null;
  const chapter = asked ?? (book && (await openChapter(user.id, id, book.chapter)));
  if (!book || !chapter) return <Pane user={user}><PageTitle back="/watch">Read</PageTitle><Card><Empty>That book is not here{"\u00a0"}anymore.</Empty></Card></Pane>;
  return <Pane user={user}><Book key={id} book={book} first={chapter} asked={asked && linkedPlace(book, asked.lines, { p, page })} languages={user.languages.map((l) => l.language)} /></Pane>;
}
