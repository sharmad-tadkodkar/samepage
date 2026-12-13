"""Typed travel board and deterministic rules used by browser and voice writes."""

from collections.abc import Callable
from typing import Annotated, Literal
from uuid import uuid4

from fastapi import HTTPException
from pydantic import BaseModel, ConfigDict, Field, model_validator

Money = Annotated[int, Field(strict=True, gt=0, le=10_000_000)]
Label = Annotated[str, Field(min_length=1, max_length=80)]
Revision = Annotated[int, Field(strict=True, ge=1)]
Rank = Annotated[int, Field(strict=True, ge=1, le=3)]
EntryId = Annotated[str, Field(pattern=r"^[0-9a-f]{32}$")]
CHOICES = 3  # places each person may rank


class Input(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)


class Range:
    """A budget is one amount or a range up to max_per_person_inr."""

    @model_validator(mode="after")
    def ordered(self):
        top = self.max_per_person_inr
        if top is not None and top < self.budget_per_person_inr:
            raise ValueError("The upper amount must be at least the lower amount.")
        return self


class SetPreference(Input):
    action: Literal["set_preference"] = "set_preference"
    destination: Label
    rank: Rank | None = None  # None: after the person's other choices


class SuggestBudget(Range, Input):
    action: Literal["suggest_budget"] = "suggest_budget"
    budget_per_person_inr: Money
    max_per_person_inr: Money | None = None


class RankPreferences(Input):
    action: Literal["rank_preferences"]
    ids: Annotated[list[EntryId], Field(min_length=1, max_length=CHOICES)]


class AddProposal(Input):
    action: Literal["add_proposal"] = "add_proposal"
    title: Label
    cost_per_person_inr: Money


class Existing(Input):
    entry_id: EntryId
    revision: Revision


class CorrectPreference(Existing):
    action: Literal["correct_preference"]
    destination: Label


class CorrectBudget(Range, Existing):
    action: Literal["correct_budget"]
    budget_per_person_inr: Money
    max_per_person_inr: Money | None = None


class ConfirmBudget(Existing):
    action: Literal["confirm_budget"]


class Withdraw(Existing):
    action: Literal["withdraw"]


BoardAction = Annotated[
    SetPreference
    | SuggestBudget
    | RankPreferences
    | AddProposal
    | CorrectPreference
    | CorrectBudget
    | ConfirmBudget
    | Withdraw,
    Field(discriminator="action"),
]


class ConversationEvent(BaseModel):
    id: str
    entry_id: str
    participant_id: str
    turn_id: str | None
    action: str
    revision: int


class Entry(BaseModel):
    id: str
    participant_id: str
    revision: int = 1
    last_change: ConversationEvent | None = None


class Preference(Entry):
    kind: Literal["preference"] = "preference"
    destination: Label
    status: Literal["personal", "withdrawn"] = "personal"
    rank: int = 1  # 1 = first choice; entries saved before ranking read as 1


class Constraint(Entry):
    kind: Literal["constraint"] = "constraint"
    budget_per_person_inr: Money
    max_per_person_inr: Money | None = None
    status: Literal["pending", "confirmed", "withdrawn"] = "pending"

    @property
    def cap(self) -> int:
        """The most anyone agreed to pay: the top of a range, else the amount."""
        return self.max_per_person_inr or self.budget_per_person_inr


class Proposal(Entry):
    kind: Literal["proposal"] = "proposal"
    title: Label
    cost_per_person_inr: Money
    status: Literal["draft", "withdrawn"] = "draft"


class Board(BaseModel):
    entries: list[
        Annotated[Preference | Constraint | Proposal, Field(discriminator="kind")]
    ] = Field(default_factory=list)
    events: list[ConversationEvent] = Field(default_factory=list)


def snapshot(raw: dict | None) -> dict:
    board = Board.model_validate(raw or {})
    budget = next(
        (
            e
            for e in board.entries
            if isinstance(e, Constraint) and e.status == "confirmed"
        ),
        None,
    )
    entries = [e for e in board.entries if e.status != "withdrawn"]
    conflicts = [
        {
            "proposal_id": e.id,
            "constraint_id": budget.id,
            "over_by_inr": e.cost_per_person_inr - budget.cap,
        }
        for e in entries
        if budget and isinstance(e, Proposal) and e.cost_per_person_inr > budget.cap
    ]
    latest = {event.entry_id: event for event in board.events}
    return {
        "entries": [
            e.model_dump()
            | {
                "last_change": provenance.model_dump()
                if (provenance := e.last_change or latest.get(e.id))
                else None
            }
            for e in entries
        ],
        "conflicts": conflicts,
    }


def apply(
    data: dict,
    uid: str,
    action: BoardAction,
    *,
    turn_id: str | None = None,
    turn_active: Callable[[], bool] | None = None,
) -> None:
    """Run inside the room transaction after membership authorization."""
    if turn_id and (
        not data["members"][uid]["consent"] or not turn_active or not turn_active()
    ):
        raise HTTPException(403, "AI turn is no longer authorized.")
    board = Board.model_validate(data.get("board", {}))

    def save(
        entry: Preference | Constraint | Proposal,
        action_name: str,
        *,
        new: bool = False,
    ):
        if new:
            if len(board.entries) >= 48:  # drop the oldest withdrawn entry first
                gone = next((e for e in board.entries if e.status == "withdrawn"), None)
                if gone is None:
                    raise HTTPException(409, "This room has reached its board limit.")
                board.entries.remove(gone)
            board.entries.append(entry)
        else:
            entry.revision += 1
        entry.last_change = ConversationEvent(
            id=uuid4().hex,
            entry_id=entry.id,
            participant_id=uid,
            turn_id=turn_id,
            action=action_name,
            revision=entry.revision,
        )
        board.events.append(entry.last_change)

    def choices() -> list[Preference]:
        return sorted(
            (
                e
                for e in board.entries
                if isinstance(e, Preference)
                and e.participant_id == uid
                and e.status == "personal"
            ),
            key=lambda e: e.rank,
        )

    def renumber(ordered: list[Preference], skip: Preference | None = None) -> None:
        for n, e in enumerate(ordered, start=1):
            if e.rank != n:
                e.rank = n
                if e is not skip:
                    save(e, "rank_preferences")

    if isinstance(action, SetPreference):
        mine = choices()
        if any(e.destination.casefold() == action.destination.casefold() for e in mine):
            return  # already one of their choices
        if len(mine) >= CHOICES:
            raise HTTPException(
                409, f"You already have {CHOICES} places; withdraw one first."
            )
        added = Preference(
            id=uuid4().hex,
            participant_id=uid,
            destination=action.destination,
            rank=len(mine) + 1,
        )
        save(added, action.action, new=True)
        mine.insert((action.rank or len(mine) + 1) - 1, added)
        renumber(mine, skip=added)
    elif isinstance(action, RankPreferences):
        mine = choices()
        if len(set(action.ids)) != len(action.ids) or set(action.ids) != {
            e.id for e in mine
        }:
            raise HTTPException(409, "Your places changed. Review them and try again.")
        renumber(sorted(mine, key=lambda e: action.ids.index(e.id)))
    elif isinstance(action, SuggestBudget):
        pending = next(
            (
                e
                for e in board.entries
                if isinstance(e, Constraint)
                and e.participant_id == uid
                and e.status == "pending"
            ),
            None,
        )
        if pending is None:
            save(
                Constraint(
                    id=uuid4().hex,
                    participant_id=uid,
                    budget_per_person_inr=action.budget_per_person_inr,
                    max_per_person_inr=action.max_per_person_inr,
                ),
                action.action,
                new=True,
            )
        elif (pending.budget_per_person_inr, pending.max_per_person_inr) != (
            action.budget_per_person_inr,
            action.max_per_person_inr,
        ):
            pending.budget_per_person_inr = action.budget_per_person_inr
            pending.max_per_person_inr = action.max_per_person_inr
            save(pending, action.action)
    elif isinstance(action, AddProposal):
        save(
            Proposal(
                id=uuid4().hex,
                participant_id=uid,
                title=action.title,
                cost_per_person_inr=action.cost_per_person_inr,
            ),
            action.action,
            new=True,
        )
    else:
        entry = next(
            (
                e
                for e in board.entries
                if e.id == action.entry_id and e.status != "withdrawn"
            ),
            None,
        )
        if entry is None:
            raise HTTPException(404, "Board entry unavailable.")
        is_owner = data["owner"] == uid
        if isinstance(action, ConfirmBudget) or (
            isinstance(entry, Constraint) and entry.status == "confirmed"
        ):
            allowed = is_owner
        else:
            allowed = entry.participant_id == uid
        if not allowed:
            raise HTTPException(403, "You cannot change this entry.")
        if entry.revision != action.revision:
            raise HTTPException(
                409, "This entry changed. Review the latest version and try again."
            )
        if isinstance(action, CorrectPreference) and isinstance(entry, Preference):
            if entry.destination == action.destination:
                return
            entry.destination = action.destination
        elif isinstance(action, CorrectBudget) and isinstance(entry, Constraint):
            new = (action.budget_per_person_inr, action.max_per_person_inr)
            if (entry.budget_per_person_inr, entry.max_per_person_inr) == new:
                return
            entry.budget_per_person_inr, entry.max_per_person_inr = new
        elif (
            isinstance(action, ConfirmBudget)
            and isinstance(entry, Constraint)
            and entry.status == "pending"
        ):
            for previous in board.entries:
                if isinstance(previous, Constraint) and previous.status == "confirmed":
                    previous.status = "withdrawn"
                    save(previous, "replace_budget")
            entry.status = "confirmed"
        elif isinstance(action, Withdraw):
            entry.status = "withdrawn"
        else:
            raise HTTPException(422, "That action does not apply to this entry.")
        save(entry, action.action)
        if isinstance(action, Withdraw) and isinstance(entry, Preference):
            renumber(choices())  # close the gap in the ranks

    if turn_active and not turn_active():
        raise HTTPException(409, "AI turn ended before the update.")
    board.events = board.events[-96:]
    data["board"] = board.model_dump()
