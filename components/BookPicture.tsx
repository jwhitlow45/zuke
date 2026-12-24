"use client";

import { useCallback, useState } from "react";

/** Pictures stay out of backups, so one can be missing. The browser may find out before this page listens for it. */
function useMissing() {
  const [missing, setMissing] = useState(false);
  const ref = useCallback((img: HTMLImageElement | null) => { if (img?.complete && !img.naturalWidth) setMissing(true); }, []);
  return { missing, watch: { ref, onError: () => setMissing(true) } };
}

/** The room it takes stays the same without it. */
export function BookPicture({ book, number, width, height, eager }: { book: string; number: number; width: number; height: number; eager?: boolean }) {
  const { missing, watch } = useMissing();
  if (missing) return <span className="book-missing" style={{ aspectRatio: `${width} / ${height}` }}>This picture is not on the server{"\u00a0"}anymore.</span>;
  return <img {...watch} src={`/api/books/${book}/pictures/${number}`} alt="" width={width} height={height} loading={eager ? "eager" : "lazy"} decoding="async" draggable={false} />;
}

/** Without it there is still the drawing of a book behind it. */
export function BookCover({ book, number }: { book: string; number: number }) {
  const { missing, watch } = useMissing();
  return missing ? null : <img {...watch} src={`/api/books/${book}/pictures/${number}`} alt="" loading="lazy" />;
}
