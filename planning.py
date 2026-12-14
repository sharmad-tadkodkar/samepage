"""Phases 5-6: versioned research jobs, proposals, unanimous approval, and one
calendar action executed through a transactional outbox.

All state lives in the room document's `plan` field and every change runs inside
the room transaction, so version checks and commits are atomic. External calls
(research, screening, Calendar) run outside transactions in background workers.
"""

import contextlib
import logging
import os
import time
from collections.abc import Callable
from concurrent.futures import ThreadPoolExecutor
from datetime import date, timedelta
from typing import Annotated, Literal
from uuid import uuid4

from fastapi import HTTPException
from pydantic import Field

import integrations
import orchestrator
import private
import telemetry
import usage
from decision_board import Board, Constraint, Input, Preference, Revision

log = logging.getLogger("samepage.planning")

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
JOB_TIMEOUT = 240  # two Flash calls x 3 attempts x 25 s, screening, a 45 s test delay
ACTIVE_JOB = {"queued", "running"}
# Action states: awaiting_confirmation -> queued -> executing -> completed | failed |
# reconciliation_required. Only unsent states can be superseded.
UNSENT = {"awaiting_confirmation", "queued"}
BUSY = {"executing", "reconciliation_required"}
RETRYABLE = {"failed", "reconciliation_required"}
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
    start_date: date


class ConfirmAction(Input):
    action: Literal["confirm_action"]
    action_id: Hex


PlanAction = Annotated[
    StartResearch | SelectOption | Vote | PrepareAction | ConfirmAction,
    Field(discriminator="action"),
]


def research_delay() -> float:
    # Optional extra delay so groups (and tests) can change requirements while a
    # job runs; web research already takes several seconds.
    return min(max(float(os.getenv("RESEARCH_DELAY_SECONDS", "0")), 0), 60)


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
    """The group's hard cap per person: the top of a confirmed range."""
    board = Board.model_validate(data.get("board", {}))
    return next(
        (
            e.cap
            for e in board.entries
            if isinstance(e, Constraint) and e.status == "confirmed"
        ),
        None,
    )


def search_limit(data: dict, budget: int) -> int:
    """The group budget, lowered to the tightest private ceiling of active members.
    Hidden: it never reaches a browser, or one person's limit would show."""
    ceilings = [
        i["budget_ceiling_inr"]
        for p in private.active_private(data)
        for i in p["items"]
        if i["status"] == "saved" and i["kind"] == "budget_ceiling_inr"
    ]
    return min([budget, *ceilings])


def supersede(plan: dict) -> None:
    proposal, action = plan["proposal"], plan["action"]
    if proposal and proposal["status"] != "superseded":
        proposal["status"] = "superseded"
    if action and action["state"] in UNSENT:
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


def apply(
    data: dict, uid: str, action: PlanAction, calendar: dict | None = None
) -> None:
    """Run inside the room transaction after membership authorization.
    `calendar` is the verified destination, read before the transaction."""
    plan, now, is_owner = plan_state(data), time.time(), data["owner"] == uid
    if isinstance(action, StartResearch):
        budget = confirmed_budget(data)
        if budget is None:
            raise HTTPException(409, "Confirm a group budget before research.")
        if active_job(plan, now):
            return  # repeated requests reuse the running job
        board = Board.model_validate(data.get("board", {}))
        ranked = sorted(
            (
                e
                for e in board.entries
                if isinstance(e, Preference) and e.status == "personal"
            ),
            key=lambda e: e.rank,
        )
        places: dict[str, str] = {}  # first choices first, each place once
        for e in ranked:
            places.setdefault(e.destination.casefold(), e.destination)
        destinations = list(places.values())[:6]
        plan["jobs"] = plan["jobs"][-9:] + [
            {
                "id": uuid4().hex,
                "intent_version": plan["intent_version"],
                "budget_per_person_inr": budget,
                "limit_inr": search_limit(data, budget),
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
        if not pending or pending["id"] != action.action_id:
            raise HTTPException(409, "This action preview is no longer current.")
        stuck = pending["state"] == "executing" and now > pending["deadline"]
        if pending["state"] in {"queued", "executing", "completed"} and not stuck:
            return  # repeated confirmation never queues a second call
        if pending["state"] not in RETRYABLE | {"awaiting_confirmation"} and not stuck:
            raise HTTPException(409, "This action preview is no longer current.")
        if not approved_current(plan, pending):
            raise HTTPException(409, "This action preview is no longer current.")
        # Outbox record: a worker claims it and calls Calendar outside the transaction.
        pending.update(state="queued", confirmed_by=uid, error=None)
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
        if plan["action"] and plan["action"]["state"] in UNSENT:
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
        if not calendar:
            raise HTTPException(503, "Demo calendar is not reachable.")
        today = date.fromtimestamp(now)
        if not today <= action.start_date <= today + timedelta(days=365):
            raise HTTPException(422, "Choose a start date within the next year.")
        current = plan["action"]
        if current and current["state"] in BUSY | {"queued"}:
            raise HTTPException(409, "Finish the current calendar action first.")
        if (
            current
            and current["proposal_revision"] == proposal["revision"]
            and current["preview"]["start_date"] == action.start_date.isoformat()
            and current["state"] != "superseded"
        ):
            return
        option = next(o for o in proposal["options"] if o["id"] == proposal["selected"])
        end = action.start_date + timedelta(days=option["nights"])
        plan["action"] = {
            "id": uuid4().hex,  # also the Calendar event id (valid base32hex)
            "proposal_revision": proposal["revision"],
            "state": "awaiting_confirmation",
            "prepared_by": uid,
            "preview": {
                "type": "calendar_event",
                "title": f"Trip: {option['name']}",
                "destination": option["destination"],
                "nights": option["nights"],
                "cost_per_person_inr": option["cost_per_person_inr"],
                "start_date": action.start_date.isoformat(),
                "end_date": end.isoformat(),  # departure day, inclusive
                "calendar": calendar["calendar"],
                "timezone": calendar["timezone"],
                "attendees": [],  # no invitations are ever sent
            },
        }


def approved_current(plan: dict, action: dict) -> bool:
    proposal = plan["proposal"]
    return bool(
        proposal
        and proposal["status"] == "approved"
        and proposal["revision"] == action["proposal_revision"]
    )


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


def rank(
    budget: int, destinations: list[str], items: list[dict], limit: int | None = None
) -> dict:
    """Deterministic hard-constraint filter; options matching higher-ranked
    preferences (destinations is ordered first choices first) come first.
    Items within the budget but above a private `limit` are dropped unlisted:
    listing them would reveal the limit."""
    limit = min(budget, limit or budget)
    wanted = [d.casefold() for d in destinations]
    options, excluded = [], []
    for item in items:
        place = item["destination"].casefold()
        order = next((n for n, w in enumerate(wanted) if w in place), len(wanted))
        option = item | {"matches_preference": order < len(wanted), "_order": order}
        if item["cost_per_person_inr"] <= limit:
            options.append(option)
        elif item["cost_per_person_inr"] > budget:
            excluded.append(
                option | {"over_by_inr": item["cost_per_person_inr"] - budget}
            )
    options.sort(key=lambda o: (o.pop("_order"), o["cost_per_person_inr"]))
    excluded.sort(key=lambda o: (o.pop("_order"), o["over_by_inr"]))
    return {"options": options[:3], "excluded": excluded[:3]}


def sample(
    budget: int, destinations: list[str], note: str = "", limit: int | None = None
) -> dict:
    items = [
        {
            "id": item_id,
            "name": name,
            "destination": destination,
            "nights": nights,
            "cost_per_person_inr": cost,
            "evidence": SOURCE,
        }
        for item_id, name, destination, nights, cost in INVENTORY
    ]
    return rank(budget, destinations, items, limit) | {
        "source": {"kind": "sample", "label": SOURCE, "note": note}
    }


class JobError(Exception):
    """Failure with a message safe to show the room."""


def research(budget: int, destinations: list[str], limit: int | None = None) -> dict:
    """Grounded web research when configured, else the labelled sample inventory.
    Web results reach the room only after Model Armor screening."""
    if not integrations.research_enabled():
        return sample(budget, destinations, limit=limit)
    started = time.monotonic()
    try:
        found = orchestrator.research(min(budget, limit or budget), destinations)
    except Exception:  # noqa: BLE001 - model/grounding error: keep a working demo
        log.exception("Web research failed; using sample inventory")
        return sample(
            budget, destinations, "Web research unavailable; sample shown.", limit
        )
    try:
        integrations.screen_each(
            [t for c in found["candidates"] for t in (c["name"], c["destination"])]
            + [s["title"] for s in found["sources"]]
            + ["\n".join(s["uri"] for s in found["sources"])],
            model_output=True,
        )
    except integrations.ScreeningBlocked as blocked:
        raise JobError(f"Blocked by security screening ({blocked})") from None
    except Exception:  # noqa: BLE001 - fail closed
        raise JobError("Security screening unavailable") from None
    telemetry.event(
        log,
        "web_research",
        model=found["model"],
        tokens=found.get("tokens"),
        candidates=len(found["candidates"]),
        sources=len(found["sources"]),
        seconds=round(time.monotonic() - started, 1),
    )
    items = [
        c | {"id": f"web-{'abcdefgh'[i]}", "evidence": integrations.WEB_EVIDENCE}
        for i, c in enumerate(found["candidates"][:8])
    ]
    return rank(budget, destinations, items, limit) | {
        "source": {
            "kind": "web",
            "label": integrations.WEB_EVIDENCE,
            "model": found["model"],
            "sources": found["sources"],
            "search_entry_point": found["search_entry_point"],
        }
    }


def commit(data: dict, job_id: str, found: dict, now: float) -> str | None:
    """Apply a finished job's result; returns the job's final status."""
    plan = plan_state(data)
    job = find(plan, job_id)
    if not job or job["status"] != "running":
        return None
    job["finished_at"] = now
    if job["intent_version"] != plan["intent_version"]:
        job["status"] = "stale"  # never applied to the current proposal
        return "stale"
    if now > job["deadline"]:
        job.update(status="failed", error="Timed out")
        return "failed"
    options = found["options"]
    job.update(status="completed", result_count=len(options))
    if not options:
        return "completed"
    supersede(plan)
    if not (plan["action"] and plan["action"]["state"] in BUSY):
        plan["action"] = None
    plan["proposal"] = {
        "id": uuid4().hex,
        "revision": plan["next_revision"],
        "intent_version": job["intent_version"],
        "job_id": job_id,
        "budget_per_person_inr": job["budget_per_person_inr"],
        "destinations": job["destinations"],
        "options": options,
        "excluded": found["excluded"],
        "source": found["source"],
        "selected": options[0]["id"],
        "status": "proposed",
        "voters": voters(data),
        "votes": {},
    }
    plan["next_revision"] += 1
    return "completed"


def fail(data: dict, job_id: str, error: str = "Research failed") -> None:
    job = find(plan_state(data), job_id)
    if job and job["status"] in ACTIVE_JOB:
        job.update(status="failed", error=error)


def run(room_id: str, job_id: str, transact: Callable, delay: float) -> None:
    usage.ROOM.set(room_id)  # runner thread; research tokens count for this room
    try:
        _run(room_id, job_id, transact, delay)
    finally:
        usage.flush(room_id)


def _run(room_id: str, job_id: str, transact: Callable, delay: float) -> None:
    """Background runner. Correctness comes from the commit-time version check."""
    error, started = "Research failed", time.monotonic()
    try:
        job = transact(room_id, lambda d: claim(d, job_id, time.time()))
        if not job:
            return
        time.sleep(delay)
        found = research(
            job["budget_per_person_inr"], job["destinations"], job.get("limit_inr")
        )
        status = transact(room_id, lambda d: commit(d, job_id, found, time.time()))
        telemetry.event(
            log,
            "research_job",
            room_id=room_id,
            job_id=job_id,
            intent_version=job["intent_version"],
            status=status,  # "stale" counts results discarded after a change
            source=found["source"]["kind"],
            options=len(found["options"]),
            seconds=round(time.monotonic() - started, 1),
        )
        return
    except JobError as exc:
        error = str(exc)
    except Exception:  # noqa: BLE001 - record failure; never leave a job running
        log.exception("Research job failed")
    telemetry.event(
        log,
        "research_job",
        room_id=room_id,
        job_id=job_id,
        status="failed",
        error=error,
        seconds=round(time.monotonic() - started, 1),
    )
    # If even this write fails, deadline expiry still ends the job.
    with contextlib.suppress(Exception):
        transact(room_id, lambda d: fail(d, job_id, error))


# ---- 6C: calendar outbox ---------------------------------------------------


def claim_action(data: dict, action_id: str, now: float) -> dict | None:
    """Outbox claim: recheck approval and revision, then mark executing."""
    plan = plan_state(data)
    action = plan["action"]
    if not action or action["id"] != action_id or action["state"] != "queued":
        return None
    if not approved_current(plan, action):
        action["state"] = "superseded"
        return None
    action.update(state="executing", deadline=now + JOB_TIMEOUT)
    return dict(action)


def event_body(action: dict) -> dict:
    preview = action["preview"]
    end = date.fromisoformat(preview["end_date"]) + timedelta(days=1)  # exclusive
    return {
        "id": action["id"],  # stable id: a retry can never create a second event
        "summary": preview["title"],
        "description": (
            f"{preview['destination']}, {preview['nights']} nights, estimated INR "
            f"{preview['cost_per_person_inr']:,} per person. Created by SamePage "
            "after unanimous group approval. Prices are estimates, not bookings."
        ),
        "start": {"date": preview["start_date"]},
        "end": {"date": end.isoformat()},
        "transparency": "transparent",
    }


def deliver(event: dict) -> dict:
    """Screen the payload, then get-then-insert. Returns the outcome fields."""
    try:
        integrations.screen_each([event["summary"], event["description"]])
    except integrations.ScreeningBlocked as blocked:
        return {
            "state": "failed",
            "error": f"Blocked by security screening ({blocked})",
        }
    except Exception:  # noqa: BLE001 - fail closed before any external transfer
        return {
            "state": "failed",
            "error": "Security screening unavailable. Nothing sent.",
        }
    try:
        created = integrations.find_event(event["id"]) or integrations.insert_event(
            event
        )
        return {
            "state": "completed",
            "external_event_id": created["id"],
            "html_link": created.get("htmlLink"),
        }
    except Exception:  # noqa: BLE001 - never blindly retry an ambiguous result
        log.exception("Calendar call failed")
        return {
            "state": "reconciliation_required",
            "error": "Calendar result unknown. Retry checks for the event first.",
        }


def finish_action(data: dict, action_id: str, outcome: dict, now: float) -> None:
    plan = plan_state(data)
    action = plan["action"]
    if not action or action["id"] != action_id or action["state"] != "executing":
        return
    action.update(outcome, finished_at=now)
    if outcome["state"] == "completed":
        plan["events"] = plan.get("events", [])[-4:] + [
            {
                "action_id": action_id,
                "title": action["preview"]["title"],
                "external_event_id": outcome["external_event_id"],
                "html_link": outcome["html_link"],
            }
        ]


def execute(room_id: str, action_id: str, transact: Callable) -> None:
    action = transact(room_id, lambda d: claim_action(d, action_id, time.time()))
    if not action:
        return
    started = time.monotonic()
    outcome = deliver(event_body(action))
    telemetry.event(
        log,
        "calendar_action",
        room_id=room_id,
        action_id=action_id,
        state=outcome["state"],
        seconds=round(time.monotonic() - started, 1),
    )
    # If this write fails the action stays executing until its deadline; a retry
    # then reconciles with get-then-insert.
    with contextlib.suppress(Exception):
        transact(room_id, lambda d: finish_action(d, action_id, outcome, time.time()))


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
            {k: v for k, v in job.items() if k not in ("deadline", "limit_inr")} for job in jobs[::-1][:5]
        ],
        "active_job": {"id": active["id"], "status": active["status"]}
        if active
        else None,
        "proposal": plan["proposal"],
        "action": plan["action"],
        "events": plan.get("events", []),
        "source": ((plan["proposal"] or {}).get("source") or {}).get("label", SOURCE),
    }
