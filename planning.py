"""Phase 5: versioned research jobs, proposals, unanimous approval, action previews.

All state lives in the room document's `plan` field and every change runs inside
the room transaction, so version checks and commits are atomic.
"""

import contextlib
import os
import time
from collections.abc import Callable
from concurrent.futures import ThreadPoolExecutor
from typing import Annotated, Literal
from uuid import uuid4

from fastapi import HTTPException
from pydantic import Field

from decision_board import Board, Constraint, Input, Preference, Revision

SOURCE = "SamePage sample inventory: fictional prices, not live availability"
# id, name, destination, nights, INR per person (fictional sample data)
INVENTORY = (
    ("rishikesh-retreat", "Rishikesh river retreat", "Rishikesh", 3, 22000),
    ("jaipur-heritage", "Jaipur heritage weekend", "Jaipur", 3, 28000),
    ("goa-beach", "Goa beach stay", "Goa", 4, 32000),
    ("kerala-backwaters", "Kerala backwaters houseboat", "Kerala", 4, 41000),
    ("udaipur-lakes", "Udaipur lake palace stay", "Udaipur", 3, 52000),
    ("bali-villas", "Bali villa week", "Bali", 5, 58000),
    ("kyoto-temples", "Kyoto temples and gardens", "Kyoto", 5, 128000),
    ("tokyo-city", "Tokyo city break", "Tokyo", 5, 135000),
)
JOB_TIMEOUT = 120
ACTIVE_JOB = {"queued", "running"}
RUNNER = ThreadPoolExecutor(max_workers=2, thread_name_prefix="research")
Hex = Annotated[str, Field(pattern=r"^[0-9a-f]{32}$")]


class StartResearch(Input):
    action: Literal["start_research"] = "start_research"


class SelectOption(Input):
    action: Literal["select_option"]
    proposal_revision: Revision
    option_id: Annotated[str, Field(pattern=r"^[a-z-]{1,40}$")]


class Vote(Input):
    action: Literal["vote"]
    proposal_revision: Revision
    approve: Annotated[bool, Field(strict=True)]  # a loose "yes" is not a vote


class PrepareAction(Input):
    action: Literal["prepare_action"]
    proposal_revision: Revision


class ConfirmAction(Input):
    action: Literal["confirm_action"]
    action_id: Hex


PlanAction = Annotated[
    StartResearch | SelectOption | Vote | PrepareAction | ConfirmAction,
    Field(discriminator="action"),
]


def research_delay() -> float:
    # Sample research is instant; a visible delay lets groups (and tests) change
    # requirements while a job runs.
    return min(max(float(os.getenv("RESEARCH_DELAY_SECONDS", "15")), 0), 60)


def plan_state(data: dict) -> dict:
    return data.setdefault(
        "plan",
        {
            "intent_version": 1,
            "next_revision": 1,
            "jobs": [],
            "proposal": None,
            "action": None,
        },
    )


def confirmed_budget(data: dict) -> int | None:
    board = Board.model_validate(data.get("board", {}))
    return next(
        (
            e.budget_per_person_inr
            for e in board.entries
            if isinstance(e, Constraint) and e.status == "confirmed"
        ),
        None,
    )


def supersede(plan: dict) -> None:
    proposal, action = plan["proposal"], plan["action"]
    if proposal and proposal["status"] != "superseded":
        proposal["status"] = "superseded"
    if action and action["state"] in {"awaiting_confirmation", "ready"}:
        action["state"] = "superseded"


def sync_intent(data: dict, budget_before: int | None) -> None:
    """Dependency map: the confirmed budget feeds research, proposals, approvals
    and actions. Changing it versions the intent and invalidates those; other
    board entries (preferences, drafts) are unaffected."""
    if confirmed_budget(data) != budget_before:
        plan = plan_state(data)
        plan["intent_version"] += 1
        supersede(plan)


def active_job(plan: dict, now: float) -> dict | None:
    return next(
        (
            j
            for j in plan["jobs"]
            if j["status"] in ACTIVE_JOB
            and j["intent_version"] == plan["intent_version"]
            and now <= j["deadline"]
        ),
        None,
    )


def voters(data: dict) -> list[str]:
    return sorted(uid for uid, m in data["members"].items() if m["active"])


def apply(data: dict, uid: str, action: PlanAction) -> None:
    """Run inside the room transaction after membership authorization."""
    plan, now, is_owner = plan_state(data), time.time(), data["owner"] == uid
    if isinstance(action, StartResearch):
        budget = confirmed_budget(data)
        if budget is None:
            raise HTTPException(409, "Confirm a group budget before research.")
        if active_job(plan, now):
            return  # repeated requests reuse the running job
        board = Board.model_validate(data.get("board", {}))
        destinations = sorted(
            {
                e.destination
                for e in board.entries
                if isinstance(e, Preference) and e.status == "personal"
            }
        )[:6]
        plan["jobs"] = plan["jobs"][-9:] + [
            {
                "id": uuid4().hex,
                "intent_version": plan["intent_version"],
                "budget_per_person_inr": budget,
                "destinations": destinations,
                "status": "queued",
                "requested_by": uid,
                "created_at": now,
                "deadline": now + JOB_TIMEOUT,
            }
        ]
        return

    if isinstance(action, ConfirmAction):
        pending = plan["action"]
        if not is_owner:
            raise HTTPException(403, "Only the room owner can confirm this action.")
        proposal = plan["proposal"]
        if (
            not pending
            or pending["id"] != action.action_id
            or pending["state"] != "awaiting_confirmation"
            or not proposal
            or proposal["status"] != "approved"
            or proposal["revision"] != pending["proposal_revision"]
        ):
            raise HTTPException(409, "This action preview is no longer current.")
        pending.update(state="ready", confirmed_by=uid)
        return

    proposal = plan["proposal"]
    if not proposal or proposal["revision"] != action.proposal_revision:
        raise HTTPException(409, "The proposal changed. Review the latest revision.")
    if proposal["status"] == "superseded":
        raise HTTPException(409, "Requirements changed. Run research again.")

    if isinstance(action, SelectOption):
        if not is_owner:
            raise HTTPException(403, "Only the room owner can revise the proposal.")
        if not any(o["id"] == action.option_id for o in proposal["options"]):
            raise HTTPException(404, "Option unavailable.")
        if (
            proposal["selected"] == action.option_id
            and proposal["status"] == "proposed"
        ):
            return
        if plan["action"] and plan["action"]["state"] != "superseded":
            plan["action"]["state"] = "superseded"
        proposal.update(
            selected=action.option_id,
            revision=plan["next_revision"],
            status="proposed",
            voters=voters(data),  # freeze eligible voters for this revision
            votes={},
            revised_by=uid,
        )
        plan["next_revision"] += 1
    elif isinstance(action, Vote):
        if uid not in proposal["voters"]:
            raise HTTPException(403, "You are not a voter for this revision.")
        if proposal["status"] != "proposed":
            raise HTTPException(409, "Voting is closed for this revision.")
        proposal["votes"][uid] = "approve" if action.approve else "reject"
        if not action.approve:
            proposal["status"] = "rejected"
        elif all(proposal["votes"].get(v) == "approve" for v in proposal["voters"]):
            proposal["status"] = "approved"
    elif isinstance(action, PrepareAction):
        if not is_owner:
            raise HTTPException(403, "Only the room owner can prepare an action.")
        if proposal["status"] != "approved":
            raise HTTPException(409, "Every voter must approve this revision first.")
        current = plan["action"]
        if (
            current
            and current["proposal_revision"] == proposal["revision"]
            and current["state"] != "superseded"
        ):
            return
        option = next(o for o in proposal["options"] if o["id"] == proposal["selected"])
        plan["action"] = {
            "id": uuid4().hex,
            "proposal_revision": proposal["revision"],
            "state": "awaiting_confirmation",
            "prepared_by": uid,
            "preview": {
                "type": "calendar_event_preview",
                "title": f"Trip: {option['name']}",
                "destination": option["destination"],
                "nights": option["nights"],
                "cost_per_person_inr": option["cost_per_person_inr"],
                "dates": "To be chosen",
                "calendar": "Not connected. No event will be created.",
            },
        }


def find(plan: dict, job_id: str) -> dict | None:
    return next((j for j in plan["jobs"] if j["id"] == job_id), None)


def claim(data: dict, job_id: str, now: float) -> dict | None:
    plan = plan_state(data)
    job = find(plan, job_id)
    if not job or job["status"] != "queued":
        return None
    if now > job["deadline"]:
        job.update(status="failed", error="Timed out")
    elif job["intent_version"] != plan["intent_version"]:
        job.update(status="stale", finished_at=now)
    else:
        job.update(status="running", started_at=now)
        return dict(job)
    return None


def search(budget: int, destinations: list[str]) -> tuple[list[dict], list[dict]]:
    """Deterministic hard-constraint filter over the sample inventory."""
    wanted = {d.casefold() for d in destinations}
    options, excluded = [], []
    for item_id, name, destination, nights, cost in INVENTORY:
        option = {
            "id": item_id,
            "name": name,
            "destination": destination,
            "nights": nights,
            "cost_per_person_inr": cost,
            "matches_preference": destination.casefold() in wanted,
            "evidence": SOURCE,
        }
        if cost <= budget:
            options.append(option)
        else:
            excluded.append(option | {"over_by_inr": cost - budget})
    options.sort(key=lambda o: (not o["matches_preference"], o["cost_per_person_inr"]))
    excluded.sort(key=lambda o: (not o["matches_preference"], o["over_by_inr"]))
    return options[:3], excluded[:3]


def commit(
    data: dict, job_id: str, options: list[dict], excluded: list[dict], now: float
) -> None:
    plan = plan_state(data)
    job = find(plan, job_id)
    if not job or job["status"] != "running":
        return
    job["finished_at"] = now
    if job["intent_version"] != plan["intent_version"]:
        job["status"] = "stale"  # never applied to the current proposal
        return
    if now > job["deadline"]:
        job.update(status="failed", error="Timed out")
        return
    job.update(status="completed", result_count=len(options))
    if not options:
        return
    supersede(plan)
    plan["action"] = None
    plan["proposal"] = {
        "id": uuid4().hex,
        "revision": plan["next_revision"],
        "intent_version": job["intent_version"],
        "job_id": job_id,
        "budget_per_person_inr": job["budget_per_person_inr"],
        "destinations": job["destinations"],
        "options": options,
        "excluded": excluded,
        "selected": options[0]["id"],
        "status": "proposed",
        "voters": voters(data),
        "votes": {},
    }
    plan["next_revision"] += 1


def fail(data: dict, job_id: str) -> None:
    job = find(plan_state(data), job_id)
    if job and job["status"] in ACTIVE_JOB:
        job.update(status="failed", error="Research failed")


def run(room_id: str, job_id: str, transact: Callable, delay: float) -> None:
    """Background runner. Correctness comes from the commit-time version check."""
    try:
        job = transact(room_id, lambda d: claim(d, job_id, time.time()))
        if not job:
            return
        time.sleep(delay)
        options, excluded = search(job["budget_per_person_inr"], job["destinations"])
        transact(room_id, lambda d: commit(d, job_id, options, excluded, time.time()))
    except Exception:  # noqa: BLE001 - record failure; never leave a job running
        # If even this write fails, deadline expiry still ends the job.
        with contextlib.suppress(Exception):
            transact(room_id, lambda d: fail(d, job_id))


def snapshot(raw: dict | None, now: float | None = None) -> dict:
    plan = raw or plan_state({})
    now = time.time() if now is None else now
    jobs = [
        job
        | (
            {"status": "failed", "error": "Timed out"}
            if job["status"] in ACTIVE_JOB and now > job["deadline"]
            else {}
        )
        for job in plan["jobs"]
    ]
    active = active_job(plan, now)
    return {
        "intent_version": plan["intent_version"],
        "jobs": [
            {k: v for k, v in job.items() if k != "deadline"} for job in jobs[::-1][:5]
        ],
        "active_job": {"id": active["id"], "status": active["status"]}
        if active
        else None,
        "proposal": plan["proposal"],
        "action": plan["action"],
        "source": SOURCE,
    }
