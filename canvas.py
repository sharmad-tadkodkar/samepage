"""Living decision canvas: Pip sorts what the group talks about into topic cards
(dates, areas, activities, stay, food, transport, vibe, open questions).

Destinations and budgets stay on the decision board, where each person's own
choice needs their tap. Canvas options are short, unattributed labels: Pip adds
and shortlists them from the call, members add and shortlist them by tapping, and
only the host locks a card as agreed. Pip's side is suggestions.Canvaser.
"""

import time
from typing import Annotated, Literal
from uuid import uuid4

from fastapi import HTTPException
from pydantic import BaseModel, ConfigDict, Field

# Planning order: foundational topics first, dependent ones after.
CATEGORIES = (
    "dates",
    "areas",
    "activities",
    "stay",
    "food",
    "transport",
    "vibe",
    "questions",
)
Category = Literal[
    "dates", "areas", "activities", "stay", "food", "transport", "vibe", "questions"
]
MAX_OPTIONS = 12  # per card; Pip's later mentions of a full card only count
LABEL = 60


class Input(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)


class AddOption(Input):
    action: Literal["add"]
    category: Category
    label: Annotated[str, Field(min_length=1, max_length=LABEL)]


class PickOption(Input):
    action: Literal["pick"]
    category: Category
    option_id: Annotated[str, Field(pattern=r"^[0-9a-f]{32}$")]
    picked: bool


class Agree(Input):
    action: Literal["agree"]
    category: Category
    agreed: bool


CanvasAction = Annotated[AddOption | PickOption | Agree, Field(discriminator="action")]

Url = Annotated[str, Field(max_length=500, pattern=r"^https://\S+$")]
Label = Annotated[str, Field(min_length=1, max_length=LABEL)]


class Item(Input):
    label: Label
    url: Url | None = None


class VoiceEdit(Input):
    """Pip's edit for the person who asked (pip_agent update_canvas); options by label."""

    category: Category
    add: Annotated[list[Item], Field(max_length=6)] = []
    pick: list[Label] = []
    unpick: list[Label] = []
    remove: list[Label] = []
    agreed: bool | None = None


def clean(label: str) -> str:
    return " ".join(label.split())[:LABEL]


def topic(now: float) -> dict:
    return {"options": [], "ready": False, "agreed": False, "at": now}


def find(card: dict, label: str) -> dict | None:
    key = clean(label).casefold()
    return next((o for o in card["options"] if o["label"].casefold() == key), None)


def mention(card: dict, label: str, url: str | None = None) -> bool:
    """Adds a new option or counts another mention of an existing one."""
    label = clean(label)
    if not label:
        return False
    if found := find(card, label):
        found["mentions"] += 1
        if url and not found.get("url"):
            found["url"] = url
        return True
    if len(card["options"]) >= MAX_OPTIONS:
        return False
    option = {"id": uuid4().hex, "label": label, "picked": False, "mentions": 1}
    card["options"].append(option | ({"url": url} if url else {}))
    return True


def state(card: dict) -> str:
    if card["agreed"]:
        return "agreed"
    if card["ready"]:
        return "awaiting"
    return "shortlisted" if any(o["picked"] for o in card["options"]) else "discussing"


def snapshot(raw: dict | None) -> dict:
    topics = (raw or {}).get("topics", {})
    return {
        "topics": [
            {
                "category": c,
                "state": state(card),
                "options": card["options"],
                "at": card["at"],
            }
            for c in CATEGORIES
            if (card := topics.get(c)) and card["options"]
        ],
        "active": (raw or {}).get("active"),
    }


def apply(
    data: dict, uid: str, body: AddOption | PickOption | Agree | VoiceEdit
) -> None:
    """A member's tap or Pip's edit for them, inside the room transaction."""
    topics = data.setdefault("canvas", {}).setdefault("topics", {})
    card = topics.get(body.category)
    now = time.time()
    if isinstance(body, VoiceEdit):
        card = card or topic(now)
        edit(card, body, data["owner"] == uid)
        topics[body.category] = card
        data["canvas"]["active"] = {"category": body.category, "at": now}
    elif isinstance(body, AddOption):
        card = card or topic(now)
        if not mention(card, body.label):
            raise HTTPException(409, f"That card already has {MAX_OPTIONS} options.")
        topics[body.category] = card
    elif not card:
        raise HTTPException(404, "Nothing on that card yet.")
    elif isinstance(body, PickOption):
        option = next((o for o in card["options"] if o["id"] == body.option_id), None)
        if not option:
            raise HTTPException(404, "That option is gone.")
        option["picked"] = body.picked
    else:
        if data["owner"] != uid:
            raise HTTPException(403, "Only the host can lock a decision.")
        card.update(agreed=body.agreed, ready=body.agreed)
    card["at"] = now


def edit(card: dict, body: VoiceEdit, host: bool) -> None:
    """All or nothing: a label that is not on the card fails the whole edit."""
    if body.agreed is not None and not host:
        raise HTTPException(403, "Only the host can lock a decision.")
    if card["agreed"] and body.agreed is not False:
        raise HTTPException(409, "That card is agreed. The host can reopen it.")
    named = [*body.pick, *body.unpick, *body.remove]
    if missing := [label for label in named if not find(card, label)]:
        raise HTTPException(404, "Not on that card: " + ", ".join(missing))
    if body.agreed is False:
        card.update(agreed=False, ready=False)
    for item in body.add:
        if not mention(card, item.label, item.url):
            raise HTTPException(409, f"That card already has {MAX_OPTIONS} options.")
    for label, picked in [(x, True) for x in body.pick] + [
        (x, False) for x in body.unpick
    ]:
        find(card, label)["picked"] = picked
    gone = {find(card, label)["id"] for label in body.remove}
    card["options"] = [o for o in card["options"] if o["id"] not in gone]
    if body.agreed:
        card.update(agreed=True, ready=True)


class Update(BaseModel):
    category: str
    add: list[str] = Field(default_factory=list)
    pick: list[str] = Field(default_factory=list)
    ready: bool = False


class Heard(BaseModel):
    updates: list[Update] = Field(default_factory=list)


def learn(data: dict, updates: list[Update], now: float) -> int:
    """Pip's updates, inside the room transaction. Locked cards stay as agreed.
    Returns how many cards changed; the last one glows as Pip's current card."""
    topics = data.setdefault("canvas", {}).setdefault("topics", {})
    changed = []
    for update in updates:
        if update.category not in CATEGORIES:
            continue
        card = topics.get(update.category) or topic(now)
        if card["agreed"]:
            continue
        hits = sum(mention(card, label) for label in update.add[:6])
        for label in update.pick:
            if (option := find(card, label)) and not option["picked"]:
                option["picked"] = True
                hits += 1
        if update.ready and card["options"] and not card["ready"]:
            card["ready"] = True
            hits += 1
        if hits:
            card["at"] = now
            topics[update.category] = card
            changed.append(update.category)
    if changed:
        data["canvas"]["active"] = {"category": changed[-1], "at": now}
    return len(changed)
