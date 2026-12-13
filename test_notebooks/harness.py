"""Shared setup for the test notebooks.

Room runs the real room_api transaction bodies (membership checks, board rules,
plan rules) on an in-memory dict instead of Firestore. Nothing here calls Google;
each notebook says which cells do.
"""

import os
import sys
from copy import deepcopy
from pathlib import Path
from types import SimpleNamespace

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
os.chdir(ROOT)

from dotenv import load_dotenv  # noqa: E402

load_dotenv(ROOT / ".env")

from fastapi import HTTPException  # noqa: E402
from IPython.display import Markdown, display  # noqa: E402
from pydantic import TypeAdapter, ValidationError  # noqa: E402

import decision_board  # noqa: E402
import planning  # noqa: E402
import room_api as rooms  # noqa: E402

BOARD = TypeAdapter(decision_board.BoardAction)
PLAN = TypeAdapter(planning.PlanAction)


class Room:
    """In-memory room. The object plays both Firestore roles that room_api's
    transaction functions expect: the transaction (set) and the document (get)."""

    id = "notebook-room"

    def __init__(self, owner: str = "alice", members: tuple = ("bob", "carol")):
        self.data = {
            "owner": owner,
            "template": "travel",
            "revision": 1,
            "invite_hash": "0" * 64,
            "members": {owner: rooms.member(owner, owner.title(), "owner")}
            | {uid: rooms.member(uid, uid.title()) for uid in members},
        }

    def get(self, **_):
        return SimpleNamespace(to_dict=lambda: deepcopy(self.data))

    def set(self, _document, value):
        self.data = value

    # Member writes, exactly as the HTTP routes run them (minus Firestore).
    def board(self, uid: str, **body) -> dict:
        return rooms.change(self, self, uid, "board", BOARD.validate_python(body))

    def plan(self, uid: str, calendar: dict | None = None, **body) -> dict:
        action = PLAN.validate_python(body)
        return rooms.change(self, self, uid, "plan", action, calendar=calendar)

    # Server writes (research runner, calendar worker): transact(room_id, fn).
    def transact(self, _room_id: str, fn):
        return rooms.system_change(self, self, fn)

    def snapshot(self) -> dict:
        return planning.snapshot(self.data.get("plan"))

    def confirm_budget(self, amount: int, suggested_by: str = "bob") -> None:
        """A member suggests a budget and the owner confirms it."""
        board = self.board(
            suggested_by, action="suggest_budget", budget_per_person_inr=amount
        )
        pending = next(
            e for e in board["board"]["entries"] if e.get("status") == "pending"
        )
        self.board(
            self.data["owner"],
            action="confirm_budget",
            entry_id=pending["id"],
            revision=pending["revision"],
        )


def attempt(label: str, fn, *args, **kwargs):
    """Run one step and print whether the rules allowed it."""
    try:
        result = fn(*args, **kwargs)
    except HTTPException as exc:
        print(f"REFUSED  {label}: HTTP {exc.status_code} {exc.detail}")
        return None
    except ValidationError as exc:
        print(f"INVALID  {label}: {exc.errors()[0]['msg']}")
        return None
    print(f"OK       {label}")
    return result


def table(rows: list[dict], columns: list[str]) -> None:
    """Render dicts as a Markdown table."""
    if not rows:
        display(Markdown("_(none)_"))
        return
    lines = ["| " + " | ".join(columns) + " |", "|" + "---|" * len(columns)]
    for row in rows:
        cells = (str(row.get(c, "")).replace("|", "/") for c in columns)
        lines.append("| " + " | ".join(cells) + " |")
    display(Markdown("\n".join(lines)))


def show_plan(room: Room) -> None:
    """Compact view of the plan: intent version, jobs, proposal, action."""
    plan = room.snapshot()
    print(f"intent_version: {plan['intent_version']}")
    for job in plan["jobs"][::-1]:
        extra = job.get("error") or ""
        print(f"  job {job['id'][:8]} v{job['intent_version']} {job['status']} {extra}")
    proposal = plan["proposal"]
    if proposal:
        print(
            f"proposal: revision {proposal['revision']} status={proposal['status']} "
            f"selected={proposal['selected']} budget={proposal['budget_per_person_inr']}"
        )
        print(f"  voters={proposal['voters']} votes={proposal['votes']}")
        for o in proposal["options"]:
            print(
                f"  option {o['id']}: {o['name']} ({o['destination']}) "
                f"INR {o['cost_per_person_inr']:,} preferred={o['matches_preference']}"
            )
    else:
        print("proposal: none")
    action = plan["action"]
    if action:
        print(
            f"action {action['id'][:8]}: state={action['state']} "
            f"revision={action['proposal_revision']} error={action.get('error')}"
        )
