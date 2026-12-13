"""Usage metering: quantities per room, priced from a sourced table.

Quantities are exact counts reported by providers (STT seconds, tokens, TTS
characters, screening calls) or measured by the worker (voice minutes). Prices come
only from PRICES_JSON, each with a source URL and check date; a unit without a price
is reported as unpriced, never as zero. No speech content is recorded here.
"""

import json
import logging
import os
import threading
from collections import defaultdict
from contextvars import ContextVar

import telemetry

log = logging.getLogger("samepage.usage")
ROOM: ContextVar[str | None] = ContextVar("usage_room", default=None)
_pending: dict[str, dict[str, float]] = defaultdict(lambda: defaultdict(float))
_lock = threading.Lock()


def record(key: str, quantity: float, room_id: str | None = None) -> None:
    """Add usage, e.g. record("stt.seconds", 4.2). Flushed to Firestore by flush()."""
    room_id = room_id or ROOM.get()
    if not room_id or quantity <= 0:
        return
    with _lock:
        _pending[room_id][key] += quantity


def flush(room_id: str | None = None) -> None:
    """Write pending totals as atomic increments to rooms/{id}/meta/usage."""
    from firebase_admin import firestore


    with _lock:
        rooms = [room_id] if room_id else list(_pending)
        batches = {r: dict(_pending.pop(r)) for r in rooms if r in _pending}
    for room, totals in batches.items():
        telemetry.event(
            log,
            "usage",
            samepage_room=room,  # LiveKit's job log context owns "room_id" in the worker
            **{k.replace(".", "_"): round(v, 3) for k, v in totals.items()},
        )
        try:
            usage_ref(room).set(
                {"totals": {k: firestore.Increment(v) for k, v in totals.items()}},
                merge=True,
                timeout=10,
            )
        except Exception as exc:  # noqa: BLE001 - metering must never break the room
            log.warning("usage flush failed (%s); re-queued", type(exc).__name__)
            for key, value in totals.items():
                record(key, value, room)


def usage_ref(room_id: str):
    import room_api

    return room_api.ref(room_id).collection("meta").document("usage")


def prices() -> dict:
    """PRICES_JSON: {"stt.seconds": {"usd": 0.000267, "source": "https://…", "checked": "2026-12-12"}}"""
    try:
        table = json.loads(os.getenv("PRICES_JSON", "{}"))
    except ValueError:
        return {}
    return {
        k: v
        for k, v in table.items()
        if isinstance(v, dict)
        and isinstance(v.get("usd"), int | float)
        and v.get("source")
    }


def report(totals: dict[str, float], table: dict | None = None) -> dict:
    """Per-unit lines and a total over priced units; unpriced units are listed."""
    table = prices() if table is None else table
    lines = []
    for key, quantity in sorted(totals.items()):
        price = table.get(key)
        lines.append(
            {
                "unit": key,
                "quantity": round(quantity, 3),
                "usd": round(quantity * price["usd"], 4) if price else None,
                "source": price and price["source"],
                "checked": price and price.get("checked"),
            }
        )
    return {
        "lines": lines,
        "usd": round(sum(line["usd"] or 0 for line in lines), 4),
        "unpriced": [line["unit"] for line in lines if line["usd"] is None],
    }


def gemini(source: str, response) -> None:
    """Record token counts from a google-genai response."""
    meta = getattr(response, "usage_metadata", None)
    if meta:
        record(f"gemini.{source}.input_tokens", meta.prompt_token_count or 0)
        record(
            f"gemini.{source}.output_tokens",
            (meta.candidates_token_count or 0) + (meta.thoughts_token_count or 0),
        )
