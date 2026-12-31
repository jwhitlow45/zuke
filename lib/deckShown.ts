import { loadConnection } from "./connections";
import { query } from "./db";
import { SHOWN, shownChoices, shownIn, type ShownKind } from "./deckChoices";
import { InvalidInput } from "./entries";
import { SOURCES } from "./sources";
import { isInside } from "./sources/deckLanguages";

/** Changes how Zuke shows the cards of a deck. What there is to choose is in deckChoices.ts. */

type Actor = { id: string; is_admin: boolean };
type Change = { deck: unknown; to: unknown; inside: boolean };

/**
 * With null it follows the deck around it, as it does without a choice. `inside`
 * is for whoever studies the deck with all that is in it: the decks inside have
 * no choice of their own after that.
 */
async function setShown(actor: Actor, id: string, kind: ShownKind, { deck, to, inside }: Change, wrong: { app: string; choice: string }): Promise<void> {
  const connection = await loadConnection(actor, id), { kept, among } = SHOWN[kind];
  if (connection.type !== "anki") throw new InvalidInput(wrong.app);
  if (to !== null && !(among as readonly unknown[]).includes(to)) throw new InvalidInput(wrong.choice);
  if (typeof deck !== "string" || !(await SOURCES.anki!.decks!.list(connection)).some((d) => d.id === deck)) throw new InvalidInput("That deck is no longer there.");
  const choices = shownChoices(connection.config, kind), dropped = [deck, ...(inside ? Object.keys(choices).filter((d) => isInside(d, deck)) : [])];
  const others = Object.fromEntries(Object.entries(choices).filter(([d]) => !dropped.includes(d)));
  // Nothing to keep where it would be the same anyway.
  const follows = to === null || (inside && shownIn({ id: deck }, others, kind) === to);
  await query(
    "UPDATE connections SET config = config || jsonb_build_object($4::text, (COALESCE(config->$4::text, '{}') - $2::text[]) || $3::jsonb) WHERE id = $1",
    [connection.id, dropped, JSON.stringify(follows ? {} : { [deck]: to }), kept],
  );
}

type When = { deck?: unknown; when?: unknown; inside?: unknown };
const setWhen = (actor: Actor, id: string, kind: "play" | "kana", { deck, when, inside }: When, problem: string) => setShown(actor, id, kind, { deck, to: when, inside: inside === true }, { app: problem, choice: problem });

export const setDeckPlay = (actor: Actor, id: string, input: When) => setWhen(actor, id, "play", input, "Choose when to play the audio of an Anki\u00a0deck.");
export const setDeckKana = (actor: Actor, id: string, input: When) => setWhen(actor, id, "kana", input, "Choose when an Anki deck shows\u00a0kana.");

/** Always together with everything inside it, and always one of the choices, so null is none. */
export const setDeckAccents = (actor: Actor, id: string, { deck, cards }: { deck?: unknown; cards?: unknown }) =>
  setShown(actor, id, "accents", { deck, to: cards ?? undefined, inside: true }, { app: "The cards of this app show no accents in\u00a0Zuke.", choice: "Choose which cards show the\u00a0accent." });
