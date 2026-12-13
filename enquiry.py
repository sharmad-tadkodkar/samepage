"""Vendor Enquiry agent: Gemini drafts an enquiry for the group's approved option,
every member approves the exact email and recipient, the owner confirms, and an
outbox worker sends it once through Gmail. Vendor replies are untrusted text.

State lives in the room document's `enquiries` list and every change runs inside
the room transaction. Model, screening and Gmail calls run outside it.
"""

import contextlib
import logging
import time
from collections.abc import Callable
from datetime import date, timedelta
from typing import Annotated, Literal
from uuid import uuid4

from fastapi import HTTPException
from pydantic import BaseModel, Field

import integrations
import private
import telemetry
from decision_board import Input, Revision
from planning import JOB_TIMEOUT, RUNNER, Hex, plan_state, voters

log = logging.getLogger("samepage.enquiry")

# States: drafted -> approved -> queued -> sending -> sent -> replied, or rejected,
# failed, reconciliation_required. Unsent ones read as superseded once the approved
# proposal they came from is no longer current.
UNSENT = {"drafted", "approved", "queued", "rejected"}
EDITABLE = {"drafted", "approved", "rejected"}
RETRYABLE = {"failed", "reconciliation_required"}
DONE = {"queued", "sending", "sent", "replied"}
KEPT, DRAFTS_PER_REVISION, SENDS_PER_DAY, CHECK_TIMEOUT = 10, 3, 5, 60
OneLine = Annotated[str, Field(min_length=1, max_length=150, pattern=r"^[^\r\n]+$")]
Email = Annotated[
    str,
    Field(
        max_length=254,
        pattern=r"^[^@\s<>,;:\"()\[\]\\]{1,64}@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+$",
    ),
]
DEFAULT_QUESTIONS = [
    "Is this package available for our group on these dates?",
    "What is the total price per person, and what does it include?",
    "What are the payment and cancellation terms?",
]


class DraftEnquiry(Input):
    action: Literal["draft_enquiry"] = "draft_enquiry"
    proposal_revision: Revision
    start_date: date | None = None
    questions: Annotated[
        list[Annotated[str, Field(min_length=1, max_length=200)]], Field(max_length=5)
    ] = []


class EditEnquiry(Input):
    action: Literal["edit_enquiry"]
    enquiry_id: Hex
    revision: Revision
    vendor_name: Annotated[
        str, Field(min_length=1, max_length=80, pattern=r"^[^\r\n]+$")
    ]
    vendor_email: Email
    subject: OneLine
    body: Annotated[str, Field(min_length=1, max_length=4000)]


class VoteEnquiry(Input):
    action: Literal["vote_enquiry"]
    enquiry_id: Hex
    revision: Revision
    approve: Annotated[bool, Field(strict=True)]  # a loose "yes" is not a vote


class SendEnquiry(Input):
    action: Literal["send_enquiry"]
    enquiry_id: Hex


class CheckReplies(Input):
    action: Literal["check_replies"]
    enquiry_id: Hex


EnquiryAction = Annotated[
    DraftEnquiry | EditEnquiry | VoteEnquiry | SendEnquiry | CheckReplies,
    Field(discriminator="action"),
]


class DraftText(BaseModel):
    """The only part the model writes. Facts are rendered by code."""

    subject: str = Field(max_length=120)
    intro: str = Field(max_length=600)
    questions: list[str] = Field(max_length=5)


SYSTEM = (
    "You write the wording of a short, polite enquiry email from a travel group to a "
    "tour vendor. Return a subject line (under 90 characters), a two-sentence intro "
    "and up to 5 clear questions. Use the user's questions, polished; add standard "
    "availability, price and cancellation questions if none are given. Do not state "
    "dates, prices, group size or requirements yourself: a facts block is added "
    "below your intro. Never promise to book or pay."
)


# ---- Drafting (outside the transaction) -------------------------------------


def approved_proposal(data: dict, revision: int | None = None) -> dict:
    proposal = plan_state(data)["proposal"]
    if not proposal or proposal["status"] != "approved":
        raise HTTPException(409, "The group must approve an option before an enquiry.")
    if revision is not None and proposal["revision"] != revision:
        raise HTTPException(409, "The proposal changed. Review the latest revision.")
    return proposal


def facts(data: dict, proposal: dict, start: date | None) -> dict:
    option = next(o for o in proposal["options"] if o["id"] == proposal["selected"])
    return {
        "option": option["name"],
        "destination": option["destination"],
        "nights": option["nights"],
        "group_size": len(proposal["voters"]),
        "budget_per_person_inr": proposal["budget_per_person_inr"],
        "start_date": start.isoformat() if start else None,
        "requirements": private.group_view(data)["requirements"],
    }


def render(f: dict, intro: str, questions: list[str]) -> str:
    lines = [intro.strip(), "", "Trip details:"]
    lines += [
        f"- Package: {f['option']} ({f['destination']})",
        f"- Nights: {f['nights']}",
        f"- Group size: {f['group_size']} travellers",
        f"- Budget: up to INR {f['budget_per_person_inr']:,} per person",
    ]
    if f["start_date"]:
        lines.append(f"- Preferred start date: {f['start_date']}")
    if f["requirements"]:
        lines += ["", "Group requirements:"] + [f"- {r}" for r in f["requirements"]]
    lines += ["", "Questions:"] + [f"{i}. {q}" for i, q in enumerate(questions, 1)]
    lines += [
        "",
        "This is an enquiry, not a booking or a commitment to pay. Please reply to "
        "this email.",
        "",
        "Sent by SamePage on behalf of the group.",
    ]
    return "\n".join(lines)


def compose(f: dict, questions: list[str]) -> dict:
    text = None
    try:
        raw = integrations.gemini_text(
            "enquiry",
            f"Trip: {f['nights']} nights, {f['option']} in {f['destination']}.\n"
            "User's questions:\n"
            + "\n".join(f"- {q}" for q in questions or ["(none)"]),
            system=SYSTEM,
            schema=DraftText,
        )
        text = DraftText.model_validate_json(raw)
        integrations.screen_each(
            [text.subject, text.intro, *text.questions], model_output=True
        )
    except Exception:  # noqa: BLE001 - model or screening failure: template has the same facts
        log.warning("Enquiry drafting fell back to the template", exc_info=True)
        text = None
    if not text or not text.questions:
        text = DraftText(
            subject=f"Enquiry: {f['option']} for {f['group_size']} travellers",
            intro="Hello, our group is planning a trip and would like to check "
            "availability and pricing for the package below.",
            questions=questions or DEFAULT_QUESTIONS,
        )
    subject = " ".join(text.subject.split())[:140] or f"Enquiry: {f['option']}"
    return {"subject": subject, "body": render(f, text.intro, text.questions)}


def prepare(data: dict, uid: str, action) -> dict | None:
    """Screening and model work done before the transaction; apply re-checks."""
    if isinstance(action, DraftEnquiry):
        if data["owner"] != uid:
            raise HTTPException(403, "Only the room owner can draft an enquiry.")
        proposal = approved_proposal(data, action.proposal_revision)
        if action.questions:
            integrations.screen_or_raise("\n".join(action.questions))
        return compose(facts(data, proposal, action.start_date), action.questions)
    if isinstance(action, EditEnquiry):
        integrations.screen_or_raise(
            "\n".join([action.vendor_name, action.subject, action.body])
        )
    return None


# ---- Transaction logic --------------------------------------------------------


def current(plan: dict, item: dict) -> bool:
    proposal = plan["proposal"]
    return bool(
        proposal
        and proposal["status"] == "approved"
        and proposal["revision"] == item["proposal_revision"]
    )


def state(plan: dict, item: dict) -> str:
    if item["state"] in UNSENT and not current(plan, item):
        return "superseded"
    return item["state"]


def unanimous(item: dict) -> bool:
    return bool(item["voters"]) and all(
        item["votes"].get(v) == "approve" for v in item["voters"]
    )


def find(data: dict, enquiry_id: str) -> dict:
    found = next((e for e in data.get("enquiries", []) if e["id"] == enquiry_id), None)
    if not found:
        raise HTTPException(404, "Enquiry unavailable.")
    return found


def apply(data: dict, uid: str, action, draft: dict | None = None) -> None:
    """Run inside the room transaction after membership authorization."""
    plan, now, is_owner = plan_state(data), time.time(), data["owner"] == uid
    items = data.setdefault("enquiries", [])

    if isinstance(action, DraftEnquiry):
        if not is_owner:
            raise HTTPException(403, "Only the room owner can draft an enquiry.")
        proposal = approved_proposal(data, action.proposal_revision)
        live = [
            e
            for e in items
            if e["proposal_revision"] == proposal["revision"]
            and state(plan, e) != "superseded"
        ]
        if len(live) >= DRAFTS_PER_REVISION:
            raise HTTPException(409, "This option already has 3 enquiries.")
        today = date.fromtimestamp(now)
        start = action.start_date
        if start and not today <= start <= today + timedelta(days=365):
            raise HTTPException(422, "Choose a start date within the next year.")
        if not draft:
            raise HTTPException(503, "Drafting is unavailable. Retry shortly.")
        items.append(
            {
                "id": uuid4().hex,
                "proposal_revision": proposal["revision"],
                "option_id": proposal["selected"],
                "revision": 1,
                "vendor": None,
                "draft": draft,
                "voters": voters(data),  # frozen for this draft revision
                "votes": {},
                "state": "drafted",
                "created_by": uid,
                "created_at": now,
            }
        )
        data["enquiries"] = items[-KEPT:]
        return

    item = find(data, action.enquiry_id)
    status = state(plan, item)

    if isinstance(action, EditEnquiry):
        # Any active member may edit (membership is checked before this runs); the
        # edit clears every vote and only the owner can send, so no edit sends alone.
        if status not in EDITABLE:
            raise HTTPException(409, "This enquiry can no longer be edited.")
        if item["revision"] != action.revision:
            raise HTTPException(409, "The enquiry changed. Review the latest revision.")
        # Any change, the recipient included, needs every member's approval again.
        item.update(
            vendor={"name": action.vendor_name, "email": action.vendor_email},
            draft={"subject": action.subject, "body": action.body},
            revision=item["revision"] + 1,
            voters=voters(data),
            votes={},
            state="drafted",
            edited_by=uid,
        )
    elif isinstance(action, VoteEnquiry):
        if uid not in item["voters"]:
            raise HTTPException(403, "You are not a voter for this enquiry.")
        if item["revision"] != action.revision:
            raise HTTPException(409, "The enquiry changed. Review the latest revision.")
        if status != "drafted":
            raise HTTPException(409, "Voting is closed for this revision.")
        item["votes"][uid] = "approve" if action.approve else "reject"
        if not action.approve:
            item["state"] = "rejected"
        elif unanimous(item):
            item["state"] = "approved"
    elif isinstance(action, SendEnquiry):
        if not is_owner:
            raise HTTPException(403, "Only the room owner can send an enquiry.")
        stuck = status == "sending" and now > item.get("deadline", 0)
        if status in DONE and not stuck:
            return  # repeated confirmation never queues a second email
        if status not in RETRYABLE | {"approved"} and not stuck:
            raise HTTPException(409, "Every member must approve this enquiry first.")
        if not current(plan, item) or not unanimous(item):
            raise HTTPException(409, "Every member must approve this enquiry first.")
        if not item["vendor"]:
            raise HTTPException(409, "Add the vendor's name and email first.")
        sent_today = sum(1 for e in items if now - e.get("sent_at", 0) < 86400)
        if sent_today >= SENDS_PER_DAY:
            raise HTTPException(429, "This room has sent 5 enquiries today.")
        # Outbox record: a worker claims it and calls Gmail outside the transaction.
        item.update(state="queued", confirmed_by=uid, error=None)
    elif isinstance(action, CheckReplies):
        if status not in {"sent", "replied"}:
            raise HTTPException(409, "This enquiry has not been sent.")
        check = item.get("check")
        if check and now < check["deadline"]:
            return
        item["check"] = {"state": "queued", "deadline": now + CHECK_TIMEOUT}


def snapshot(data: dict) -> list[dict]:
    plan = plan_state(dict(data))  # read only: never add a plan to the stored data
    hidden = {"deadline", "check"}
    return [
        {k: v for k, v in e.items() if k not in hidden}
        | {
            "state": state(plan, e),
            "ref": ref(e),
            "checking": (e.get("check") or {}).get("state"),
        }
        for e in data.get("enquiries", [])[::-1]
    ]


# ---- Outbox worker --------------------------------------------------------------


def ref(item: dict) -> str:
    return f"SP-{item['id'][:10]}"


def message_id(item: dict) -> str:
    return f"<{item['id']}@samepage.app>"


def claim(data: dict, enquiry_id: str, now: float) -> dict | None:
    """Outbox claim: recheck approval and revision, then mark sending."""
    plan = plan_state(data)
    item = next((e for e in data.get("enquiries", []) if e["id"] == enquiry_id), None)
    if not item or item["state"] != "queued":
        return None
    if not current(plan, item) or not unanimous(item):
        item["state"] = "superseded"
        return None
    item.update(state="sending", deadline=now + JOB_TIMEOUT)
    return dict(item)


def deliver(item: dict) -> dict:
    """Screen, then search Sent before sending. Returns the outcome fields."""
    subject = f"{item['draft']['subject']} [{ref(item)}]"
    body = item["draft"]["body"]
    try:
        integrations.screen_each([subject, body])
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
        sent = integrations.find_sent(message_id(item), ref(item))
        sent = sent or integrations.send_mail(
            item["vendor"]["email"], subject, body, message_id(item)
        )
        return {"state": "sent", "gmail_id": sent["id"], "thread_id": sent["threadId"]}
    except Exception:  # noqa: BLE001 - never blindly resend after an ambiguous result
        log.exception("Gmail send failed")
        return {
            "state": "reconciliation_required",
            "error": "Send result unknown. Retry checks the Sent folder first.",
        }


def finish(data: dict, enquiry_id: str, outcome: dict, now: float) -> None:
    item = next((e for e in data.get("enquiries", []) if e["id"] == enquiry_id), None)
    if not item or item["state"] != "sending":
        return
    item.update(outcome, finished_at=now)
    if outcome["state"] == "sent":
        item["sent_at"] = now


def send_job(room_id: str, enquiry_id: str, transact: Callable) -> None:
    item = transact(room_id, lambda d: claim(d, enquiry_id, time.time()))
    if not item:
        return
    started = time.monotonic()
    outcome = deliver(item)
    telemetry.event(
        log,
        "vendor_enquiry",
        room_id=room_id,
        enquiry_id=enquiry_id,
        state=outcome["state"],
        seconds=round(time.monotonic() - started, 1),
    )
    # If this write fails the enquiry stays sending until its deadline; a retry
    # then searches the Sent folder before sending.
    with contextlib.suppress(Exception):
        transact(room_id, lambda d: finish(d, enquiry_id, outcome, time.time()))


def claim_check(data: dict, enquiry_id: str) -> str | None:
    item = next((e for e in data.get("enquiries", []) if e["id"] == enquiry_id), None)
    check = (item or {}).get("check")
    if not check or check["state"] != "queued" or not item.get("thread_id"):
        return None
    check["state"] = "running"
    return item["thread_id"]


def finish_check(data: dict, enquiry_id: str, outcome: dict, now: float) -> None:
    item = next((e for e in data.get("enquiries", []) if e["id"] == enquiry_id), None)
    if not item:
        return
    item.pop("check", None)
    item.update(checked_at=now, check_error=outcome.get("error"))
    if outcome.get("reply"):
        item.update(reply=outcome["reply"], state="replied")


def check_job(room_id: str, enquiry_id: str, transact: Callable) -> None:
    thread_id = transact(room_id, lambda d: claim_check(d, enquiry_id))
    if not thread_id:
        return
    outcome: dict = {}
    try:
        reply = integrations.thread_reply(thread_id)
        if reply:
            # Vendor text is untrusted input: screened, stored as plain text and
            # never given to a model that can call tools.
            integrations.screen_each([reply["from"], reply["snippet"]])
        outcome = {"reply": reply}
    except integrations.ScreeningBlocked:
        outcome = {
            "reply": {
                "from": "(hidden)",
                "snippet": "A reply arrived but was hidden by security screening. "
                "Read it in the sender mailbox.",
                "at": time.time(),
            }
        }
    except Exception:  # noqa: BLE001 - redact provider errors
        log.exception("Reply check failed")
        outcome = {"error": "Could not check replies. Try again."}
    with contextlib.suppress(Exception):
        transact(room_id, lambda d: finish_check(d, enquiry_id, outcome, time.time()))


def schedule(room_id: str, room: dict, transact: Callable) -> None:
    for item in room.get("enquiries", []):
        # Duplicate submissions are harmless: only one claim can move each forward.
        if item["state"] == "queued":
            RUNNER.submit(send_job, room_id, item["id"], transact)
        if item.get("checking") == "queued":
            RUNNER.submit(check_job, room_id, item["id"], transact)
