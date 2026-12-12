"""Meeting notes: per-person transcript lines, Pip's answers and summaries.

Firestore rooms/{id}/lines and rooms/{id}/summaries. Every document carries
expire_at for the 30-day TTL policy. Only active members read notes; the host
deletes everything and each member can delete their own lines.
"""

import time
from datetime import UTC, datetime, timedelta
from typing import Annotated

from fastapi import APIRouter, HTTPException, Query
from google.api_core.exceptions import GoogleAPICallError
from google.cloud.firestore_v1.base_query import FieldFilter

import room_api
import usage

RETENTION = timedelta(days=30)
router = APIRouter(prefix="/api/v1")


def lines(room_id: str):
    return room_api.ref(room_id).collection("lines")


def summaries(room_id: str):
    return room_api.ref(room_id).collection("summaries")


def expiry() -> datetime:
    return datetime.now(UTC) + RETENTION


def plain(doc) -> dict:
    return {k: v for k, v in doc.to_dict().items() if k != "expire_at"} | {"id": doc.id}


def add_line(room_id: str, line: dict) -> dict:
    """Worker write. line: uid, name, kind ("speech" | "pip"), text, start, end, …"""
    doc = lines(room_id).document()
    saved = line | {"at": time.time()}
    doc.set(saved | {"expire_at": expiry()}, timeout=10)
    return saved | {"id": doc.id}


def since(room_id: str, at: float, limit: int = 50) -> list[dict]:
    query = (
        lines(room_id)
        .where(filter=FieldFilter("at", ">", at))
        .order_by("at")
        .limit(limit)
    )
    return [plain(d) for d in query.stream(timeout=10)]


def delete_all(query) -> list[dict]:
    removed = []
    while docs := list(query.limit(300).stream(timeout=20)):
        batch = room_api.database().batch()
        for doc in docs:
            batch.delete(doc.reference)
            removed.append(plain(doc))
        batch.commit(timeout=20)
    return removed


def host_only(room_id: str, uid: str) -> dict:
    room = room_api.get_room(room_id, uid)
    if room["owner"] != uid:
        raise HTTPException(403, "Only the host can do this.")
    return room


@router.get("/rooms/{room_id}/notes")
def read_notes(
    room_id: str,
    uid: room_api.User,
    before: float | None = None,
    limit: Annotated[int, Query(ge=1, le=200)] = 100,
):
    room = room_api.get_room(room_id, uid)
    try:
        query = lines(room_id).order_by("at", direction="DESCENDING").limit(limit)
        if before is not None:
            query = query.where(filter=FieldFilter("at", "<", before))
        found = [plain(d) for d in query.stream(timeout=10)][::-1]
        parts = [
            plain(d) for d in summaries(room_id).order_by("start").stream(timeout=10)
        ]
        totals = {}
        if room["owner"] == uid:
            totals = (usage.usage_ref(room_id).get(timeout=10).to_dict() or {}).get(
                "totals", {}
            )
    except GoogleAPICallError:
        raise HTTPException(503, "Notes unavailable. Retry shortly.") from None
    return {
        "lines": found,
        "summaries": parts,
        "usage": usage.report(totals) if room["owner"] == uid else None,
    }


@router.delete("/rooms/{room_id}/notes")
def delete_notes(room_id: str, uid: room_api.User):
    host_only(room_id, uid)
    delete_all(lines(room_id))
    delete_all(summaries(room_id))
    return room_api.system_mutate(room_id, lambda d: forget(d, everything=True))


@router.delete("/rooms/{room_id}/notes/mine")
def delete_my_lines(room_id: str, uid: room_api.User):
    room_api.get_room(room_id, uid)
    mine = delete_all(lines(room_id).where(filter=FieldFilter("uid", "==", uid)))
    ids = {line["id"] for line in mine}
    # Pip's answers to my questions, or quoting my lines, go too.
    answers = [
        d
        for d in lines(room_id)
        .where(filter=FieldFilter("kind", "==", "pip"))
        .stream(timeout=10)
        if (a := d.to_dict()).get("asker") == uid or ids & set(a.get("cites") or [])
    ]
    for doc in answers:
        doc.reference.delete(timeout=10)
    # Summaries that covered my lines are rebuilt by the worker from what remains.
    times = [line["at"] for line in mine]
    for doc in summaries(room_id).stream(timeout=10):
        if any((p := doc.to_dict())["start"] <= t <= p["end"] for t in times):
            doc.reference.update({"stale": True}, timeout=10)
    return room_api.system_mutate(room_id, lambda d: forget(d, uid=uid))


def forget(data: dict, *, everything=False, uid=None) -> dict:
    """Room-document side of a deletion. Bumping epoch tells the worker to drop
    what it holds in memory and reload from Firestore."""
    notes = {"summary": "", "epoch": 0} | data.get("notes", {})
    notes["epoch"] += 1
    if everything:
        notes.update(summary="", stale=False)
        data["suggestions"] = []
    else:
        notes["stale"] = True  # merged summary is rebuilt without the deleted lines
        data["suggestions"] = [
            x for x in data.get("suggestions", []) if x["uid"] != uid
        ]
    data["notes"] = notes
    return {"epoch": notes["epoch"]}
