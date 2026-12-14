"""Authorized agent dispatch and a Firestore lease for one worker per room."""

import asyncio
import time

from fastapi import APIRouter, HTTPException
from firebase_admin import firestore
from livekit import api
from starlette.concurrency import run_in_threadpool

import room_api
from config import ConfigurationError, livekit_settings

AGENT_NAME = "samepage-facilitator-v2"  # distinct from the evaluation worker on the shared LiveKit project
AGENT_ID = "samepage-ai"
router = APIRouter(prefix="/api/v1")


def authorize(room_id: str, uid: str, *, consent: bool = False):
    snapshot = room_api.get_room(room_id, uid)
    member = next(m for m in snapshot["members"] if m["id"] == uid)
    if consent and not member["consent"]:
        raise HTTPException(403, "Enable your AI listening consent first.")
    return member


def lease(room_id: str, owner: str, *, release: bool = False) -> bool:
    @firestore.transactional
    def update(transaction):
        document = room_api.ref(room_id)
        data = document.get(transaction=transaction, timeout=5).to_dict()
        if not data:
            return False
        current = data.get("agent_lease", {})
        if current.get("owner") != owner and current.get("until", 0) > time.time():
            return False
        if release and current.get("owner") != owner:
            return False
        transaction.update(
            document,
            {
                "agent_lease": {
                    "owner": owner,
                    "until": 0 if release else time.time() + 20,
                }
            },
        )
        return True

    return update(room_api.database().transaction(max_attempts=3))


async def ensure_agent(room_id: str) -> None:
    """Dispatch Pip to the room unless a job is running or about to start."""
    settings = livekit_settings()
    async with asyncio.timeout(12):
        async with api.LiveKitAPI(
            settings.url, settings.api_key, settings.api_secret
        ) as lk:
            room = f"samepage:{room_id}"
            for dispatch in await lk.agent_dispatch.list_dispatch(room):
                if dispatch.agent_name != AGENT_NAME:
                    continue
                if any(not j.state.ended_at for j in dispatch.state.jobs):
                    return
                if not dispatch.state.jobs:
                    # A job-less dispatch is pending only briefly; a stale one
                    # (no worker took it) would block every later start.
                    age = time.time() - dispatch.state.created_at / 1e9
                    if age < 10:
                        return
                    await lk.agent_dispatch.delete_dispatch(dispatch.id, room)
            await lk.agent_dispatch.create_dispatch(
                api.CreateAgentDispatchRequest(room=room, agent_name=AGENT_NAME)
            )


async def dispatch(room_id: str) -> str:
    try:
        await ensure_agent(room_id)
        return "requested"
    except ConfigurationError as exc:
        raise HTTPException(503, str(exc)) from None
    except Exception:  # noqa: BLE001 - redact provider errors at API boundary
        raise HTTPException(
            503, "Pip is unavailable right now. Human voice still works."
        ) from None


@router.post("/rooms/{room_id}/agent")
async def start_agent(room_id: str, body: room_api.VoiceRequest, uid: room_api.User):
    """Bring Pip into the call. Any member may ask while the host has Pip on
    (e.g. after Pip left an empty call); what Pip hears is still per-person consent."""
    room = await run_in_threadpool(room_api.get_room, room_id, uid)
    if not room["pip"].get("on"):
        raise HTTPException(409, "The host has Pip turned off.")
    return {"status": await dispatch(room_id)}


@router.post("/rooms/{room_id}/pip")
async def switch_pip(room_id: str, body: room_api.PipSwitch, uid: room_api.User):
    """Host only: turn Pip on or off for the room. Off makes the worker leave.
    No dispatch here: the LiveKit room exists only once someone is in voice,
    and the browsers in voice call /agent while Pip is on but absent."""
    return {"room": await run_in_threadpool(room_api.mutate, room_id, uid, "pip", body)}
