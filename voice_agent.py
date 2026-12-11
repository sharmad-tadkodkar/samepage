"""Native-audio worker with an explicit speaker floor and travel board tools."""

import asyncio
import contextlib
import json
import logging
import time
import traceback
import uuid
from typing import Any

from dotenv import load_dotenv
from fastapi import HTTPException
from google.genai import types
from livekit import rtc
from livekit.agents import (
    Agent,
    AgentServer,
    AgentSession,
    AutoSubscribe,
    JobContext,
    JobRequest,
    RunContext,
    TurnHandlingOptions,
    cli,
    function_tool,
    room_io,
)
from livekit.agents.llm import ToolError
from livekit.agents.voice import io
from livekit.plugins import google
from pydantic import ValidationError

import room_api
import telemetry
from agent_control import AGENT_ID, AGENT_NAME, authorize, lease
from agent_policy import Floor
from config import gemini_settings
from decision_board import Label, Money, SetPreference, SuggestBudget
from gemini_turn import ManualAudioModel
from planning import StartResearch

load_dotenv(".env")
log = logging.getLogger("samepage.agent")
INSTRUCTIONS = """You are SamePage, a concise travel-discussion facilitator.
Answer the explicitly selected speaker's question in one to three spoken sentences.
Only that participant's microphone is supplied. You cannot hear other participants.
Do not claim group agreement, infer other people's preferences, or invent speaker attribution.
If voices overlap on this microphone or attribution is unclear, ask for one person at a time.
Use record_preference for an unambiguous first-person preferred destination, including a clear correction. Never record someone else's preference, hypothetical options, or a question as a preference.
Use propose_constraint for a clear suggested per-person budget with an exact INR amount. Keep all discussed budgets pending until a human confirms on the board. Do not convert currencies or total group costs into per-person values.
Ask a clarification for ambiguous destinations, amounts, units, currency, or speakers. Take no write action when unsure. Use get_room_context when asked about existing board state.
Confirm a board write aloud only after the tool reports success, and distinguish personal preferences and pending suggestions from confirmed constraints.
Use start_research when the speaker asks you to find or research trip options. It returns at once; say research has started and results will appear on the board. Results are web price estimates from Google Search, or a labelled sample inventory if web research is unavailable; never quotes or live availability.
You cannot book, browse the web yourself, approve proposals or perform external actions. Approval needs every member to approve on the board; only then can the room owner add the trip to the group calendar there. Say so when asked.
No greeting or unsolicited turn. Never read internal participant identifiers aloud.
"""


def model():
    settings = gemini_settings()
    model_type = (
        ManualAudioModel
        if settings.provider == "vertex" and settings.model == "gemini-3.8-live"
        else google.realtime.RealtimeModel
    )
    return model_type(
        model=settings.model,
        vertexai=settings.provider == "vertex",
        project=settings.project,
        location=settings.location,
        **({"api_key": settings.api_key} if settings.api_key else {}),
        realtime_input_config=types.RealtimeInputConfig(
            automatic_activity_detection=types.AutomaticActivityDetection(disabled=True)
        ),
        input_audio_transcription=None,
        output_audio_transcription=None,
        tool_behavior=types.Behavior.BLOCKING,
    )


class Facilitator(Agent):
    def __init__(self, controller, generation, uid):
        super().__init__(instructions=INSTRUCTIONS)
        self.controller, self.generation = controller, generation
        self.uid = uid
        self.turn_id = uuid.uuid4().hex

    def turn_active(self) -> bool:
        return (
            self.controller.valid(self.generation)
            and self.controller.floor.owner == self.uid
            and self.controller.floor.state in {"processing", "speaking"}
        )

    async def write(
        self, kind: str, action: SetPreference | SuggestBudget | StartResearch
    ):
        try:
            return await asyncio.to_thread(
                room_api.mutate,
                self.controller.room_id,
                self.uid,
                kind,
                action,
                turn_id=self.turn_id,
                turn_active=self.turn_active,
            )
        except HTTPException as exc:
            raise ToolError(exc.detail) from None

    @function_tool()
    async def record_preference(self, context: RunContext, destination: Label) -> dict:
        """Record the selected speaker's clearly stated personal preferred destination. Use a single place name only. Do not infer agreement or record a hypothetical or another person's preference."""
        try:
            action = SetPreference(destination=destination)
        except ValidationError:
            raise ToolError("A single short destination name is required.") from None
        await self.write("board", action)
        return {"status": "personal", "destination": action.destination}

    @function_tool()
    async def propose_constraint(
        self, context: RunContext, budget_per_person_inr: Money
    ) -> dict:
        """Add a pending budget suggestion when the selected speaker explicitly gives an exact budget in Indian rupees per person. Ask for clarification if the currency, amount or per-person basis is unclear. This never confirms a group constraint."""
        try:
            action = SuggestBudget(budget_per_person_inr=budget_per_person_inr)
        except ValidationError:
            raise ToolError(
                "Provide an exact positive whole-rupee budget per person."
            ) from None
        await self.write("board", action)
        return {
            "status": "pending",
            "budget_per_person_inr": action.budget_per_person_inr,
        }

    @function_tool()
    async def start_research(self, context: RunContext) -> dict:
        """Start background research for trip options when the selected speaker asks to find options. Requires a confirmed group budget. Returns immediately with a job ID; results appear on the board later. Results are web price estimates (or a labelled sample), not quotes or live availability."""
        room = await self.write("plan", StartResearch())
        job = room["plan"]["active_job"]
        if not job:
            raise ToolError("Research could not start. Try again on the board.")
        room_api.schedule_research(self.controller.room_id, room)
        return {"status": job["status"], "job_id": job["id"]}

    @function_tool()
    async def get_room_context(self, context: RunContext) -> dict:
        """Read the recent decision board entries when the selected speaker asks what the group has recorded. Preserve their status and do not claim agreement."""
        if not self.turn_active():
            raise ToolError("AI turn is no longer authorized.")
        try:
            room = await asyncio.to_thread(
                room_api.get_room, self.controller.room_id, self.uid
            )
        except HTTPException as exc:
            raise ToolError(exc.detail) from None
        if not self.turn_active() or not any(
            m["id"] == self.uid and m["consent"] for m in room["members"]
        ):
            raise ToolError("AI turn is no longer authorized.")
        members = {m["id"]: m["name"] for m in room["members"]}
        entries = room["board"]["entries"]
        confirmed = [e for e in entries if e["status"] == "confirmed"]
        recent = [e for e in entries if e["status"] != "confirmed"][-12:]
        plan = room["plan"]
        proposal = plan["proposal"]
        selected = proposal and next(
            o for o in proposal["options"] if o["id"] == proposal["selected"]
        )
        return {
            "entries": [
                {
                    k: v
                    for k, v in entry.items()
                    if k not in {"id", "last_change", "participant_id"}
                }
                | {"participant": members.get(entry["participant_id"], "Participant")}
                for entry in confirmed + recent
            ],
            "research": plan["active_job"] and plan["active_job"]["status"],
            "proposal": proposal
            and {
                "revision": proposal["revision"],
                "status": proposal["status"],
                "selected": selected["name"],
                "cost_per_person_inr": selected["cost_per_person_inr"],
                "approvals": sum(v == "approve" for v in proposal["votes"].values()),
                "voters": len(proposal["voters"]),
                "source": plan["source"],
            },
        }

    async def realtime_audio_output_node(self, audio, model_settings):
        async for frame in audio:
            if self.controller.valid(
                self.generation
            ) and self.controller.floor.state in {"processing", "speaking"}:
                if not self.controller.first_audio:
                    self.controller.first_audio = time.monotonic()
                    egress = round(
                        (self.controller.first_audio - self.controller.committed) * 1000
                    )
                    self.controller.telemetry["response_egress_ms"] = egress
                    # Worker-side: turn commit to first generated audio frame.
                    telemetry.event(
                        log,
                        "turn_first_audio",
                        room_id=self.controller.room_id,
                        generation=self.generation,
                        response_egress_ms=egress,
                    )
                yield frame


class ConsentAudio(io.AudioInput):
    def __init__(self, source, controller, generation):
        super().__init__(label="consent-gated microphone", source=source)
        self.controller, self.generation = controller, generation

    async def __anext__(self):
        while True:
            frame = await super().__anext__()
            if (
                self.controller.valid(self.generation)
                and self.controller.floor.state == "listening"
            ):
                self.controller.telemetry["input_frames"] += 1
                return frame


class ControlRejected(ValueError):
    pass


class Controller:
    def __init__(self, ctx: JobContext):
        self.ctx = ctx
        self.room_id = ctx.room.name.removeprefix("samepage:")
        self.floor = Floor()
        self.lock = asyncio.Lock()
        self.session: AgentSession[Any] | None = None
        self.done = asyncio.Event()
        self.allowed_until = 0.0
        self.last_action = time.monotonic()
        self.committed = 0.0
        self.first_audio = 0.0
        self.telemetry: dict[str, Any] = {"errors": 0, "input_frames": 0}
        self.renewed = time.monotonic()
        self.renewal: asyncio.Future[bool] | None = None
        self.lease_owner = ctx.job.id + ":" + uuid.uuid4().hex

    def valid(self, generation):
        return (
            generation == self.floor.generation
            and time.monotonic() < self.allowed_until
        )

    def subscriptions(self, uid=None):
        for participant in self.ctx.room.remote_participants.values():
            for publication in participant.track_publications.values():
                selected = (
                    participant.identity == uid
                    and participant.kind
                    == rtc.ParticipantKind.PARTICIPANT_KIND_STANDARD
                    and publication.source == rtc.TrackSource.SOURCE_MICROPHONE
                    and publication.kind == rtc.TrackKind.KIND_AUDIO
                )
                publication.set_subscribed(selected)

    async def announce(self):
        await self.ctx.room.local_participant.set_attributes(
            {
                "samepage.ai": json.dumps(
                    {
                        "state": self.floor.state,
                        "speaker": self.floor.owner,
                        "generation": self.floor.generation,
                        "metrics": self.telemetry,
                    }
                )
            }
        )

    async def check(self, uid, consent=False):
        participant = self.ctx.room.remote_participants.get(uid)
        if (
            not participant
            or participant.kind != rtc.ParticipantKind.PARTICIPANT_KIND_STANDARD
        ):
            raise ControlRejected("Join human voice first.")
        # Cold Firestore reads take 1.5-3+ s. A slow read only pauses audio (the
        # frame gate expires 2 s after the last success), so allow it to finish.
        async with asyncio.timeout(8):
            await asyncio.to_thread(authorize, self.room_id, uid, consent=consent)

    async def close_turn(self):
        self.allowed_until = 0
        self.subscriptions()
        previous, self.session = self.session, None
        if previous:
            previous.input.set_audio_enabled(False)
            with contextlib.suppress(Exception):
                await asyncio.wait_for(previous.interrupt(force=True), timeout=2)
            try:
                await asyncio.wait_for(previous.aclose(), timeout=8)
            except Exception:
                self.done.set()
                raise

    async def cancel(self, state="interrupted"):
        start = time.monotonic()
        self.floor.cancel()  # invalidate late output before awaiting anything
        await self.close_turn()
        self.floor.state = state
        self.telemetry["interrupt_ms"] = round((time.monotonic() - start) * 1000)
        telemetry.event(
            log,
            "turn_cancelled",
            room_id=self.room_id,
            reason=state,
            cancel_ms=self.telemetry["interrupt_ms"],
        )
        self.last_action = time.monotonic()
        await self.announce()

    async def control(self, data: rtc.RpcInvocationData):
        async with self.lock:
            try:
                body = json.loads(data.payload)
                if not isinstance(body, dict):
                    raise ControlRejected("Invalid AI control.")
                action = body.get("action")
                if set(body) - {"action", "generation"} or action not in {
                    "begin",
                    "commit",
                    "cancel",
                    "stop",
                }:
                    raise ControlRejected("Invalid AI control.")
                try:
                    await self.check(
                        data.caller_identity, consent=action in {"begin", "commit"}
                    )
                except HTTPException:
                    raise ControlRejected("Not authorized.") from None
                self.last_action = time.monotonic()
                if action == "begin":
                    if (
                        self.floor.state == "listening"
                        and self.floor.owner != data.caller_identity
                    ):
                        raise ControlRejected("Another participant is speaking to AI.")
                    await self.cancel()
                    generation = self.floor.begin(data.caller_identity)
                    self.telemetry["input_frames"] = 0
                    self.first_audio = 0
                    session: AgentSession[Any] = AgentSession(
                        llm=model(),
                        turn_handling=TurnHandlingOptions(turn_detection="manual"),
                    )
                    self.session = session
                    session.input.set_audio_enabled(False)
                    agent = Facilitator(self, generation, data.caller_identity)

                    @session.on("agent_state_changed")
                    def on_state(event):
                        if self.valid(generation) and self.floor.state in {
                            "processing",
                            "speaking",
                        }:
                            if event.new_state == "speaking":
                                self.floor.state = "speaking"
                            elif (
                                event.old_state == "speaking"
                                and event.new_state == "listening"
                            ):
                                self.floor.state = "idle"
                            asyncio.create_task(self.announce())

                    @session.on("session_usage_updated")
                    def on_usage(event):
                        if self.session is not session:
                            return
                        for key in ("input_tokens", "output_tokens"):
                            self.telemetry[key] = sum(
                                getattr(usage, key, 0)
                                for usage in event.usage.model_usage
                            )

                    @session.on("error")
                    def on_error(event):
                        if self.session is not session:
                            return
                        self.allowed_until = 0
                        self.telemetry["errors"] += 1
                        self.floor.state = "error"
                        asyncio.create_task(self.announce())

                    await session.start(
                        agent=agent,
                        room=self.ctx.room,
                        record=False,
                        room_options=room_io.RoomOptions(
                            participant_identity=data.caller_identity,
                            participant_kinds=[
                                rtc.ParticipantKind.PARTICIPANT_KIND_STANDARD
                            ],
                            audio_input=room_io.AudioInputOptions(
                                sample_rate=16000, pre_connect_audio=False
                            ),
                            audio_output=room_io.AudioOutputOptions(
                                track_name="SamePage AI"
                            ),
                            text_input=False,
                            text_output=False,
                            video_input=False,
                            close_on_disconnect=False,
                        ),
                    )
                    source = session.input.audio

                    if source is None:
                        raise RuntimeError("No selected audio source")
                    session.input.audio = ConsentAudio(source, self, generation)
                    # The plugin maps manual activity to Gemini activity_start/end.
                    agent.realtime_llm_session.start_user_activity()
                    await self.check(data.caller_identity, consent=True)
                    self.allowed_until = time.monotonic() + 2
                    self.subscriptions(data.caller_identity)
                    session.input.set_audio_enabled(True)
                elif action == "commit":
                    submitted_generation = body.get("generation")
                    if (
                        not isinstance(submitted_generation, int)
                        or self.session is None
                    ):
                        raise ControlRejected("No current turn.")
                    if self.telemetry["input_frames"] == 0:
                        raise ControlRejected("No microphone audio received yet.")
                    try:
                        self.floor.commit(data.caller_identity, submitted_generation)
                    except ValueError:
                        raise ControlRejected("This is not your active turn.") from None
                    self.session.input.set_audio_enabled(False)
                    self.subscriptions()
                    self.committed = time.monotonic()
                    self.session.generate_reply(input_modality="audio")
                else:
                    await self.cancel(
                        "disconnected" if action == "stop" else "interrupted"
                    )
                    if action == "stop":
                        self.done.set()
                await self.announce()
                return json.dumps(
                    {"generation": self.floor.generation, "state": self.floor.state}
                )
            except asyncio.CancelledError:
                await self.cancel("error")
                raise
            except (ControlRejected, json.JSONDecodeError) as exc:
                log.info("AI control rejected: %s", type(exc).__name__)
                raise rtc.RpcError(
                    1400, "AI control rejected. Check consent and active speaker."
                ) from None
            except Exception as exc:  # noqa: BLE001 - fail closed, never expose provider details
                log.error(
                    "AI control failed: %s at %s",
                    type(exc).__name__,
                    [
                        (f.name, f.lineno)
                        for f in traceback.extract_tb(exc.__traceback__)
                    ],
                )
                self.telemetry["errors"] += 1
                await self.cancel("error")
                raise rtc.RpcError(
                    1500, "AI unavailable. Human voice remains connected."
                ) from None

    async def watch(self):
        while not self.done.is_set():
            await asyncio.sleep(0.5)
            # Refresh outside control lock; a blocked model connection must not
            # prolong consent or lease validity. Audio gates expire independently.
            try:
                # Renew in the background: the room document is contended, and a
                # slow renewal must neither block consent refresh nor end the turn
                # while the 20-second lease is still valid.
                if self.renewal is None and time.monotonic() - self.renewed > 5:
                    self.renewal = asyncio.ensure_future(
                        asyncio.to_thread(lease, self.room_id, self.lease_owner)
                    )
                if self.renewal is not None and self.renewal.done():
                    renewal, self.renewal = self.renewal, None
                    if renewal.exception() is not None:
                        log.info("AI lease renewal failed; retrying")
                    elif not renewal.result():
                        raise RuntimeError("Lease lost")
                    else:
                        self.renewed = time.monotonic()
                if time.monotonic() - self.renewed > 15:
                    raise RuntimeError("Lease renewal overdue")
                uid, generation = self.floor.owner, self.floor.generation
                if uid and self.floor.state in {"listening", "processing", "speaking"}:
                    await self.check(uid, consent=True)
                    if generation == self.floor.generation:
                        self.allowed_until = time.monotonic() + 2
                        if self.floor.state == "listening":
                            self.subscriptions(uid)
                    if time.monotonic() - self.last_action > 60:
                        async with self.lock:
                            await self.cancel("idle")
                if self.floor.state == "error" and self.session:
                    async with self.lock:
                        await self.cancel("error")
                if time.monotonic() - self.last_action > 120:
                    self.done.set()
            except Exception as exc:  # noqa: BLE001 - fail closed, never expose provider details
                log.warning(
                    "AI authorization watch stopped turn: %s at %s",
                    type(exc).__name__,
                    [
                        (f.name, f.lineno)
                        for f in traceback.extract_tb(exc.__traceback__)
                    ][-4:],
                )
                self.allowed_until = 0
                async with self.lock:
                    await self.cancel("error")
                if time.monotonic() - self.renewed > 15:
                    self.done.set()


async def request(job: JobRequest):
    if not job.room.name.startswith("samepage:"):
        await job.reject()
        return
    await job.accept(
        identity=AGENT_ID,
        name="SamePage AI",
        attributes={"samepage.ai": '{"state":"idle"}'},
    )


server = AgentServer(host="127.0.0.1", num_idle_processes=0)


@server.rtc_session(agent_name=AGENT_NAME, on_request=request)
async def entrypoint(ctx: JobContext):
    controller = Controller(ctx)
    if not await asyncio.to_thread(lease, controller.room_id, controller.lease_owner):
        ctx.shutdown(reason="Room already has an AI worker")
        return
    await ctx.connect(auto_subscribe=AutoSubscribe.SUBSCRIBE_NONE)
    ctx.room.local_participant.register_rpc_method("samepage.ai", controller.control)
    watch = asyncio.create_task(controller.watch())
    try:
        await controller.announce()
        await controller.done.wait()
    finally:
        watch.cancel()
        with contextlib.suppress(asyncio.CancelledError):
            await watch
        await controller.close_turn()
        with contextlib.suppress(Exception):
            await asyncio.to_thread(
                lease, controller.room_id, controller.lease_owner, release=True
            )
        telemetry.event(
            log, "ai_session", room_id=controller.room_id, **controller.telemetry
        )
        ctx.shutdown(reason="AI stopped or idle")


if __name__ == "__main__":
    cli.run_app(server)
