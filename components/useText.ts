"use client";

import type { Line } from "@/lib/transcripts";
import type { TextAt } from "./textWords";
import { useFurigana } from "./TranscriptOptions";
import { useVocabulary } from "./VideoWords";

/**
 * A text whose words can be tapped, with all that goes by its lines. A page can have two: what is said or printed, and
 * what was read in a picture. `at` is how the server finds its words, and is left out where it does not count them.
 */
export function useText<L extends Pick<Line, "text">>({ lines, language, at, hold, comesLater, printed }: {
  lines: L[] | null | undefined; language: string; at: TextAt | undefined; comesLater?: boolean;
  hold: Parameters<typeof useFurigana>[2]; printed?: Parameters<typeof useFurigana>[4];
}) {
  const vocabulary = useVocabulary(at, lines, comesLater);
  const kana = useFurigana(lines, language, hold, vocabulary.known, printed);
  return { lines, language, at, vocabulary, kana };
}
