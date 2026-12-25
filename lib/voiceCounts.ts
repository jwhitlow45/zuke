/** What the page about decks shows of the recordings on their cards. In a file of its own, since the page counts again every few seconds without asking the apps for their decks. */

export type VoiceDeck = { name: string; key: string };
/** For one deck, without those inside it. */
export type VoiceCount = {
  /** Cards that were looked at or will be, and those of them with a recording, whoever added it. */
  cards: number; done: number;
  /** With one that Zuke added. */
  ours: number;
  /** Something is still to be done. */
  busy: boolean;
};
export type VoiceState = {
  /** Decks somebody turned on or off themselves, by key. */
  wanted: Record<string, boolean>;
  counts: Record<string, VoiceCount>;
  /** The cards are about to be looked through for the first time since that. */
  looking: boolean;
};

const isInside = (deck: string, parent: string) => deck.startsWith(`${parent}::`);

/** A deck follows the nearest one around it, until it is changed itself. `nested` is for apps that put decks inside others by name, and `otherwise` for where nobody chose anything. */
export function isWanted(deck: VoiceDeck, decks: VoiceDeck[], wanted: VoiceState["wanted"], nested: boolean, otherwise = false): boolean {
  const around = nested ? decks.filter((d) => d.key in wanted && isInside(deck.name, d.name)).sort((a, b) => b.name.length - a.name.length)[0] : undefined;
  return wanted[deck.key] ?? (around ? wanted[around.key]! : otherwise);
}

/** `looking` says that not all of its cards were counted yet. */
export type VoiceView = VoiceCount & { on: boolean; looking: boolean };

/** While a deck is on, how far it is. Once it is off, what is left on its cards. Both with the decks inside it. */
export function voicesOf(deck: VoiceDeck, decks: VoiceDeck[], { wanted, counts, looking }: VoiceState, nested: boolean): VoiceView {
  const on = isWanted(deck, decks, wanted, nested), sum = { cards: 0, done: 0, ours: 0, busy: on && looking };
  for (const d of decks) {
    if (d !== deck && !(nested && isInside(d.name, deck.name))) continue;
    const count = counts[d.key];
    if (!count || isWanted(d, decks, wanted, nested) !== on) continue;
    sum.cards += count.cards;
    sum.done += count.done;
    sum.ours += count.ours;
    sum.busy ||= count.busy;
  }
  return { ...sum, on, looking: on && looking };
}
