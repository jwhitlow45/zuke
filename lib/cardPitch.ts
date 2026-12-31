import type { WordFields } from "./cardText";
import { saysOnCards, type Say } from "./cardWords";
import { deinflect } from "./japanese";
import { entriesById } from "./jmdict";
import { sounds } from "./pitch";
import type { LearnedCard } from "./sources/types";

type CardPitch = { word: string; kana: string; fall: number };

const I_ROW: Record<string, string> = { う: "い", く: "き", ぐ: "ぎ", す: "し", つ: "ち", ぬ: "に", ぶ: "び", む: "み", る: "り" };

/** 閉めます for 閉める, and しめます for しめる. Null where the parts of speech do not say how. */
function polite(verb: string, pos: string[]): string | null {
  const stem = verb.slice(0, -1);
  const made = verb.endsWith("する") ? `${verb.slice(0, -2)}します`
    : pos.includes("vk") ? `${verb === "くる" ? "き" : stem}ます`
      : pos.some((p) => p === "v1" || p === "v1-s") ? `${stem}ます`
        : pos.includes("v5aru") ? `${stem}います`
          : I_ROW[verb.at(-1)!] ? `${stem}${I_ROW[verb.at(-1)!]}ます` : null;
  return made !== null && deinflect(made).some((c) => c.term === verb || `${c.term}する` === verb) ? made : null;
}

/**
 * Which cards have a word with a known accent, and what it is. A card that shows
 * a verb in both forms gets it for the dictionary form, the one that differs from
 * verb to verb: every ます form falls after its ま.
 */
export async function pitchesOf(cards: LearnedCard[], fields: WordFields): Promise<Map<string, CardPitch>> {
  const says = await saysOnCards(cards, "ja", fields), entries = await entriesById([...says.values()].flat().map((s) => s.entry)), found = new Map<string, CardPitch>();
  const pitchFor = ({ word, reading, form, entry }: Say): CardPitch | null => {
    const { pitch = {}, senses } = entries.get(entry)!.data;
    if (form === "masu") {
      const pos = senses.flatMap((s) => s.pos), [spelled, kana] = [polite(word, pos), polite(reading, pos)];
      return spelled && kana ? { word: spelled, kana, fall: sounds(kana).length - 1 } : null;
    }
    // A noun keeps its accent before する, and one that stays high does so through all of it.
    const fall = pitch[reading] ?? (reading.endsWith("する") ? pitch[reading.slice(0, -2)] : undefined);
    return fall === undefined ? null : { word, kana: reading, fall };
  };
  for (const [card, all] of says) {
    const say = all.find((s) => s.form === "") ?? all[0], pitch = say && pitchFor(say);
    if (pitch) found.set(card, pitch);
  }
  return found;
}
