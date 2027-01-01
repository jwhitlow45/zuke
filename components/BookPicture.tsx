"use client";

import { Decoration, useMissing } from "./Decoration";

/** Pictures stay out of backups, so one can be missing. The room it takes stays the same without it. */
export function BookPicture({ book, number, width, height, eager, name = "picture" }: { book: string; number: number; width: number; height: number; eager?: boolean; name?: "picture" | "page" }) {
  const { missing, watch } = useMissing();
  if (missing) return <span className="book-missing" style={{ aspectRatio: `${width} / ${height}` }}>This {name} didn't{"\u00a0"}load.</span>;
  return <img {...watch} src={`/api/books/${book}/pictures/${number}`} alt="" width={width} height={height} loading={eager ? "eager" : "lazy"} decoding="async" draggable={false} />;
}

/** Without it there is still the drawing of a book behind it. */
export const BookCover = ({ book, number }: { book: string; number: number }) => <Decoration src={`/api/books/${book}/pictures/${number}`} />;
