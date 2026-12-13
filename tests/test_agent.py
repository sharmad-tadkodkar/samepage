import asyncio
import json
import time
from types import SimpleNamespace
from unittest.mock import AsyncMock, Mock

import pytest
from fastapi import HTTPException
from livekit import rtc

import agent_control
import room_api
import voice_agent
from app import app
from voice_agent import Controller, should_transcribe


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


def fake_livekit(monkeypatch):
    dispatch = SimpleNamespace(
        list_dispatch=AsyncMock(return_value=[]),
        create_dispatch=AsyncMock(),
        delete_dispatch=AsyncMock(),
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
    return dispatch


def test_dispatch_reuses_running_job_and_replaces_stale_dispatch(monkeypatch):
    dispatch = fake_livekit(monkeypatch)
    run = asyncio.run
    run(agent_control.ensure_agent("abc"))
    req = dispatch.create_dispatch.call_args.args[0]
    assert req.room == "samepage:abc" and req.agent_name == agent_control.AGENT_NAME
    dispatch.list_dispatch.return_value = [
        SimpleNamespace(
            agent_name=agent_control.AGENT_NAME,
            state=SimpleNamespace(
                jobs=[SimpleNamespace(state=SimpleNamespace(ended_at=0))]
            ),
        )
    ]
    run(agent_control.ensure_agent("abc"))
    assert dispatch.create_dispatch.call_count == 1

    def pending(age):
        return SimpleNamespace(
            id="d1",
            agent_name=agent_control.AGENT_NAME,
            state=SimpleNamespace(jobs=[], created_at=(time.time() - age) * 1e9),
        )

    dispatch.list_dispatch.return_value = [pending(2)]  # fresh: still pending
    run(agent_control.ensure_agent("abc"))
    assert dispatch.create_dispatch.call_count == 1
    dispatch.list_dispatch.return_value = [pending(60)]  # stale: replaced
    run(agent_control.ensure_agent("abc"))
    dispatch.delete_dispatch.assert_awaited_once_with("d1", "samepage:abc")
    assert dispatch.create_dispatch.call_count == 2


def test_only_the_host_switches_pip_and_agent_needs_pip_on(client, state, monkeypatch):
    ensure = AsyncMock()
    monkeypatch.setattr(agent_control, "ensure_agent", ensure)
    state["members"]["bob"] = room_api.member("bob", "Bob")
    url = "/api/v1/rooms/room-one"
    assert client.post(url + "/pip", json={"on": True}).status_code == 403
    assert client.post(url + "/agent", json={}).status_code == 409
    app.dependency_overrides[room_api.identity] = lambda: "alice"
    result = client.post(url + "/pip", json={"on": True}).json()
    assert result["room"]["pip"]["on"]
    ensure.assert_not_awaited()  # nobody in voice yet; callers in voice bring Pip
    app.dependency_overrides[room_api.identity] = lambda: "bob"  # any member, Pip on
    assert client.post(url + "/agent", json={}).json() == {"status": "requested"}
    ensure.assert_awaited_once_with("room-one")
    assert client.post(url + "/agent", json={"uid": "x"}).status_code == 422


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


# ---- worker: consent gate and line routing ----------------------------------


def member(uid, consent=True, active=True):
    return {"id": uid, "name": uid.title(), "consent": consent, "active": active}


def room(on=True, members=()):
    return {"pip": {"on": on}, "members": list(members), "notes": {"epoch": 0}}


@pytest.mark.parametrize(
    "pip_on,consent,active,mic,expected",
    [
        (True, True, True, True, True),
        (False, True, True, True, False),  # host has Pip off
        (True, False, True, True, False),  # never opted in
        (True, True, False, True, False),  # left the room
        (True, True, True, False, False),  # muted or no mic
    ],
)
def test_should_transcribe(pip_on, consent, active, mic, expected):
    data = room(pip_on, [member("alice", consent, active)])
    assert should_transcribe(data, "alice", mic) is expected
    assert should_transcribe(data, "stranger", True) is False
    assert should_transcribe(None, "alice", True) is False


def participant(uid, muted=False, kind=rtc.ParticipantKind.PARTICIPANT_KIND_STANDARD):
    mic = SimpleNamespace(
        source=rtc.TrackSource.SOURCE_MICROPHONE,
        kind=rtc.TrackKind.KIND_AUDIO,
        muted=muted,
        subscribed=False,
        track=object(),
    )
    mic.set_subscribed = lambda on: setattr(mic, "subscribed", on)
    return SimpleNamespace(identity=uid, kind=kind, track_publications={"m": mic}), mic


def controller(participants):
    ctx = SimpleNamespace(
        room=SimpleNamespace(
            name="samepage:test",
            remote_participants={p.identity: p for p in participants},
            local_participant=SimpleNamespace(set_attributes=AsyncMock(), sid="PA_now"),
        ),
        job=SimpleNamespace(id="job"),
    )
    return Controller(ctx)


def test_gate_hears_only_opted_in_live_mics(monkeypatch):
    class FakeListener:
        def __init__(self, ctl, uid, track):
            self.uid = uid
            self.closed = False

        async def close(self):
            self.closed = True

    monkeypatch.setattr(voice_agent, "Listener", FakeListener)

    async def run():
        alice, alice_mic = participant("alice")
        bob, bob_mic = participant("bob")  # in voice, not opted in
        carol, carol_mic = participant("carol", muted=True)
        c = controller([alice, bob, carol])
        c.room = room(
            True, [member("alice"), member("bob", consent=False), member("carol")]
        )
        c.apply_gate()
        assert set(c.listeners) == {"alice"} and c.hearing == {"alice"}
        assert (
            alice_mic.subscribed and not bob_mic.subscribed and not carol_mic.subscribed
        )
        assert c.allowed("alice") and not c.allowed("bob")
        listener = c.listeners["alice"]
        c.room = room(False, c.room["members"])  # host turns Pip off
        c.apply_gate()
        await asyncio.sleep(0)
        assert not c.listeners and listener.closed and not c.allowed("alice")
        assert not alice_mic.subscribed

    asyncio.run(run())


def test_lines_route_to_pip_hush_or_suggestions(monkeypatch):
    stored = []

    def add_line(room_id, line):
        stored.append(line)
        return line | {"id": f"l{len(stored)}", "at": line["end"]}

    monkeypatch.setattr(voice_agent.transcript, "add_line", add_line)

    async def run():
        c = controller([])
        c.room = room(True, [member("alice"), member("bob")])
        c.pip = SimpleNamespace(ask=Mock(), hush=Mock())
        c.suggester = SimpleNamespace(add=Mock())
        c.turns = SimpleNamespace(line=Mock())

        def line(uid, text):
            now = time.time()
            return {
                "uid": uid,
                "name": uid.title(),
                "kind": "speech",
                "text": text,
                "start": now,
                "end": now,
            }

        await c.on_line(line("alice", "Hey Pip, how warm is Goa in March?"))
        c.pip.ask.assert_called_once_with("alice", "Alice", "how warm is Goa in March?")
        await c.on_line(line("bob", "I'd really love to go to Goa"))
        assert (
            c.suggester.add.call_args.args[0]["text"] == "I'd really love to go to Goa"
        )
        # Lines not addressed with "Hey Pip" go to the turn-taker too.
        assert c.turns.line.call_args.args[0]["text"] == "I'd really love to go to Goa"
        await c.on_line(line("bob", "Hey Pip"))  # bare wake: next line is the question
        await c.on_line(line("bob", "what did we decide about the budget"))
        assert c.pip.ask.call_args.args == (
            "bob",
            "Bob",
            "what did we decide about the budget",
        )
        await c.on_line(line("alice", "Pip, stop"))
        c.pip.hush.assert_called_once()
        await c.on_line(line("bob", "Pip, stop"))  # alice's words on bob's mic: dropped
        assert len(stored) == 5 and c.pip.hush.call_count == 1

    asyncio.run(run())


def test_hush_rpc_must_be_addressed_to_this_session(monkeypatch):
    monkeypatch.setattr(voice_agent, "authorize", lambda *a, **k: None)

    async def run():
        c = controller([])
        c.pip = SimpleNamespace(hush=Mock())

        def rpc(body):
            return c.control(
                SimpleNamespace(caller_identity="alice", payload=json.dumps(body))
            )

        for body in [
            {"action": "hush"},
            {"action": "hush", "to": "PA_old"},
            {"action": "stop", "to": "PA_now"},
        ]:
            with pytest.raises(rtc.RpcError):
                await rpc(body)
        assert not c.pip.hush.called
        await rpc({"action": "hush", "to": "PA_now"})
        c.pip.hush.assert_called_once()

    asyncio.run(run())


def test_listener_restarts_a_failed_speech_stream(monkeypatch):
    from types import SimpleNamespace

    from livekit.agents import stt

    class Audio:
        def __init__(self, *args, **kwargs):
            pass

        def __aiter__(self):
            return self

        async def __anext__(self):
            await asyncio.Event().wait()

        async def aclose(self):
            pass

    final = SimpleNamespace(
        type=stt.SpeechEventType.FINAL_TRANSCRIPT,
        alternatives=[SimpleNamespace(text="hello", confidence=0.9)],
        recognition_usage=None,
    )

    class Stream:
        def __init__(self, fail):
            self.fail = fail

        def push_frame(self, frame):
            pass

        async def events(self):
            if self.fail:
                raise ConnectionError
            yield final
            await asyncio.Event().wait()

        def __aiter__(self):
            return self.events()

        async def aclose(self):
            pass

    monkeypatch.setattr(voice_agent.rtc, "AudioStream", Audio)
    monkeypatch.setattr(voice_agent, "RESTART", 0.01)
    streams = iter([Stream(fail=True), Stream(fail=False)])
    lines = []

    async def on_line(line):
        lines.append(line)

    ctl = SimpleNamespace(
        stt=SimpleNamespace(stream=lambda: next(streams)),
        allowed=lambda uid: True,
        name=lambda uid: "Asha",
        on_line=on_line,
    )

    async def scenario():
        listener = voice_agent.Listener(ctl, "asha", track=None)
        for _ in range(100):
            if lines:
                break
            await asyncio.sleep(0.01)
        await listener.close()

    asyncio.run(scenario())
    assert [(line["uid"], line["text"]) for line in lines] == [("asha", "hello")]


def test_listener_close_does_not_wait_for_a_hung_stream(monkeypatch):
    from types import SimpleNamespace

    class Audio:
        def __init__(self, *args, **kwargs):
            pass

        def __aiter__(self):
            return self

        async def __anext__(self):
            await asyncio.Event().wait()

        async def aclose(self):
            pass

    class Hung:
        def push_frame(self, frame):
            pass

        async def events(self):
            await asyncio.Event().wait()
            yield

        def __aiter__(self):
            return self.events()

        async def aclose(self):  # like a provider stream that never finishes closing
            await asyncio.shield(asyncio.Event().wait())

    monkeypatch.setattr(voice_agent.rtc, "AudioStream", Audio)
    monkeypatch.setattr(voice_agent, "CLOSE_WAIT", 0.05)
    ctl = SimpleNamespace(stt=SimpleNamespace(stream=Hung), allowed=lambda uid: True)

    async def scenario():
        listener = voice_agent.Listener(ctl, "asha", track=None)
        await asyncio.sleep(0.01)
        await asyncio.wait_for(listener.close(), 1)

    asyncio.run(scenario())
