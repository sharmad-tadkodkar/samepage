"""Private Check-in agent (API). Logic and the group's aggregate view live in
private.py, which room_api imports; this router imports room_api."""

import time
from uuid import uuid4

from fastapi import APIRouter, HTTPException

import integrations
import room_api
import usage
from private import (
    MAX_ITEMS,
    MAX_TURNS,
    ItemReply,
    Message,
    mine,
    screened_turn,
    summarize,
)

router = APIRouter(prefix="/api/v1")


# ---- Transactions -------------------------------------------------------------------


def private_change(transaction, document, uid, fn):
    data = document.get(transaction=transaction, timeout=10).to_dict()
    room_api.require_member(data, uid)
    own = data.setdefault("private", {}).setdefault(uid, {"items": [], "turns": []})
    fn(data, own)
    summarize(data)
    data["revision"] += 1
    transaction.set(document, data)
    return mine(data, uid)


def change(room_id: str, uid: str, fn):
    return room_api.transact(private_change, room_id, uid, fn)


def raw_room(room_id: str, uid: str) -> dict:
    room_api.get_room(room_id, uid)  # membership; private notes never leave here raw
    return room_api.ref(room_id).get(timeout=10).to_dict()


@router.get("/rooms/{room_id}/checkin")
def read(room_id: str, uid: room_api.User):
    return mine(raw_room(room_id, uid), uid)


@router.post("/rooms/{room_id}/checkin/messages")
def message(room_id: str, body: Message, uid: room_api.User):
    data = raw_room(room_id, uid)
    token = usage.ROOM.set(room_id)
    try:
        integrations.screen_or_raise(body.text)
        own = data.get("private", {}).get(uid) or {"turns": []}
        reply, notes = screened_turn(
            data["members"][uid]["name"], own["turns"], body.text
        )
    finally:
        usage.ROOM.reset(token)
        usage.flush(room_id)
    now = time.time()

    def store(data, own):
        own["turns"] = (
            own["turns"]
            + [
                {"role": "user", "text": body.text, "at": now},
                {"role": "model", "text": reply, "at": now},
            ]
        )[-MAX_TURNS:]
        pending = [
            n | {"id": uuid4().hex, "status": "pending", "at": now} for n in notes
        ]
        kept = [i for i in own["items"] if i["status"] != "removed"]
        own["items"] = (kept + pending)[-MAX_ITEMS:]

    return change(room_id, uid, store)


@router.post("/rooms/{room_id}/checkin/items/{item_id}")
def answer_item(room_id: str, item_id: str, body: ItemReply, uid: room_api.User):
    def decide(data, own):
        item = next((i for i in own["items"] if i["id"] == item_id), None)
        if not item or item["status"] == "removed":
            raise HTTPException(404, "That note is no longer here.")
        if not body.save:
            item["status"] = "removed"
            return
        if item["kind"] == "budget_ceiling_inr":  # one ceiling per member: newest wins
            for other in own["items"]:
                if other["kind"] == "budget_ceiling_inr" and other is not item:
                    other["status"] = "removed"
        item.update(status="saved", share=body.share or item["share"])

    return change(room_id, uid, decide)


@router.delete("/rooms/{room_id}/checkin")
def delete_mine(room_id: str, uid: room_api.User):
    def wipe(data, own):
        data["private"].pop(uid, None)

    return change(room_id, uid, wipe)
