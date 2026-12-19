"""Phase 1: Firebase-authenticated rooms; Firestore is authoritative."""

import asyncio
import hashlib
import json
import os
import secrets
import time
from collections.abc import Callable
from datetime import timedelta
from functools import lru_cache
from types import SimpleNamespace
from typing import Annotated, Literal

import firebase_admin
from fastapi import APIRouter, Depends, Header, HTTPException, Response
from fastapi.responses import StreamingResponse
from firebase_admin import auth, firestore
from google.api_core.exceptions import GoogleAPICallError
from livekit import api as livekit_api
from pydantic import BaseModel, ConfigDict, Field
from starlette.concurrency import run_in_threadpool

import canvas
import enquiry
import integrations
import planning
import private
import usage
from config import ConfigurationError, livekit_settings
from decision_board import BoardAction, SetPreference, SuggestBudget
from decision_board import apply as apply_board
from decision_board import snapshot as board_snapshot

router = APIRouter(prefix="/api/v1")
FIRESTORE_DATABASE = "samepage-v2"  # also in scripts/deploy.sh


@lru_cache
def firebase_app():
    project = os.getenv("GOOGLE_CLOUD_PROJECT")
    if not project:
        raise HTTPException(503, "Set GOOGLE_CLOUD_PROJECT on the backend.")
    if os.getenv("FIREBASE_AUTH_EMULATOR_HOST") and not project.startswith("demo-"):
        raise HTTPException(503, "Auth emulator requires an isolated demo- project.")
    return firebase_admin.initialize_app(options={"projectId": project}, name="rooms")


@lru_cache
def database():
    # version-2 branch: never the evaluation instance's (default) database.
    return firestore.client(app=firebase_app(), database_id=FIRESTORE_DATABASE)


def identity(authorization: Annotated[str | None, Header()] = None) -> str:
    if not authorization or not authorization.startswith("Bearer "):
        raise HTTPException(401, "Sign in first.")
    try:
        return auth.verify_id_token(
            authorization[7:], app=firebase_app(), check_revoked=True
        )["uid"]
    except HTTPException:
        raise
    except (ValueError, auth.InvalidIdTokenError, auth.UserNotFoundError):
        raise HTTPException(401, "Session invalid. Sign in again.") from None
    except Exception:  # noqa: BLE001 - redact provider errors at API boundary
        raise HTTPException(503, "Identity verification unavailable.") from None


User = Annotated[str, Depends(identity)]


class Named(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    name: str = Field(min_length=1, max_length=35)


class JoinRoom(Named):
    invite: str = Field(default="", max_length=128)


class Consent(BaseModel):
    model_config = ConfigDict(extra="forbid")
    consent: bool


class VoiceRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")


class PipSwitch(BaseModel):
    model_config = ConfigDict(extra="forbid")
    on: bool
    # conversational: Pip decides when to speak; asked: only after "Hey Pip"
    mode: Literal["conversational", "asked"] | None = None


class Meta(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    title: str = Field(min_length=1, max_length=60)
    agenda: str = Field(default="", max_length=600)


class SuggestionReply(BaseModel):
    model_config = ConfigDict(extra="forbid")
    accept: bool


SUGGESTION_TTL = 600  # seconds a "Pip heard…" suggestion stays offered


@router.post("/rooms/{room_id}/voice")
def voice_token(room_id: str, body: VoiceRequest, uid: User, response: Response):
    get_room(room_id, uid)  # Firebase UID and active membership, never caller identity.
    try:
        settings = livekit_settings()
    except ConfigurationError as exc:
        raise HTTPException(503, str(exc)) from None
    token = (
        livekit_api.AccessToken(settings.api_key, settings.api_secret)
        .with_identity(uid)
        .with_ttl(timedelta(minutes=5))
        .with_grants(
            livekit_api.VideoGrants(
                room_join=True,
                room=f"samepage:{room_id}",
                can_publish=True,
                can_subscribe=True,
                can_publish_data=True,  # Required for authenticated LiveKit RPC controls.
                can_publish_sources=["microphone"],
                can_update_own_metadata=False,
            )
        )
        .to_jwt()
    )
    response.headers["Cache-Control"] = "no-store"
    return {"url": settings.url, "token": token}


def member(uid, name, role="member"):
    return {
        "id": uid,
        "name": name,
        "role": role,
        "consent": False,
        "active": True,
        "last_seen": time.time(),
    }


def public(room_id, data, viewer=None):
    now = time.time()
    return {
        "id": room_id,
        "template": data["template"],
        "revision": data["revision"],
        "owner": data["owner"],
        "title": data.get("title", "Travel room"),
        "agenda": data.get("agenda", ""),
        "pip": data.get("pip", {"on": False}),
        "notes": {"summary": "", "epoch": 0} | data.get("notes", {}),
        # A suggestion comes from one person's own words: only they see and answer it.
        "suggestions": [
            x
            for x in data.get("suggestions", [])
            if x["uid"] == viewer and now - x["at"] < SUGGESTION_TTL
        ],
        "board": board_snapshot(data.get("board")),
        "canvas": canvas.snapshot(data.get("canvas")),
        "plan": planning.snapshot(data.get("plan")),
        "enquiries": enquiry.snapshot(data),
        # Unattributed counts only; private notes (data["private"]) never leave here.
        "private_checkins": private.group_view(data),
        "members": [
            {
                **{k: v for k, v in m.items() if k != "last_seen"},
                "online": m["active"] and time.time() - m["last_seen"] < 45,
            }
            for m in data["members"].values()
        ],
    }


def ref(room_id):
    if not room_id or len(room_id) > 100 or "/" in room_id:
        raise HTTPException(404, "Room unavailable.")
    return database().collection("rooms").document(room_id)


def require_member(data, uid):
    if not data or uid not in data["members"] or not data["members"][uid]["active"]:
        raise HTTPException(403, "Join this room with an invitation first.")


def change(
    transaction,
    document,
    uid,
    action,
    body=None,
    *,
    turn_id=None,
    turn_active=None,
    calendar=None,
    draft=None,
):
    data = document.get(transaction=transaction, timeout=10).to_dict()
    if not data:
        raise HTTPException(404, "Room unavailable.")
    if action == "join":
        if uid not in data["members"]:
            digest = hashlib.sha256(body.invite.encode()).hexdigest()
            if not secrets.compare_digest(digest, data["invite_hash"]):
                raise HTTPException(403, "Invalid invitation.")
            if len(data["members"]) >= 12:
                raise HTTPException(409, "This demo supports 12 members per room.")
            data["members"][uid] = member(uid, body.name)
        data["members"][uid].update(name=body.name, active=True, last_seen=time.time())
    else:
        require_member(data, uid)
        if action == "leave":
            data["members"][uid].update(active=False, consent=False)
        elif action == "consent":
            data["members"][uid]["consent"] = body.consent
        elif action in {"pip", "meta"}:
            if data["owner"] != uid:
                raise HTTPException(403, "Only the host can change this.")
            if action == "pip":
                mode = body.mode or data.get("pip", {}).get("mode", "conversational")
                data["pip"] = {
                    "on": body.on,
                    "by": uid,
                    "at": time.time(),
                    "mode": mode,
                }
            else:
                data.update(title=body.title, agenda=body.agenda)
        elif action == "suggestion":
            offered = data.get("suggestions", [])
            found = next(
                (x for x in offered if x["id"] == body.id and x["uid"] == uid), None
            )
            if not found or time.time() - found["at"] >= SUGGESTION_TTL:
                raise HTTPException(404, "That suggestion has expired.")
            data["suggestions"] = [x for x in offered if x is not found]
            if body.accept:
                budget = planning.confirmed_budget(data)
                apply_board(data, uid, suggested_action(found))
                planning.sync_intent(data, budget)
        elif action == "presence":
            data["members"][uid]["last_seen"] = time.time()
        elif action == "board":
            if turn_id and not data.get("pip", {}).get("on"):
                raise HTTPException(403, "Pip is off in this room.")
            budget = planning.confirmed_budget(data)
            apply_board(data, uid, body, turn_id=turn_id, turn_active=turn_active)
            planning.sync_intent(data, budget)
        elif action == "canvas":
            canvas.apply(data, uid, body)
        elif action in {"plan", "enquiry"}:
            if turn_id and (
                not data["members"][uid]["consent"]
                or not data.get("pip", {}).get("on")
                or not turn_active()
            ):
                raise HTTPException(403, "AI turn is no longer authorized.")
            if action == "plan":
                planning.apply(data, uid, body, calendar)
            else:
                enquiry.apply(data, uid, body, draft)
    data["revision"] += 1
    transaction.set(document, data)
    return public(document.id, data, uid)


def suggested_action(suggestion: dict):
    if suggestion["kind"] == "preference":
        return SetPreference(destination=suggestion["destination"])
    return SuggestBudget(budget_per_person_inr=suggestion["budget_per_person_inr"])


def transact(fn, room_id, *args, **kwargs):
    try:
        return firestore.transactional(fn)(
            database().transaction(max_attempts=3), ref(room_id), *args, **kwargs
        )
    except GoogleAPICallError:
        raise HTTPException(503, "Room storage unavailable. Retry shortly.") from None


def mutate(room_id, uid, action, body=None, **turn):
    """Member write; voice tools pass turn_id/turn_active for consent checks.
    Free text bound for shared room state is screened first (browser and voice)."""
    text = [getattr(body, f, None) for f in ("destination", "title", "agenda", "label")]
    if action in {"board", "meta", "canvas"} and any(text):
        token = usage.ROOM.set(
            room_id
        )  # API requests have no room context of their own
        try:
            integrations.screen_or_raise(" ".join(t for t in text if t))
        finally:
            usage.ROOM.reset(token)
            usage.flush(room_id)
    return transact(change, room_id, uid, action, body, **turn)


def system_change(transaction, document, fn):
    data = document.get(transaction=transaction, timeout=10).to_dict()
    if not data:
        raise HTTPException(404, "Room unavailable.")
    result = fn(data)
    data["revision"] += 1
    transaction.set(document, data)
    return result


def system_mutate(room_id: str, fn: Callable[[dict], object]):
    """Server-originated room write (research runner); no member identity."""
    return transact(system_change, room_id, fn)


def schedule_research(room_id: str, room: dict) -> None:
    job = room["plan"]["active_job"]
    if job and job["status"] == "queued":
        # Duplicate submissions are harmless: only one claim can move it to running.
        planning.RUNNER.submit(
            planning.run, room_id, job["id"], system_mutate, planning.research_delay()
        )


@router.post("/rooms", status_code=201)
def create_room(body: Named, uid: User):
    invite = secrets.token_urlsafe(32)
    document = database().collection("rooms").document()
    data = {
        "owner": uid,
        "template": "travel",
        "revision": 1,
        "invite_hash": hashlib.sha256(invite.encode()).hexdigest(),
        "members": {uid: member(uid, body.name, "owner")},
        "title": "Travel room",
        "agenda": "",
        "pip": {"on": False},
    }
    try:
        document.create(data, timeout=10)
    except GoogleAPICallError:
        raise HTTPException(503, "Room storage unavailable.") from None
    return {"room": public(document.id, data, uid), "invite": invite}


@router.get("/rooms/{room_id}")
def get_room(room_id: str, uid: User):
    try:
        data = ref(room_id).get(timeout=10).to_dict()
    except GoogleAPICallError:
        raise HTTPException(503, "Room storage unavailable.") from None
    require_member(data, uid)
    return public(room_id, data, uid)


@router.post("/rooms/{room_id}/join")
def join_room(room_id: str, body: JoinRoom, uid: User):
    return mutate(room_id, uid, "join", body)


@router.post("/rooms/{room_id}/leave")
def leave_room(room_id: str, uid: User):
    return mutate(room_id, uid, "leave")


@router.post("/rooms/{room_id}/consent")
def consent(room_id: str, body: Consent, uid: User):
    return mutate(room_id, uid, "consent", body)


@router.post("/rooms/{room_id}/meta")
def edit_meta(room_id: str, body: Meta, uid: User):
    get_room(room_id, uid)  # non-members never reach the scanner
    return mutate(room_id, uid, "meta", body)


@router.post("/rooms/{room_id}/suggestions/{suggestion_id}")
def answer_suggestion(
    room_id: str, suggestion_id: str, body: SuggestionReply, uid: User
):
    reply = SimpleNamespace(id=suggestion_id, accept=body.accept)
    return mutate(room_id, uid, "suggestion", reply)


@router.post("/rooms/{room_id}/board")
def edit_board(room_id: str, body: BoardAction, uid: User):
    get_room(room_id, uid)  # non-members never reach the scanner
    return mutate(room_id, uid, "board", body)


@router.post("/rooms/{room_id}/canvas")
def edit_canvas(room_id: str, body: canvas.CanvasAction, uid: User):
    get_room(room_id, uid)  # non-members never reach the scanner
    return mutate(room_id, uid, "canvas", body)


def schedule_action(room_id: str, room: dict) -> None:
    action = room["plan"]["action"]
    if action and action["state"] == "queued":
        # Duplicate submissions are harmless: only one claim can move it to executing.
        planning.RUNNER.submit(planning.execute, room_id, action["id"], system_mutate)


@router.post("/rooms/{room_id}/plan")
def edit_plan(room_id: str, body: planning.PlanAction, uid: User):
    calendar = None
    if isinstance(body, planning.PrepareAction):
        get_room(room_id, uid)  # members only reach the calendar check
        calendar = integrations.describe_calendar()
    room = mutate(room_id, uid, "plan", body, calendar=calendar)
    schedule_research(room_id, room)
    schedule_action(room_id, room)
    return room


def act_enquiry(room_id: str, uid: str, body, **turn):
    """Browser and voice path: screening and drafting run before the transaction,
    which re-checks everything; queued sends and reply checks go to the runner."""
    try:
        data = ref(room_id).get(timeout=10).to_dict()
    except GoogleAPICallError:
        raise HTTPException(503, "Room storage unavailable.") from None
    require_member(data, uid)
    if isinstance(body, enquiry.SendEnquiry) and not integrations.email_enabled():
        raise HTTPException(503, "Email sending is not configured.")
    token = usage.ROOM.set(room_id)
    try:
        draft = enquiry.prepare(data, uid, body)
    finally:
        usage.ROOM.reset(token)
        usage.flush(room_id)
    room = transact(change, room_id, uid, "enquiry", body, draft=draft, **turn)
    enquiry.schedule(room_id, room, system_mutate)
    return room


@router.post("/rooms/{room_id}/enquiries")
def edit_enquiries(room_id: str, body: enquiry.EnquiryAction, uid: User):
    return act_enquiry(room_id, uid, body)


@router.get("/rooms/{room_id}/events")
def events(room_id: str, uid: User):
    get_room(room_id, uid)  # authorize before opening stream

    import transcript  # imports this module

    async def stream():
        # Short streams force fresh token verification on reconnect. Each stream
        # starts with an authoritative snapshot; no in-memory event history.
        # New transcript lines follow each snapshot (a query, not a re-read).
        seen = time.time() - 600
        try:
            for tick in range(20):
                if tick % 5 == 0:
                    snapshot = await run_in_threadpool(mutate, room_id, uid, "presence")
                else:
                    snapshot = await run_in_threadpool(get_room, room_id, uid)
                yield "data: " + json.dumps(snapshot) + "\n\n"
                lines = await run_in_threadpool(transcript.since, room_id, seen)
                if lines:
                    seen = lines[-1]["at"]
                    yield "event: lines\ndata: " + json.dumps(lines) + "\n\n"
                await asyncio.sleep(3)
        except HTTPException:
            yield "event: unavailable\ndata: {}\n\n"

    return StreamingResponse(
        stream(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-store", "X-Accel-Buffering": "no"},
    )
