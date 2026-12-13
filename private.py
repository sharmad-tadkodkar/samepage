"""Private Check-in agent (logic): a one-to-one text chat where Pip asks a member about
things they may not say in front of the group (budget ceiling, must-haves,
comfort limits, worries, dates they cannot do).

Pip only proposes notes; nothing counts until the member taps Save. Saved notes
stay in the room document under `private.<uid>`, which `room_api.public` never
emits. The group sees only unattributed aggregates, and only once at least two
members have checked in.
"""

import logging
from typing import Annotated, Any, Literal

from google.genai import types
from pydantic import BaseModel, ConfigDict, Field, ValidationError, model_validator

import integrations
import usage
from config import pip_settings

log = logging.getLogger("samepage.private")

MIN_GROUP, MAX_ITEMS, MAX_TURNS = 2, 12, 12
Kind = Literal[
    "budget_ceiling_inr", "non_negotiable", "comfort", "concern", "unavailable_dates"
]
Share = Literal["private", "anonymous"]
SORRY = "Sorry, I couldn't answer just now. Try again in a moment."

SYSTEM = """You are Pip, having a private one-to-one check-in with {name} before their group
plans a trip together. Others cannot see this chat. Ask one short, warm question at a time
about: the most they can spend per person, must-haves, comfort limits (travel time, food,
rooms, activities), worries, and dates they cannot do. When they state one, call note_private
once per item, worded neutrally in the third person without their name, for example
"Needs vegetarian food" or "Cannot travel 12-14 March". Use share "anonymous" only if they say
others may see it without their name; otherwise "private". Nothing is saved until they tap
Save. Never reveal or guess other members' answers. Reply in plain text, under 60 words."""

TOOL = types.Tool(
    function_declarations=[
        types.FunctionDeclaration(
            name="note_private",
            description="Propose one private note for the member to save.",
            parameters_json_schema={
                "type": "object",
                "properties": {
                    "kind": {
                        "type": "string",
                        "enum": list(Kind.__args__),
                    },
                    "text": {"type": "string", "description": "Neutral, no names"},
                    "budget_ceiling_inr": {
                        "type": "integer",
                        "description": "Per-person maximum, only for budget_ceiling_inr",
                    },
                    "share": {"type": "string", "enum": ["private", "anonymous"]},
                },
                "required": ["kind", "text"],
            },
        )
    ]
)


class Note(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True)
    kind: Kind
    text: Annotated[str, Field(min_length=1, max_length=160)]
    budget_ceiling_inr: Annotated[int, Field(gt=0, le=10_000_000)] | None = None
    share: Share = "private"

    @model_validator(mode="after")
    def amount(self):
        if (self.kind == "budget_ceiling_inr") != (self.budget_ceiling_inr is not None):
            raise ValueError("A budget ceiling needs exactly one amount.")
        return self


class Message(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    text: Annotated[str, Field(min_length=1, max_length=600)]


class ItemReply(BaseModel):
    model_config = ConfigDict(extra="forbid")
    save: Annotated[bool, Field(strict=True)]
    share: Share | None = None


# ---- Views ---------------------------------------------------------------------


def active_private(data: dict) -> list[dict]:
    members = data["members"]
    return [
        p
        for uid, p in data.get("private", {}).items()
        if uid in members and members[uid]["active"]
    ]


def summarize(data: dict) -> None:
    """Unattributed aggregate kept next to the private notes; never emitted raw."""
    people = [
        [i for i in p["items"] if i["status"] == "saved"] for p in active_private(data)
    ]
    saved = [i for items in people for i in items]
    data["private_summary"] = {
        "checked_in": sum(1 for items in people if items),
        "ceilings": sorted(
            i["budget_ceiling_inr"] for i in saved if i["kind"] == "budget_ceiling_inr"
        ),
        "requirements": sorted(
            {
                i["text"]
                for i in saved
                if i["share"] == "anonymous" and i["kind"] != "budget_ceiling_inr"
            }
        )[:10],
    }


def group_view(data: dict) -> dict:
    """What every member sees. Counts per option, never whose limit it is."""
    summary = data.get("private_summary") or {}
    checked_in = summary.get("checked_in", 0)
    if checked_in < MIN_GROUP:
        return {"checked_in": checked_in, "requirements": [], "over_limit": {}}
    proposal = (data.get("plan") or {}).get("proposal") or {}
    options = proposal.get("options", []) + proposal.get("excluded", [])
    ceilings = summary.get("ceilings", [])
    return {
        "checked_in": checked_in,
        "requirements": summary.get("requirements", []),
        "over_limit": {
            o["id"]: n
            for o in options
            if (n := sum(1 for c in ceilings if c < o["cost_per_person_inr"]))
        },
    }


def mine(data: dict, uid: str) -> dict:
    own = data.get("private", {}).get(uid) or {"items": [], "turns": []}
    return {
        "items": [i for i in own["items"] if i["status"] != "removed"],
        "turns": own["turns"],
        "group": group_view(data),
    }


# ---- Model turn (outside the transaction) ----------------------------------------


def think(name: str, history: list[dict], text: str) -> tuple[str, list[dict]]:
    """One check-in reply with at most two tool rounds. Returns (reply, notes)."""
    client, model = integrations.gemini_client(), pip_settings().model
    contents: list[Any] = [
        types.Content(role=t["role"], parts=[types.Part(text=t["text"])])
        for t in history
    ] + [types.Content(role="user", parts=[types.Part(text=text)])]
    config = types.GenerateContentConfig(
        system_instruction=SYSTEM.format(name=name),
        tools=[TOOL],
        automatic_function_calling=types.AutomaticFunctionCallingConfig(disable=True),
        thinking_config=integrations.LOW,
    )
    notes: list[dict] = []
    for _ in range(3):
        sent = list(contents)

        def call(sent=sent):
            response = client.models.generate_content(
                model=model, contents=sent, config=config
            )
            usage.gemini("checkin", response)
            return response

        response = integrations.hedged(call, delays=(2.5, 5.0))
        calls = response.function_calls or []
        if not calls:
            return response.text or SORRY, notes
        contents.append(response.candidates[0].content)
        results = []
        for c in calls:
            try:
                notes.append(Note.model_validate(dict(c.args or {})).model_dump())
                result = {"status": "pending", "note": "Shown to the member to save."}
            except ValidationError:
                result = {
                    "error": "Invalid note. One item; a ceiling needs one amount."
                }
            results.append(
                types.Part.from_function_response(name=c.name, response=result)
            )
        contents.append(types.Content(role="tool", parts=results))
    return SORRY, notes


def screened_turn(name: str, history: list[dict], text: str) -> tuple[str, list[dict]]:
    try:
        reply, notes = think(name, history, text)
    except Exception:  # noqa: BLE001 - a failed reply loses nothing
        log.warning("Check-in reply failed", exc_info=True)
        return SORRY, []
    try:
        integrations.screen_each(
            [reply] + [n["text"] for n in notes], model_output=True
        )
    except Exception:  # noqa: BLE001 - block or outage: show and save nothing generated
        return "I can't help with that one. Could you put it another way?", []
    return reply, notes
