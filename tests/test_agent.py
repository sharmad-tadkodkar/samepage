import asyncio
import json
import time
from types import SimpleNamespace
from unittest.mock import AsyncMock, Mock

import pytest
from fastapi import HTTPException
from fastapi.testclient import TestClient
from google.genai import types
from livekit import rtc
from livekit.agents.llm import ToolError
from livekit.agents.voice import io

import agent_control
import room_api
from agent_policy import Floor
from app import app
from gemini_turn import ManualAudioSession, RealtimeSession
from voice_agent import ConsentAudio, Controller, Facilitator


def test_gemini_manual_audio_closes_once_without_discarding_text(monkeypatch):
    delivered = []
    monkeypatch.setattr(
        RealtimeSession,
        "_send_client_event",
        lambda self, event: delivered.append(event),
    )
    session = object.__new__(ManualAudioSession)
    end = types.LiveClientRealtimeInput(activity_end=types.ActivityEnd())
    empty = types.LiveClientContent(turn_complete=True)
    text = types.LiveClientContent(
        turns=[types.Content(parts=[types.Part(text="Follow-up")])], turn_complete=True
    )
    for event in (empty, end, empty, end, text):
        session._send_client_event(event)
    assert delivered == [empty, end, end, text]


def test_floor_is_exclusive_and_stale_commit_rejected():
    floor = Floor()
    first = floor.begin("alice")
    with pytest.raises(ValueError):
        floor.begin("bob")
    with pytest.raises(ValueError):
        floor.commit("bob", first)
    floor.commit("alice", first)
    floor.cancel()
    second = floor.begin("bob")
    with pytest.raises(ValueError):
        floor.commit("alice", first)
    floor.commit("bob", second)
    assert floor.owner == "bob" and floor.state == "processing"


def test_board_tool_arguments_and_context_use_the_current_speaker(monkeypatch):
    async def run():
        c = controller()
        generation = c.floor.begin("alice")
        c.floor.commit("alice", generation)
        c.allowed_until = time.monotonic() + 10
        agent = Facilitator(c, generation, "alice")
        write = Mock()
        monkeypatch.setattr(room_api, "mutate", write)
        with pytest.raises(ToolError):
            await agent.propose_constraint(None, 1.5)
        with pytest.raises(ToolError):
            await agent.record_preference(None, "  ")
        write.assert_not_called()
        await agent.record_preference(None, "Tokyo")
        room, uid, kind, action = write.call_args.args
        turn_id, allowed = write.call_args.kwargs.values()
        assert room == "test" and uid == "alice" and turn_id == agent.turn_id
        assert kind == "board"
        assert action.destination == "Tokyo" and allowed()
        member = {"id": "alice", "name": "Alice", "consent": True}
        entry = {
            "id": "entry-one",
            "kind": "preference",
            "participant_id": "alice",
            "destination": "Tokyo",
            "status": "personal",
            "last_change": {"turn_id": "private-turn"},
        }
        plan = {"active_job": None, "proposal": None, "source": "sample"}
        read = Mock(
            return_value={
                "members": [member],
                "board": {"entries": [entry]},
                "plan": plan,
            }
        )
        monkeypatch.setattr(room_api, "get_room", read)
        context = await agent.get_room_context(None)
        read.assert_called_once_with("test", "alice")
        assert context["proposal"] is None and context["research"] is None
        assert context["entries"] == [
            {
                "kind": "preference",
                "destination": "Tokyo",
                "status": "personal",
                "participant": "Alice",
            }
        ]
        member["consent"] = False
        with pytest.raises(ToolError):
            await agent.get_room_context(None)
        c.floor.cancel()
        assert not allowed()

    asyncio.run(run())


def test_consent_is_server_authoritative(monkeypatch):
    monkeypatch.setattr(
        room_api,
        "get_room",
        lambda *args: {"members": [{"id": "alice", "consent": False}]},
    )
    with pytest.raises(HTTPException) as error:
        agent_control.authorize("room", "alice", consent=True)
    assert error.value.status_code == 403
    assert agent_control.authorize("room", "alice")["id"] == "alice"


def test_dispatch_checks_auth_consent_and_forbids_spoofing(monkeypatch):
    with TestClient(app) as client:
        assert client.post("/api/v1/rooms/room/agent", json={}).status_code == 401
        app.dependency_overrides[room_api.identity] = lambda: "alice"
        try:

            def denied(*args, **kwargs):
                raise HTTPException(403, "No consent")

            monkeypatch.setattr(agent_control, "authorize", denied)
            assert client.post("/api/v1/rooms/room/agent", json={}).status_code == 403
            assert (
                client.post("/api/v1/rooms/room/agent", json={"uid": "bob"}).status_code
                == 422
            )
        finally:
            app.dependency_overrides.clear()


def test_dispatch_is_scoped_and_reuses_running_job(monkeypatch):
    dispatch = SimpleNamespace(
        list_dispatch=AsyncMock(return_value=[]), create_dispatch=AsyncMock()
    )

    class Client:
        agent_dispatch = dispatch

        async def __aenter__(self):
            return self

        async def __aexit__(self, *args):
            pass

    monkeypatch.setattr(agent_control.api, "LiveKitAPI", lambda *args: Client())
    monkeypatch.setattr(
        agent_control,
        "livekit_settings",
        lambda: SimpleNamespace(url="wss://test", api_key="test", api_secret="test"),
    )

    def authorize(room, uid, **kw):
        return None

    monkeypatch.setattr(agent_control, "authorize", authorize)
    app.dependency_overrides[room_api.identity] = lambda: "alice"
    try:
        with TestClient(app) as client:
            assert client.post("/api/v1/rooms/abc/agent", json={}).status_code == 200
            req = dispatch.create_dispatch.call_args.args[0]
            assert (
                req.room == "samepage:abc"
                and req.agent_name == agent_control.AGENT_NAME
            )
            dispatch.list_dispatch.return_value = [
                SimpleNamespace(
                    agent_name=agent_control.AGENT_NAME,
                    state=SimpleNamespace(
                        jobs=[SimpleNamespace(state=SimpleNamespace(ended_at=0))]
                    ),
                )
            ]
            assert client.post("/api/v1/rooms/abc/agent", json={}).status_code == 200
            assert dispatch.create_dispatch.call_count == 1
    finally:
        app.dependency_overrides.clear()


def controller():
    room = SimpleNamespace(
        name="samepage:test",
        remote_participants={
            "alice": SimpleNamespace(
                identity="alice",
                kind=rtc.ParticipantKind.PARTICIPANT_KIND_STANDARD,
                track_publications={},
            )
        },
        local_participant=SimpleNamespace(set_attributes=AsyncMock()),
    )
    return Controller(SimpleNamespace(room=room, job=SimpleNamespace(id="job")))


def test_slow_lease_renewal_keeps_turn_but_lost_lease_stops_it(monkeypatch):
    async def run():
        c = controller()
        c.floor.begin("alice")
        monkeypatch.setattr("voice_agent.authorize", lambda *a, **k: None)
        # Slower than the old 3-second inline timeout; must not end the turn.
        monkeypatch.setattr("voice_agent.lease", lambda *a: time.sleep(3.5) or True)
        c.renewed = time.monotonic() - 6
        watch = asyncio.create_task(c.watch())
        await asyncio.sleep(4.5)
        assert c.floor.state == "listening" and c.allowed_until > time.monotonic()
        assert time.monotonic() - c.renewed < 2
        monkeypatch.setattr("voice_agent.lease", lambda *a: False)
        c.renewed = time.monotonic() - 6
        await asyncio.sleep(1.5)
        assert c.floor.state == "error"
        c.done.set()
        await watch

    asyncio.run(run())


def test_expired_authorization_and_old_generation_drop_output():
    async def run():
        c = controller()
        generation = c.floor.begin("alice")
        c.floor.commit("alice", generation)
        c.allowed_until = time.monotonic() + 2
        c.committed = time.monotonic()
        agent = Facilitator(c, generation, "alice")

        async def source():
            yield "allowed"
            c.floor.cancel()
            yield "obsolete"

        assert [
            frame async for frame in agent.realtime_audio_output_node(source(), None)
        ] == ["allowed"]
        c.allowed_until = time.monotonic() - 1
        assert not c.valid(c.floor.generation)

    asyncio.run(run())


def test_unauthorized_and_malformed_rpc_do_not_interrupt_other_speaker(monkeypatch):
    async def run():
        c = controller()
        c.floor.begin("bob")

        def denied(*args, **kwargs):
            raise HTTPException(403)

        monkeypatch.setattr("voice_agent.authorize", denied)
        for payload in ["[]", '{"action":"begin","uid":"bob"}', '{"action":"begin"}']:
            with pytest.raises(rtc.RpcError):
                await c.control(
                    SimpleNamespace(caller_identity="alice", payload=payload)
                )
            assert c.floor.owner == "bob" and c.floor.state == "listening"

    asyncio.run(run())


def test_cancel_invalidates_generation_before_model_shutdown():
    async def run():
        c = controller()
        generation = c.floor.begin("alice")
        c.allowed_until = time.monotonic() + 2

        def disable(enabled):
            assert enabled is False

        async def close():
            assert not c.valid(generation)

        c.session = SimpleNamespace(
            input=SimpleNamespace(set_audio_enabled=disable),
            interrupt=AsyncMock(),
            aclose=close,
        )
        await c.cancel()
        assert c.session is None and c.floor.state == "interrupted"
        state = json.loads(
            c.ctx.room.local_participant.set_attributes.call_args.args[0]["samepage.ai"]
        )
        assert state["speaker"] is None

    asyncio.run(run())


def test_input_gate_preserves_sdk_lifecycle_and_drops_unapproved_frames():
    async def run():
        c = controller()
        generation = c.floor.begin("alice")

        class Input(io.AudioInput):
            def __init__(self):
                super().__init__(label="fixture")
                self.index = 0
                self.attached = False

            def on_attached(self):
                self.attached = True

            def on_detached(self):
                self.attached = False

            async def __anext__(self):
                self.index += 1
                if self.index == 1:
                    c.allowed_until = 0
                    return "not authorized"
                if self.index == 2:
                    c.allowed_until = time.monotonic() + 2
                    return "authorized"
                if self.index == 3:
                    c.floor.cancel()
                    return "old generation"
                raise StopAsyncIteration

        source = Input()
        gate = ConsentAudio(source, c, generation)
        gate.on_attached()
        assert source.attached
        assert [frame async for frame in gate] == ["authorized"]
        gate.on_detached()
        assert not source.attached

    asyncio.run(run())


def test_only_selected_human_microphone_is_subscribed():
    c = controller()

    def publication(source):
        return SimpleNamespace(
            source=source, kind=rtc.TrackKind.KIND_AUDIO, set_subscribed=Mock()
        )

    alice = publication(rtc.TrackSource.SOURCE_MICROPHONE)
    bob = publication(rtc.TrackSource.SOURCE_MICROPHONE)
    bot = publication(rtc.TrackSource.SOURCE_MICROPHONE)
    screen = publication(rtc.TrackSource.SOURCE_SCREENSHARE_AUDIO)
    c.ctx.room.remote_participants = {
        "alice": SimpleNamespace(
            identity="alice",
            kind=rtc.ParticipantKind.PARTICIPANT_KIND_STANDARD,
            track_publications={"a": alice, "s": screen},
        ),
        "bob": SimpleNamespace(
            identity="bob",
            kind=rtc.ParticipantKind.PARTICIPANT_KIND_STANDARD,
            track_publications={"b": bob},
        ),
        "bot": SimpleNamespace(
            identity="bot",
            kind=rtc.ParticipantKind.PARTICIPANT_KIND_AGENT,
            track_publications={"x": bot},
        ),
    }
    c.subscriptions("alice")
    alice.set_subscribed.assert_called_with(True)
    for other in (bob, bot, screen):
        other.set_subscribed.assert_called_with(False)
    c.subscriptions()
    alice.set_subscribed.assert_called_with(False)


def test_worker_lease_prevents_duplicates_and_nonowner_release(monkeypatch):
    data = {}

    class Tx:
        def update(self, doc, value):
            data.update(value)

    doc = SimpleNamespace(
        get=lambda **kw: SimpleNamespace(to_dict=lambda: data.copy() or {"members": {}})
    )
    monkeypatch.setattr(room_api, "ref", lambda room: doc)
    monkeypatch.setattr(
        room_api, "database", lambda: SimpleNamespace(transaction=lambda **kw: Tx())
    )
    monkeypatch.setattr(agent_control.firestore, "transactional", lambda f: f)
    assert agent_control.lease("room", "worker-one")
    assert not agent_control.lease("room", "worker-two")
    assert not agent_control.lease("room", "worker-two", release=True)
    assert agent_control.lease("room", "worker-one", release=True)
    assert agent_control.lease("room", "worker-two")
    data["agent_lease"]["until"] = 0
    assert agent_control.lease("room", "worker-three")


def test_research_tool_returns_job_immediately_and_schedules(monkeypatch):
    async def run():
        c = controller()
        generation = c.floor.begin("alice")
        c.floor.commit("alice", generation)
        c.allowed_until = time.monotonic() + 10
        agent = Facilitator(c, generation, "alice")
        room = {"plan": {"active_job": {"id": "job-1", "status": "queued"}}}
        write, schedule = Mock(return_value=room), Mock()
        monkeypatch.setattr(room_api, "mutate", write)
        monkeypatch.setattr(room_api, "schedule_research", schedule)
        assert await agent.start_research(None) == {
            "status": "queued",
            "job_id": "job-1",
        }
        _, uid, kind, action = write.call_args.args
        assert (uid, kind, action.action) == ("alice", "plan", "start_research")
        schedule.assert_called_once_with("test", room)
        write.side_effect = HTTPException(
            409, "Confirm a group budget before research."
        )
        with pytest.raises(ToolError):
            await agent.start_research(None)

    asyncio.run(run())
