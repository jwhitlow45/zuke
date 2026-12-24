import { Book } from "@/components/pages/Read";
import { Shell } from "@/components/Shell";
import { Card, Empty, PageTitle } from "@/components/ui";
import { openBook, openChapter } from "@/lib/books";
import { readParams } from "@/lib/params";
import { requireUser } from "@/lib/session";

/** A link from a saved word names a chapter and a line in it. Otherwise the book goes on where it was left. */
export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { b: id = "", ch, p } = await readParams(searchParams);
  const user = await requireUser({ returnTo: `/read?${new URLSearchParams({ b: id, ...(ch && { ch }), ...(p && { p }) })}` });
  const book = await openBook(user.id, id);
  const asked = book && ch ? await openChapter(user.id, id, Number(ch)) : null;
  const chapter = asked ?? (book && (await openChapter(user.id, id, book.chapter)));
  if (!book || !chapter) return <Shell user={user}><PageTitle back="/watch">Read</PageTitle><Card><Empty>That book is not here{"\u00a0"}anymore.</Empty></Card></Shell>;
  const line = Math.min(Math.max(0, Math.floor(Number(p)) || 0), Math.max(0, chapter.lines.length - 1));
  return <Shell user={user}><Book key={id} book={book} first={chapter} asked={asked ? line : null} languages={user.languages.map((l) => l.language)} /></Shell>;
}
