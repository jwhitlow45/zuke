"""
Studying more of a deck than is due: what "Custom Study" does in Anki's own
window, and with Anki's own code. Most of it collects cards in a filtered deck,
from which each one goes back to its own deck once it is answered.
"""

from anki.collection import SearchNode
from anki.scheduler import CustomStudyRequest
from anki.utils import ids2str

DAYS = (1, 3, 7, 30)
# What Anki looks for in each case. The ones with days take them from the request.
BY_DAYS = {
    "forgotten": ("forgot_days", "rated:{}:1"),
    "ahead": ("review_ahead_days", "prop:due<={}"),
    "preview": ("preview_days", "is:new added:{}"),
}
Cram = CustomStudyRequest.Cram
BY_STATE = {
    "all": (Cram.CRAM_KIND_ALL, ""),
    "allNew": (Cram.CRAM_KIND_NEW, "is:new"),
    "allDue": (Cram.CRAM_KIND_DUE, "is:due"),
    "allReview": (Cram.CRAM_KIND_REVIEW, "-is:new"),
}
LIMITS = ("new", "review")


def below(node):
    """A deck and every one inside it."""
    yield node
    for deck in node.children:
        yield from below(deck)


def held_back(node, kind):
    """How many cards the limit for today keeps out, those of decks inside included."""
    return sum(getattr(deck, f"{kind}_uncapped") for deck in below(node)) - getattr(node, f"{kind}_count")


def more(col, deck):
    """What can be studied beyond what is due: the number of cards each way of doing that brings."""
    if col.decks.is_filtered(deck):
        return {"session": True}
    node = col.sched.deck_due_tree(deck)
    # Cards that another filtered deck holds stay there. The one for custom study is emptied before it is filled again.
    free = SearchNode(parsable_text="-is:suspended -is:buried")
    held = col.group_searches(SearchNode(parsable_text="-deck:filtered"), SearchNode(deck=col.tr.custom_study_custom_study_session()), joiner="OR")

    def count(search):
        wanted = [SearchNode(parsable_text=search)] if search else []
        return len(col.find_cards(col.build_search_string(SearchNode(deck=col.decks.name(deck)), free, held, *wanted)))

    # Anki's own list for this leaves out cards that a session holds at the moment.
    notes = col.find_notes(col.build_search_string(SearchNode(deck=col.decks.name(deck))))
    tags = {tag for written in col.db.list(f"select distinct tags from notes where id in {ids2str(notes)}") for tag in col.tags.split(written)}
    return {
        "session": False,
        "cards": {kind: held_back(node, kind) for kind in LIMITS} | {way: count(search) for way, (_, search) in BY_STATE.items()},
        "days": {way: {days: count(search.format(days)) for days in DAYS} for way, (_, search) in BY_DAYS.items()},
        "tags": sorted(tags, key=str.casefold),
    }


def raise_limit(col, deck, kind, by):
    """For today only. A deck gives no more cards than the ones inside it may, so where that holds it back, theirs go up too."""

    def tree():
        return col.sched.deck_due_tree(deck)

    wanted = getattr(tree(), f"{kind}_count") + by
    for inner in below(tree()):
        missing = wanted - getattr(tree(), f"{kind}_count")
        if missing <= 0:
            return
        if held_back(inner, kind) > 0:
            col._backend.extend_limits(deck_id=inner.deck_id, new_delta=missing if kind == "new" else 0, review_delta=missing if kind == "review" else 0)


def begin(col, deck, way, amount, tag, without):
    """Gets the cards ready, and gives the deck they are in then."""
    if not col.decks.get(deck, default=False):
        raise LookupError("That deck is no longer in Anki.")
    if way == "rebuild":
        col.sched.rebuild_filtered_deck(deck)
        return deck
    if way == "empty":
        col.sched.empty_filtered_deck(deck)
        return deck
    if way in LIMITS:
        raise_limit(col, deck, way, amount)
        return deck
    if way in BY_DAYS:
        request = CustomStudyRequest(deck_id=deck, **{BY_DAYS[way][0]: amount})
    else:
        request = CustomStudyRequest(deck_id=deck, cram=Cram(kind=BY_STATE[way][0], card_limit=amount, tags_to_include=tag, tags_to_exclude=without))
    col.sched.custom_study(request)
    # Anki opens the deck it made.
    return col.decks.get_current_id()
