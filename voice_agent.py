"""Always-on Pip worker: one job per room while the host has Pip on.

Each opted-in person's microphone gets its own speech-to-text stream, so every line
is attributed by construction. Lines go to Firestore notes, the wake detector
("Hey Pip"), summaries and board suggestions. Consent is re-read every 2 s and
frames fail closed 3 s after the last successful check.
"""

import asyncio
import contextlib
import json
import logging
import re
import time
import traceback
import uuid
from collections import deque

from dotenv import load_dotenv
from fastapi import HTTPException
from livekit import rtc
from livekit.agents import (
    AgentServer,
    AutoSubscribe,
    JobContext,
    JobRequest,
    cli,
    stt,
)
from livekit.plugins import google

import memory
import room_api
import telemetry
import transcript
import turns
import usage
import wake
from agent_control import AGENT_ID, AGENT_NAME, authorize, lease
from config import pip_settings
from pip_agent import Pip
from suggestions import Canvaser, Suggester

load_dotenv(".env")
log = logging.getLogger("samepage.agent")
STANDARD = rtc.ParticipantKind.PARTICIPANT_KIND_STANDARD
FOLLOW_UP = 8  # seconds after a bare "Hey Pip" in which the next line is the question
IDLE_EXIT = 60  # seconds without any human in the call
CANVAS_EVERY = 2  # seconds between canvas sorts while people are talking


def should_transcribe(room: dict | None, uid: str, mic_live: bool) -> bool:
    """Pip on, the person is an active member who opted in, and their mic is live."""
    if not room or not room["pip"].get("on") or not mic_live:
        return False
    member = next((m for m in room["members"] if m["id"] == uid), None)
    return bool(member and member["active"] and member["consent"])


def microphone(participant: rtc.RemoteParticipant):
    return next(
        (
            p
            for p in participant.track_publications.values()
            if p.source == rtc.TrackSource.SOURCE_MICROPHONE
            and p.kind == rtc.TrackKind.KIND_AUDIO
        ),
        None,
    )


def normal(text: str) -> str:
    return re.sub(r"\W+", " ", text).strip().casefold()


def speech_to_text():
    settings = pip_settings()
    return google.STT(
        model=settings.stt_model,
        location=settings.stt_location,
        languages=settings.stt_languages,
        # The plugin ignores extra languages unless detection is on, e.g. en-IN,hi-IN.
        detect_language=len(settings.stt_languages) > 1,
        interim_results=True,
        # With Chirp 3 the plugin delivers no interims (measured), so START_OF_SPEECH is
        # the only start time a line gets (speech_ms and the line's "start").
        enable_voice_activity_events=True,
        keywords=[("Pip", 15.0), ("Hey Pip", 20.0)],
    )


RESTART = 1.0  # seconds before restarting a failed STT stream (doubles, max 30)
CLOSE_WAIT = 3.0  # seconds to wait for one person's streams to close


class Listener:
    """One person's microphone → their own STT stream → lines."""

    def __init__(self, ctl: "Controller", uid: str, track: rtc.Track):
        self.ctl, self.uid = ctl, uid
        self.task = asyncio.create_task(self.run(track))

    async def run(self, track: rtc.Track) -> None:
        audio = rtc.AudioStream(track, sample_rate=16000, num_channels=1)
        # The live STT stream; frames are dropped while it restarts.
        current: list = [None]

        async def pump():
            async for event in audio:
                if current[0] is not None and self.ctl.allowed(self.uid):
                    current[0].push_frame(event.frame)  # fail closed between checks

        pumping = asyncio.create_task(pump())
        delay = RESTART
        try:
            # A failed stream (network, quota) restarts instead of going deaf.
            while True:
                began = time.monotonic()
                current[0] = self.ctl.stt.stream()
                try:
                    await self.transcribe(current[0])
                except Exception as exc:  # noqa: BLE001 - provider details stay out of logs
                    log.warning(
                        "Pip speech-to-text stream failed: %s", type(exc).__name__
                    )
                finally:
                    stream, current[0] = current[0], None
                    with contextlib.suppress(Exception):
                        await stream.aclose()
                delay = RESTART if time.monotonic() - began > 30 else min(delay * 2, 30)
                await asyncio.sleep(delay)
        finally:
            pumping.cancel()
            with contextlib.suppress(Exception):
                await audio.aclose()

    async def transcribe(self, stream) -> None:
        started = None
        async for event in stream:
            kind = event.type
            if (
                kind == stt.SpeechEventType.RECOGNITION_USAGE
                and event.recognition_usage
            ):
                usage.record("stt.seconds", event.recognition_usage.audio_duration)
                continue
            if kind == stt.SpeechEventType.START_OF_SPEECH:
                started = started or time.time()
            if not event.alternatives:
                continue
            text = event.alternatives[0].text.strip()
            if kind == stt.SpeechEventType.INTERIM_TRANSCRIPT:
                started = started or time.time()
                if self.ctl.turns:
                    self.ctl.turns.interim(text)
                if wake.addressed(text):
                    await self.ctl.hint(self.uid)
            elif kind == stt.SpeechEventType.FINAL_TRANSCRIPT and text:
                now = time.time()
                telemetry.event(
                    log,
                    "pip_line",
                    chars=len(text),
                    speech_ms=round((now - (started or now)) * 1000),
                )
                await self.ctl.on_line(
                    {
                        "uid": self.uid,
                        "name": self.ctl.name(self.uid),
                        "kind": "speech",
                        "text": text[:2000],
                        "start": started or now,
                        "end": now,
                        "conf": round(event.alternatives[0].confidence, 2),
                    }
                )
                started = None

    async def close(self) -> None:
        # Bounded so a provider stream that hangs while closing cannot keep Pip
        # in the call after it is turned off.
        self.task.cancel()
        await asyncio.wait({self.task}, timeout=CLOSE_WAIT)


class Controller:
    def __init__(self, ctx: JobContext):
        self.ctx = ctx
        self.room_id = ctx.room.name.removeprefix("samepage:")
        self.lease_owner = ctx.job.id + ":" + uuid.uuid4().hex
        self.renewed = time.monotonic()
        self.renewal: asyncio.Future | None = None
        self.room: dict | None = None
        self.epoch: int | None = None
        self.listeners: dict[str, Listener] = {}
        self.allowed_until: dict[str, float] = {}
        self.hearing: set[str] = set()
        self.recent: deque[dict] = deque(maxlen=400)
        self.awaiting: dict[str, float] = {}
        self.state, self.asker = "on", None
        self.last_human = time.monotonic()
        self.done = asyncio.Event()
        self.tasks: list[asyncio.Task] = []
        self.suggester = Suggester(self.room_id)
        self.canvaser = Canvaser(self.room_id)
        self.stt = None
        self.pip: Pip | None = None
        self.turns: turns.Turns | None = None
        self.counts = {"lines": 0, "answers": 0}

    # ---- consent gate ------------------------------------------------------

    def allowed(self, uid: str) -> bool:
        return time.monotonic() < self.allowed_until.get(uid, 0)

    def name(self, uid: str) -> str:
        members = self.room["members"] if self.room else []
        return next((m["name"] for m in members if m["id"] == uid), "Participant")

    def apply_gate(self) -> None:
        now, hearing = time.monotonic(), set()
        for participant in self.ctx.room.remote_participants.values():
            if participant.kind != STANDARD:
                continue
            uid, mic = participant.identity, microphone(participant)
            if should_transcribe(self.room, uid, mic is not None and not mic.muted):
                hearing.add(uid)
                self.allowed_until[uid] = now + 3
                if not mic.subscribed:
                    mic.set_subscribed(True)
                if uid not in self.listeners and mic.track:
                    self.listeners[uid] = Listener(self, uid, mic.track)
            else:
                self.allowed_until.pop(uid, None)
                if mic and mic.subscribed:
                    mic.set_subscribed(False)
        for uid in [u for u in self.listeners if u not in hearing]:
            asyncio.create_task(self.listeners.pop(uid).close())
        if hearing != self.hearing:
            self.hearing = hearing
            asyncio.create_task(self.announce())

    async def refresh(self) -> None:
        data = await asyncio.to_thread(
            lambda: room_api.ref(self.room_id).get(timeout=8).to_dict()
        )
        if not data or not data.get("pip", {}).get("on"):
            self.room = None
            self.done.set()
            return
        self.room = room_api.public(self.room_id, data)
        epoch = self.room["notes"]["epoch"]
        if self.epoch is not None and epoch != self.epoch:  # notes were deleted
            self.recent.clear()
            self.suggester.reset()
            self.canvaser.reset()
            await self.load_recent()
        self.epoch = epoch
        self.apply_gate()

    async def load_recent(self) -> None:
        since = time.time() - memory.WINDOW
        self.recent.extend(
            await asyncio.to_thread(transcript.since, self.room_id, since, 200)
        )

    # ---- lines and Pip -----------------------------------------------------

    async def hint(self, uid: str) -> None:
        if self.state == "on":
            await self.announce("listening", asker=uid)

    async def store(self, line: dict) -> dict:
        saved = await asyncio.to_thread(transcript.add_line, self.room_id, line)
        self.recent.append(saved)
        self.counts["lines"] += 1
        return saved

    async def on_line(self, line: dict) -> None:
        uid, text = line["uid"], line["text"]
        # One physical room, no headphones: another mic repeats the same words.
        if any(
            x["kind"] == "speech"
            and x["uid"] != uid
            and line["end"] - x["at"] < 2
            and normal(x["text"]) == normal(text)
            for x in list(self.recent)[-10:]
        ):
            return
        saved = await self.store(line)
        if wake.is_hush(text):
            self.pip.hush()
            return
        question = wake.parse(text)
        if question == "":
            self.awaiting[uid] = time.monotonic()
            await self.announce("listening", asker=uid)
            return
        if (
            question is None
            and time.monotonic() - self.awaiting.pop(uid, 0) < FOLLOW_UP
        ):
            question = text
        if question:
            self.counts["answers"] += 1
            self.pip.ask(uid, line["name"], question)
            return
        if self.state == "listening" and self.asker == uid:
            await self.announce("on")
        self.suggester.add(saved)
        self.canvaser.add(saved)
        self.turns.line(saved)

    def mode(self) -> str:
        return ((self.room or {}).get("pip") or {}).get("mode", "conversational")

    async def decide(self, recent: list[dict], new: int) -> turns.Decision:
        since = time.monotonic() - self.pip.spoke_at
        return await asyncio.to_thread(
            turns.decide,
            recent,
            new,
            (self.room or {}).get("agenda", ""),
            since if since != float("inf") else None,
        )

    def context(self) -> tuple[str, dict[str, str]]:
        return memory.build_context(
            self.room, list(self.recent), self.hearing, time.time()
        )

    async def announce(
        self, state: str | None = None, asker: str | None = None
    ) -> None:
        if state:
            self.state, self.asker = state, asker
        with contextlib.suppress(Exception):
            await self.ctx.room.local_participant.set_attributes(
                {
                    "samepage.ai": json.dumps(
                        {
                            "state": self.state,
                            "asker": self.asker,
                            "hearing": sorted(self.hearing),
                        }
                    )
                }
            )

    async def control(self, data: rtc.RpcInvocationData) -> str:
        """Only "hush" remains: any active member may stop Pip talking."""
        try:
            body = json.loads(data.payload)
            # A rejoining AI keeps the same identity, and LiveKit can redeliver the
            # previous session's RPCs to it; only accept ones addressed here.
            if (
                not isinstance(body, dict)
                or set(body) - {"action", "to"}
                or body.get("action") != "hush"
                or body.get("to") != self.ctx.room.local_participant.sid
            ):
                raise ValueError
            await asyncio.to_thread(authorize, self.room_id, data.caller_identity)
        except (ValueError, HTTPException):
            raise rtc.RpcError(1400, "Pip control rejected.") from None
        self.pip.hush()
        return "{}"

    # ---- background loops ----------------------------------------------------

    async def watch(self) -> None:
        tick = 0
        while not self.done.is_set():
            await asyncio.sleep(1)
            tick += 1
            try:
                # Renew in the background: a slow renewal must not stall consent checks
                # while the 20-second lease is still valid.
                if self.renewal is None and time.monotonic() - self.renewed > 5:
                    self.renewal = asyncio.ensure_future(
                        asyncio.to_thread(lease, self.room_id, self.lease_owner)
                    )
                if self.renewal is not None and self.renewal.done():
                    renewal, self.renewal = self.renewal, None
                    if renewal.exception() is not None:
                        log.info("Pip lease renewal failed; retrying")
                    elif not renewal.result():
                        raise RuntimeError("Lease lost")
                    else:
                        self.renewed = time.monotonic()
                if time.monotonic() - self.renewed > 15:
                    raise RuntimeError("Lease renewal overdue")
                if tick % 2 == 0:
                    await self.refresh()
                humans = sum(
                    p.kind == STANDARD
                    for p in self.ctx.room.remote_participants.values()
                )
                usage.record("livekit.participant_minutes", humans / 60)
                usage.record("livekit.agent_minutes", 1 / 60)
                if humans:
                    self.last_human = time.monotonic()
                elif time.monotonic() - self.last_human > IDLE_EXIT:
                    self.done.set()
            except Exception as exc:  # noqa: BLE001 - fail closed, never expose provider details
                log.warning(
                    "Pip watch error: %s at %s",
                    type(exc).__name__,
                    [
                        (f.name, f.lineno)
                        for f in traceback.extract_tb(exc.__traceback__)
                    ][-4:],
                )
                self.allowed_until.clear()
                if time.monotonic() - self.renewed > 15:
                    self.done.set()

    async def housekeeping(self) -> None:
        """Suggestions every 10 s, summaries every 60 s, usage flush every 15 s."""
        tick = 0
        while not self.done.is_set():
            await asyncio.sleep(5)
            tick += 1
            jobs = []
            if tick % 2 == 0:
                jobs.append(self.suggester.check)
            if tick % 12 == 0:
                jobs.append(lambda: memory.update_summaries(self.room_id))
            if tick % 3 == 0:
                jobs.append(lambda: usage.flush(self.room_id))
            for job in jobs:
                try:
                    await asyncio.to_thread(job)
                except Exception as exc:  # noqa: BLE001 - notes work must not stop Pip
                    log.warning("Pip housekeeping failed: %s", type(exc).__name__)

    async def sort_canvas(self) -> None:
        """Own loop so the canvas never queues behind suggestions or summaries.
        check() is a no-op without new lines, so Gemini runs only while people talk,
        one call at a time, batching whatever was said during the previous call."""
        while not self.done.is_set():
            await asyncio.sleep(CANVAS_EVERY)
            try:
                await asyncio.to_thread(self.canvaser.check)
            except Exception as exc:  # noqa: BLE001 - canvas work must not stop Pip
                log.warning("Pip canvas update failed: %s", type(exc).__name__)

    async def start(self) -> None:
        self.stt = speech_to_text()
        self.pip = Pip(
            self.room_id,
            self.ctx.room.local_participant,
            self.context,
            self.announce,
            self.store,
        )
        await self.pip.publish()
        self.turns = turns.Turns(
            self.decide, self.pip, self.mode, lambda: list(self.recent)
        )
        self.pip.quiet_for = self.turns.quiet_for
        self.ctx.room.local_participant.register_rpc_method("samepage.ai", self.control)
        for event in (
            "participant_connected",
            "participant_disconnected",
            "track_published",
            "track_unpublished",
            "track_subscribed",
            "track_unsubscribed",
            "track_muted",
            "track_unmuted",
        ):
            self.ctx.room.on(event, lambda *_: self.apply_gate())
        await self.load_recent()
        await self.refresh()
        await self.announce("on")
        self.tasks = [
            asyncio.create_task(t)
            for t in (
                self.watch(),
                self.housekeeping(),
                self.sort_canvas(),
                self.pip.run(),
            )
        ]

    async def stop(self) -> None:
        for task in self.tasks:
            task.cancel()
        await asyncio.gather(*self.tasks, return_exceptions=True)
        await asyncio.gather(*(x.close() for x in self.listeners.values()))
        self.listeners.clear()
        self.allowed_until.clear()
        self.state, self.hearing = "off", set()
        await self.announce()
        # Leave now; the summary below can take ~20 s.
        with contextlib.suppress(Exception):
            await self.ctx.room.disconnect()
        with contextlib.suppress(Exception):  # final part summary so notes are complete
            await asyncio.wait_for(
                asyncio.to_thread(memory.update_summaries, self.room_id, force=True), 30
            )
        with contextlib.suppress(Exception):
            await asyncio.to_thread(lease, self.room_id, self.lease_owner, release=True)
        await asyncio.to_thread(usage.flush, self.room_id)
        telemetry.event(
            log,
            "pip_session",
            samepage_room=self.room_id,
            **self.counts,
            **(self.turns.counts if self.turns else {}),
        )


async def request(job: JobRequest):
    if not job.room.name.startswith("samepage:"):
        await job.reject()
        return
    await job.accept(
        identity=AGENT_ID,
        name="Pip",
        attributes={"samepage.ai": '{"state":"on","hearing":[]}'},
    )


server = AgentServer(host="127.0.0.1", num_idle_processes=0)


@server.rtc_session(agent_name=AGENT_NAME, on_request=request)
async def entrypoint(ctx: JobContext):
    controller = Controller(ctx)
    if not await asyncio.to_thread(lease, controller.room_id, controller.lease_owner):
        ctx.shutdown(reason="Room already has an AI worker")
        return
    usage.ROOM.set(controller.room_id)  # tasks and threads below inherit it
    await ctx.connect(auto_subscribe=AutoSubscribe.SUBSCRIBE_NONE)
    try:
        await controller.start()
        await controller.done.wait()
    finally:
        await controller.stop()
        ctx.shutdown(reason="Pip turned off or room empty")


if __name__ == "__main__":
    cli.run_app(server)
