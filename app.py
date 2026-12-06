from __future__ import annotations

import asyncio
from dataclasses import dataclass, field
from datetime import timedelta
from pathlib import Path
from secrets import token_urlsafe
from uuid import uuid4

from fastapi import FastAPI, Header, HTTPException, WebSocket, WebSocketDisconnect
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from agent_control import router as agent_router
from config import ConfigurationError, livekit_settings
from room_api import router as room_router

app = FastAPI(title="SamePage starter")
app.include_router(room_router)
app.include_router(agent_router)
rooms: dict[str, Room] = {}


class Join(BaseModel):
    name: str = Field(min_length=1, max_length=35, pattern=r"\S")


class Proposal(BaseModel):
    venue: str = Field(min_length=1, max_length=60, pattern=r"\S")
    budget: int = Field(gt=0, le=100_000_000)
    covered: bool
    version: int = Field(ge=0)


class Approval(BaseModel):
    version: int = Field(ge=1)


@dataclass
class Room:
    code: str
    people: dict[str, tuple[str, str]] = field(default_factory=dict)
    version: int = 0
    revision: int = 0
    proposal: dict | None = None
    approvals: set[str] = field(default_factory=set)
    listeners: set[asyncio.Queue] = field(default_factory=set)

    def snapshot(self) -> dict:
        return {
            "code": self.code,
            "people": [{"id": pid, "name": name} for pid, name in self.people.values()],
            "version": self.version,
            "revision": self.revision,
            "proposal": self.proposal,
            "approvals": sorted(self.approvals),
            "confirmed": self.proposal is not None
            and len(self.people) == 2
            and len(self.approvals) == 2,
        }

    def broadcast(self) -> dict:
        self.revision += 1
        state = self.snapshot()
        for queue in self.listeners:
            if queue.full():
                queue.get_nowait()
            queue.put_nowait(state)
        return state


def get_room(code: str) -> Room:
    if code not in rooms:
        raise HTTPException(404, "Room not found. Create a new demo room.")
    return rooms[code]


def participant(room: Room, token: str | None) -> str:
    if not isinstance(token, str) or token not in room.people:
        raise HTTPException(401, "Join this room first.")
    return room.people[token][0]


def livekit_config() -> tuple[str, str, str] | None:
    try:
        settings = livekit_settings()
    except ConfigurationError:
        return None
    return settings.url, settings.api_key, settings.api_secret


@app.get("/health")
async def health() -> dict[str, str]:
    """Local process health only; does not claim provider readiness."""
    return {"status": "ok"}


@app.post("/api/rooms", status_code=201)
async def create():
    code = token_urlsafe(12)
    rooms[code] = Room(code)
    return {"code": code}


@app.post("/api/rooms/{code}/join")
async def join(code: str, body: Join, authorization: str | None = Header(default=None)):
    room = get_room(code)
    if authorization in room.people:
        pid = participant(room, authorization)
        return {
            "id": pid,
            "session": authorization,
            "state": room.snapshot(),
            "voice": bool(livekit_config()),
        }
    if len(room.people) >= 2:
        raise HTTPException(409, "This demo room already has two participants.")
    pid, token = uuid4().hex, token_urlsafe(32)
    room.people[token] = (pid, body.name.strip())
    return {
        "id": pid,
        "session": token,
        "state": room.broadcast(),
        "voice": bool(livekit_config()),
    }


@app.post("/api/rooms/{code}/proposal")
async def propose(
    code: str, body: Proposal, authorization: str | None = Header(default=None)
):
    room = get_room(code)
    pid = participant(room, authorization)
    if body.version != room.version:
        raise HTTPException(
            409, "The proposal changed. Check the new version before resubmitting."
        )
    room.version += 1
    room.proposal = {
        **body.model_dump(exclude={"version"}),
        "venue": body.venue.strip(),
        "by": pid,
    }
    room.approvals.clear()
    return room.broadcast()


@app.post("/api/rooms/{code}/approve")
async def approve(
    code: str, body: Approval, authorization: str | None = Header(default=None)
):
    room = get_room(code)
    pid = participant(room, authorization)
    if room.proposal is None or body.version != room.version:
        raise HTTPException(
            409, "That version is no longer current. Review the revised proposal."
        )
    room.approvals.add(pid)
    return room.broadcast()


@app.post("/api/rooms/{code}/voice")
async def voice(code: str, authorization: str | None = Header(default=None)):
    room = get_room(code)
    pid = participant(room, authorization)
    try:
        settings = livekit_settings()
    except ConfigurationError as exc:
        raise HTTPException(503, str(exc)) from None
    from livekit import api

    url, key, secret = settings.url, settings.api_key, settings.api_secret
    token = (
        api.AccessToken(key, secret)
        .with_identity(pid)
        .with_ttl(timedelta(minutes=5))
        .with_grants(
            api.VideoGrants(
                room_join=True,
                room=code,
                can_publish=True,
                can_subscribe=True,
                can_publish_data=False,
                can_publish_sources=["microphone"],
            )
        )
        .to_jwt()
    )
    return {"url": url, "token": token}


@app.websocket("/api/rooms/{code}/state")
async def state(ws: WebSocket, code: str):
    await ws.accept()
    queue: asyncio.Queue = asyncio.Queue(maxsize=1)
    room: Room | None = None
    send = receive = None
    try:
        auth = await asyncio.wait_for(ws.receive_json(), timeout=5)
        room = get_room(code)
        participant(room, auth.get("session") if isinstance(auth, dict) else None)
        room.listeners.add(queue)
        await ws.send_json(room.snapshot())
        while True:
            send = asyncio.create_task(queue.get())
            receive = asyncio.create_task(ws.receive())
            done, pending = await asyncio.wait(
                (send, receive), return_when=asyncio.FIRST_COMPLETED
            )
            for task in pending:
                task.cancel()
            await asyncio.gather(*pending, return_exceptions=True)
            if receive in done and receive.result()["type"] == "websocket.disconnect":
                break
            if send in done:
                await ws.send_json(send.result())
    except (TimeoutError, HTTPException, ValueError):
        await ws.close(code=1008)
    except (WebSocketDisconnect, asyncio.CancelledError):
        # Connection teardown/server shutdown is normal; still release listeners
        # and child tasks below. No more work is performed after cancellation.
        pass
    finally:
        if room is not None:
            room.listeners.discard(queue)
        for task in (send, receive):
            if task is not None and not task.done():
                task.cancel()


app.mount(
    "/", StaticFiles(directory=Path(__file__).parent / "web", html=True), name="web"
)
