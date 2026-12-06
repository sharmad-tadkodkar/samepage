"""Authorized agent dispatch and a Firestore lease for one worker per room."""

import asyncio
import time

from fastapi import APIRouter, HTTPException
from firebase_admin import firestore
from livekit import api
from starlette.concurrency import run_in_threadpool

import room_api
from config import ConfigurationError, livekit_settings

AGENT_NAME = "samepage-facilitator"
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


@router.post("/rooms/{room_id}/agent")
async def start_agent(room_id: str, body: room_api.VoiceRequest, uid: room_api.User):
    await run_in_threadpool(authorize, room_id, uid, consent=True)
    try:
        settings = livekit_settings()
        async with asyncio.timeout(12):
            async with api.LiveKitAPI(
                settings.url, settings.api_key, settings.api_secret
            ) as lk:
                room = f"samepage:{room_id}"
                dispatches = await lk.agent_dispatch.list_dispatch(room)
                for dispatch in dispatches:
                    if dispatch.agent_name == AGENT_NAME and (
                        not dispatch.state.jobs
                        or any(not j.state.ended_at for j in dispatch.state.jobs)
                    ):
                        return {"status": "requested"}
                await lk.agent_dispatch.create_dispatch(
                    api.CreateAgentDispatchRequest(room=room, agent_name=AGENT_NAME)
                )
        return {"status": "requested"}
    except ConfigurationError as exc:
        raise HTTPException(503, str(exc)) from None
    except Exception:  # noqa: BLE001 - redact provider errors at API boundary
        raise HTTPException(
            503, "AI worker unavailable. Human voice remains available."
        ) from None
