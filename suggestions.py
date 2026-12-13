"""Board suggestions from ordinary talk: "I'd love Goa" becomes a pending
"Pip heard you prefer Goa" offer that only that speaker can add or dismiss.

Each speaker's own recent lines are read on their own, so a suggestion is never
attributed across people. Nothing reaches the board without the speaker's tap.
"""

import json
import time
from uuid import uuid4

from pydantic import BaseModel, Field, ValidationError

import integrations
import room_api
from memory import DATA_RULE

EVERY = 30  # seconds between checks of a speaker's new lines
MAX_OFFERS = 20


class Heard(BaseModel):
    destination: str | None = Field(default=None, max_length=80)
    budget_per_person_inr: int | None = Field(default=None, ge=1, le=10_000_000)
    quote: str = Field(default="", max_length=160)


SYSTEM = (
    "You read lines spoken by ONE participant in a group travel-planning call. "
    "Extract only what this person clearly states as their OWN view: one place they "
    'would like to go to ("I\'d love to go to Goa", "my vote is Kyoto") and/or an exact budget '
    'per person in Indian rupees ("I can do 20,000 rupees each"). Ignore questions, '
    "hypotheticals, other people's views, other currencies, totals for the group and "
    "anything said to Pip. Use null when unsure. quote: their exact words, at most 15 "
    "words. " + DATA_RULE
)


def extract(texts: list[str]) -> Heard | None:
    raw = integrations.gemini_text(
        "suggestions", "\n".join(f"- {t}" for t in texts), system=SYSTEM, schema=Heard
    )
    try:
        heard = Heard.model_validate(json.loads(raw or "{}"))
    except (ValueError, ValidationError):
        return None
    if heard.destination:
        heard.destination = heard.destination.strip()
    return heard if (heard.destination or heard.budget_per_person_inr) else None


def offers(heard: Heard, uid: str, now: float) -> list[dict]:
    base = {"uid": uid, "quote": heard.quote, "at": now}
    found = []
    if heard.destination:
        found.append(
            base
            | {
                "id": uuid4().hex,
                "kind": "preference",
                "destination": heard.destination,
            }
        )
    if heard.budget_per_person_inr:
        found.append(
            base
            | {
                "id": uuid4().hex,
                "kind": "budget",
                "budget_per_person_inr": heard.budget_per_person_inr,
            }
        )
    return found


def same(a: dict, b: dict) -> bool:
    return (
        a["uid"] == b["uid"]
        and a["kind"] == b["kind"]
        and (
            a.get("destination", "").casefold() == b.get("destination", "").casefold()
            and a.get("budget_per_person_inr") == b.get("budget_per_person_inr")
        )
    )


def on_board(data: dict, offer: dict) -> bool:
    """The speaker already has this preference, or this pending budget."""
    if offer["kind"] == "preference":
        want = (
            "preference",
            "personal",
            "destination",
            offer["destination"].casefold(),
        )
    else:
        want = (
            "constraint",
            "pending",
            "budget_per_person_inr",
            offer["budget_per_person_inr"],
        )
    kind, status, field, value = want
    return any(
        e["participant_id"] == offer["uid"]
        and e["kind"] == kind
        and e["status"] == status
        and (e[field].casefold() if isinstance(e[field], str) else e[field]) == value
        for e in data.get("board", {}).get("entries", [])
    )


def add(data: dict, found: list[dict], now: float) -> int:
    """Inside the room transaction: drop expired offers, skip repeats and what is
    already on the board, keep the newest MAX_OFFERS. Returns how many were added."""
    live = [
        x
        for x in data.get("suggestions", [])
        if now - x["at"] < room_api.SUGGESTION_TTL
    ]
    new = [
        o for o in found if not on_board(data, o) and not any(same(o, x) for x in live)
    ]
    data["suggestions"] = (live + new)[-MAX_OFFERS:]
    return len(new)


class Suggester:
    """Buffers each speaker's lines; check() runs extraction for speakers with news."""

    def __init__(self, room_id: str):
        self.room_id = room_id
        self.waiting: dict[str, list[str]] = {}
        self.last = time.monotonic()

    def add(self, line: dict) -> None:
        self.waiting.setdefault(line["uid"], []).append(line["text"])

    def reset(self) -> None:
        self.waiting.clear()

    def check(self) -> int:
        """Blocking: call from a worker thread."""
        if time.monotonic() - self.last < EVERY:
            return 0
        self.last = time.monotonic()
        batch, self.waiting = self.waiting, {}
        added = 0
        for uid, texts in batch.items():
            heard = extract(texts[-12:])
            if not heard:
                continue
            if heard.destination:  # becomes shared room state once accepted
                try:
                    integrations.screen(heard.destination)
                except Exception:  # noqa: BLE001 - blocked or unavailable: offer nothing
                    continue
            found = offers(heard, uid, time.time())
            added += room_api.system_mutate(
                self.room_id, lambda d, f=found: add(d, f, time.time())
            )
        return added
