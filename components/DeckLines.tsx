import type { CSSProperties } from "react";
import type { Branch } from "@/lib/deckTree";

/** The lines from a deck to those inside it. */
export function DeckLines({ branch: { depth, through, parent } }: { branch: Branch }) {
  return (
    <>
      {through.map((level) => <span key={level} className="deck-line" aria-hidden style={{ "--level": level } as CSSProperties} />)}
      {depth > 0 && <span className="deck-line bend" aria-hidden style={{ "--level": depth - 1 } as CSSProperties} />}
      {parent && <span className="deck-line down" aria-hidden />}
    </>
  );
}
