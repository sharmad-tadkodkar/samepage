"""Conversational Pip: after each pause in the talk, one fast model call decides
whether Pip should reply (someone is talking to it), join in with a useful point,
or stay quiet. Code owns the timing: wait for a pause, never decide mid-sentence,
at most one unprompted point every two minutes, and stop when people talk over Pip.
"Hey Pip" and "Pip, stop" stay as the fast path in voice_agent.on_line."""

import asyncio
import json
import time
from collections.abc import Awaitable, Callable
from typing import Literal

from pydantic import BaseModel, ValidationError

import integrations
from memory import DATA_RULE, clock

PAUSE = 1.0  # seconds of quiet after a final line before deciding
TIMEOUT = 2.5  # a slow decision is a missed moment: stay quiet
CHIME_GAP = 120  # seconds between unprompted points
FOLLOW_ON = 20  # after Pip speaks, short replies ("yes, the cheaper one") still count
SHORT = 3  # words; shorter lines alone ("okay", "yeah") never trigger a decision
YIELD = 4  # words of someone's interim speech that stop Pip talking
SHOWN = 8  # recent lines the decider sees


class Decision(BaseModel):
    act: Literal["answer", "chime", "none"] = "none"
    line: int | None = None  # label number of the line Pip answers


SYSTEM = (
    "You decide whether Pip, the AI participant in a group travel-planning voice call, "
    "should speak now. Lines are labelled [D1], [D2]... oldest first; lines marked "
    "'new' arrived since you last decided. Reply 'answer' with that line's number when a "
    "new line is said to Pip: it uses Pip's name anywhere, or it follows up on what Pip "
    "just said, or it is a question nobody else in the call could answer. Reply 'chime' "
    "only when Pip can clearly help unasked: someone states a wrong fact or a date that "
    "has passed, a factual question to the group goes unanswered, or the group just "
    "settled something worth noting. People talking to each other is 'none'. When "
    "unsure, 'none'. " + DATA_RULE
)


def decide(
    lines: list[dict], new: int, agenda: str, since_pip: float | None
) -> Decision:
    """Blocking model call. lines: recent lines, the last `new` of them unseen."""
    shown = lines[-SHOWN:]
    text = "\n".join(
        f"[D{n + 1}{' new' if n >= len(shown) - new else ''} {clock(x['at'])}] "
        f"{'Pip' if x['kind'] == 'pip' else x['name']}: {x['text']}"
        for n, x in enumerate(shown)
    )
    when = "never" if since_pip is None else f"{round(since_pip)} seconds ago"
    prompt = (
        f"{integrations.today()}\nAgenda: {agenda or '(none)'}\n"
        f"Pip last spoke: {when}.\n\nLines:\n{text}"
    )
    raw = integrations.gemini_text("turns", prompt, system=SYSTEM, schema=Decision)
    try:
        return Decision.model_validate(json.loads(raw or "{}"))
    except (ValueError, ValidationError):
        return Decision()


class Turns:
    """Timing around decide(). Every hook runs on the worker's event loop."""

    def __init__(
        self,
        decide: Callable[[list[dict], int], Awaitable[Decision]],
        pip,
        mode: Callable[[], str],
        recent: Callable[[], list[dict]],
        now: Callable[[], float] = time.monotonic,
    ):
        self.decide, self.pip, self.mode, self.recent, self.now = (
            decide,
            pip,
            mode,
            recent,
            now,
        )
        self.waiting: list[dict] = []  # lines since the last decision
        self.timer: asyncio.Task | None = None
        self.voice_at = float("-inf")  # last interim speech from anyone
        self.chimed_at = float("-inf")
        self.counts = {"decisions": 0, "addressed": 0, "chimes": 0}

    def quiet_for(self) -> float:
        return self.now() - self.voice_at

    def line(self, line: dict) -> None:
        """A final line from a heard person that did not say "Hey Pip"."""
        if self.mode() != "conversational":
            return
        lately = self.now() - self.pip.spoke_at < FOLLOW_ON
        if len(line["text"].split()) < SHORT and not lately:
            return
        self.waiting.append(line)
        self.restart()

    def interim(self, text: str) -> None:
        """Someone is mid-sentence: hold any decision, and let them talk over Pip."""
        self.voice_at = self.now()
        if self.pip.talking() and len(text.split()) >= YIELD:
            self.pip.hush()
        if self.timer and not self.timer.done():
            self.restart()

    def restart(self) -> None:
        if self.timer:
            self.timer.cancel()
        self.timer = asyncio.create_task(self.settle())

    async def settle(self) -> None:
        await asyncio.sleep(PAUSE)
        lines, self.waiting = self.waiting, []
        if not lines or self.pip.busy():
            return  # Pip is already answering; these lines are in its context
        recent = self.recent()
        try:
            decision = await asyncio.wait_for(self.decide(recent, len(lines)), TIMEOUT)
        except asyncio.CancelledError:
            self.waiting = lines + self.waiting  # someone spoke: decide again later
            raise
        except Exception:  # noqa: BLE001 - timeout or model error: stay quiet
            return
        self.counts["decisions"] += 1
        if decision.act == "none" and any(
            integrations.past_dates(x["text"]) for x in lines
        ):
            decision = Decision(act="chime")  # the model missed past dates in eval runs
        shown = recent[-SHOWN:]
        if decision.act == "answer":
            n = (decision.line or len(shown)) - 1
            target = shown[n] if 0 <= n < len(shown) else lines[-1]
            if target.get("kind") == "pip":
                target = lines[-1]
            self.counts["addressed"] += 1
            self.pip.ask(target["uid"], target["name"], target["text"])
        elif decision.act == "chime" and self.now() - self.chimed_at >= CHIME_GAP:
            self.chimed_at = self.now()
            self.counts["chimes"] += 1
            self.pip.chime()
