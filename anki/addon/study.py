"""
The cards that are due, for answering them in Zuke. Which one comes next, how
long each answer puts it off, and what is stored about it are all up to Anki,
as they are in its own window.
"""

import re
from html import escape

from anki.cards import Card
from anki.scheduler.v3 import CardAnswer
from anki.sound import SoundOrVideoTag

RATINGS = (CardAnswer.AGAIN, CardAnswer.HARD, CardAnswer.GOOD, CardAnswer.EASY)
KINDS = ("new", "learning", "review")
SOUND = re.compile(r"\[anki:play:([qa]):(\d+)\]")
TYPED = re.compile(r"\[\[type:(.+?)\]\]")


class Shown:
    """The last card given out, with what Anki said would come of each answer to it."""

    queued = None


def decks(col):
    """Every deck, those inside others included, and what is due in it today."""

    def under(node, around):
        for deck in node.children:
            name = f"{around}{deck.name}"
            yield {"id": str(deck.deck_id), "name": name, "new": deck.new_count, "learning": deck.learn_count, "review": deck.review_count, "session": deck.filtered}
            yield from under(deck, f"{name}::")

    return list(under(col.sched.deck_due_tree(), ""))


def stamp(card):
    """Changes with every answer, so one that arrives twice counts once."""
    return f"{card.reps}/{card.mod}"


def side(card, out, answer):
    """One side as HTML. `front` marks a sound that the front has already played."""
    tags = {"q": out.question_av_tags, "a": out.answer_av_tags}

    def typed(match):
        # Zuke has no field to type into, so the answer shows what belongs there.
        *filters, name = match[1].split(":")
        note = card.note()
        if not answer or name not in note:
            return ""
        expected = card.col.extract_cloze_for_typing(note[name], card.ord + 1) if "cloze" in filters else note[name]
        return f'<span id="typeans">{expected}</span>'

    def sound(match):
        number, front = int(match[2]), " front" if answer and match[1] == "q" else ""
        if number >= len(tags[match[1]]):
            return ""
        tag = tags[match[1]][number]
        if isinstance(tag, SoundOrVideoTag):
            return f'<zuke-sound name="{escape(tag.filename)}"{front}></zuke-sound>'
        return f'<zuke-sound say="{escape(tag.field_text)}" lang="{escape(tag.lang)}"{front}></zuke-sound>'

    return SOUND.sub(sound, TYPED.sub(typed, out.answer_text if answer else out.question_text))


def load(col, queued):
    card = Card(col)
    card._load_from_backend_card(queued.card)
    return card


def draw(col, queued):
    card = load(col, queued)
    out = card.render_output()
    return {
        "id": str(card.id),
        "stamp": stamp(card),
        "kind": KINDS[queued.queue],
        "deck": col.decks.name(card.current_deck_id()),
        "number": card.ord + 1,
        "front": side(card, out, False),
        "back": side(card, out, True),
        "css": out.css,
        "waits": list(col.sched.describe_next_states(queued.states)),
        "autoplay": card.autoplay(),
        "replays": card.replay_question_audio_on_answer_side(),
    }


def later(col):
    """Cards somebody has just learned that come back today, though not yet."""
    info = col.sched.congratulations_info()
    return {"cards": info.learn_remaining, "seconds": info.secs_until_next_learn} if info.learn_remaining else None


def can_undo(col):
    return col.undo_status().undo == col.tr.actions_answer_card()


def turn(col):
    queue = col.sched.get_queued_cards(fetch_limit=2)
    Shown.queued = queue.cards[0] if queue.cards else None
    deck = col.decks.get_current_id()
    return {
        "name": col.decks.name(deck),
        "session": col.decks.is_filtered(deck),
        "cards": [draw(col, queued) for queued in queue.cards],
        "counts": {"new": queue.new_count, "learning": queue.learning_count, "review": queue.review_count},
        "later": None if queue.cards else later(col),
        "undo": can_undo(col),
    }


def choose(col, deck):
    if not col.decks.get(deck, default=False):
        raise LookupError("That deck is no longer in Anki.")
    if col.decks.get_current_id() != deck:
        col.decks.set_current(deck)


def answer(col, card_id, was, rating, milliseconds):
    """The milliseconds that Anki keeps for the answer. None when that card was answered already, here or on another device."""
    queued = Shown.queued
    if not queued or str(queued.card.id) != card_id:
        # Anki has started again since, or somebody looked at another deck in the meantime.
        queue = col.sched.get_queued_cards(fetch_limit=1)
        queued = queue.cards[0] if queue.cards else None
    if not queued or str(queued.card.id) != card_id:
        return None
    card = load(col, queued)
    if stamp(card) != was or stamp(col.get_card(card.id)) != was:
        return None
    card.start_timer()
    given = col.sched.build_answer(card=card, states=queued.states, rating=RATINGS[rating - 1])
    given.milliseconds_taken = max(0, min(milliseconds, card.time_limit()))
    col.sched.answer_card(given)
    return given.milliseconds_taken


def study(col, request):
    """One step: puts an answer in or takes the last one back, if there is one, and gives the next card."""
    choose(col, int(request["deck"]))
    given = request.get("answer")
    taken = answer(col, str(given["card"]), str(given["stamp"]), int(given["rating"]), int(given["milliseconds"])) if given else None
    if request.get("undo") and can_undo(col):
        col.undo()
    return {**turn(col), "counted": taken is not None, "taken": taken or 0}
