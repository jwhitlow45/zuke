import { leafOf } from "@/lib/deckTree";
import { WITH_CARDS, WITH_DECKS } from "@/lib/sources/catalog";
import type { StudyDeck } from "@/lib/sources/types";
import type { StudyRef } from "@/lib/study";
import { allowSounds } from "./cardSounds";
import { ICON } from "./Icon";
import type { SwipeOption } from "./SwipeRow";
import { PAGE_ICON } from "./tabIcon";

/** What a deck in a list has besides being studied. `elsewhere` is for an app whose cards are not answered in Zuke. */
export function deckOptions(app: StudyRef, deck: StudyDeck, elsewhere: boolean): SwipeOption[] {
  const name = leafOf(deck.name), at = { c: app.id, deck: deck.id };
  return [
    ...(elsewhere ? [] : [{ icon: ICON.practice, label: "Custom study", name: `Custom study of ${name}`, href: `/cards?${new URLSearchParams({ ...at, more: "1" })}`, onClick: allowSounds }]),
    ...(WITH_CARDS.includes(app.type) ? [{ icon: ICON.contents, label: "Cards", name: `Cards of ${name}`, href: `/cards/all?${new URLSearchParams(at)}` }] : []),
    ...(WITH_DECKS.includes(app.type) ? [{ icon: PAGE_ICON.settings, label: "Settings", name: `Settings of ${name}`, href: `/settings/decks?${new URLSearchParams(at)}` }] : []),
  ];
}
