import asyncio
import time
from datetime import date
from types import SimpleNamespace

import pytest
from fastapi import HTTPException

import integrations
import memory
import pip_agent
import room_api as rooms
import suggestions
import transcript
import usage
import wake
from app import app
from decision_board import SetPreference

# ---- wake phrase ------------------------------------------------------------


@pytest.mark.parametrize(
    "text,question",
    [
        ("Hey Pip, how warm does it get there?", "how warm does it get there?"),
        ("hey pipp what did we decide", "what did we decide"),
        ("Okay Pip.", ""),
        ("Pip", ""),
        ("What is our budget, Pip?", "What is our budget"),
        ("The pipeline broke again", None),
        ("Philip wants Goa", None),
        ("I told pip about it yesterday", None),
        ("", None),
    ],
)
def test_wake_parse(text, question):
    assert wake.parse(text) == question


def test_hush_and_interim_hint():
    assert wake.is_hush("Pip, stop") and wake.is_hush("thanks Pip")
    assert not wake.is_hush("stop the car")
    assert wake.addressed("hey pip what") and not wake.addressed("the pipeline")


# ---- context and citations ----------------------------------------------------


def room(**extra):
    return {
        "title": "Goa trip",
        "agenda": "Dates\nBudget",
        "owner": "alice",
        "members": [
            {"id": "alice", "name": "Alice", "active": True},
            {"id": "bob", "name": "Bob", "active": True},
        ],
        "board": {"entries": []},
        "plan": {"proposal": None},
        "notes": {"summary": "Alice wants Goa."},
    } | extra


def test_context_is_bounded_newest_first_and_labels_cite_lines():
    now = time.time()
    lines = [
        {
            "id": f"id{n}",
            "kind": "speech",
            "name": "Bob",
            "text": "x" * 200,
            "at": now - 500 + n,
        }
        for n in range(100)
    ] + [
        {
            "id": "old",
            "kind": "speech",
            "name": "Bob",
            "text": "ancient",
            "at": now - 4000,
        }
    ]
    text, labels = memory.build_context(room(), lines, {"alice"}, now)
    recent = text.split("Last ten minutes (oldest first):\n")[1]
    assert len(recent) <= memory.BUDGET["recent"] + 100
    assert "ancient" not in text and labels["L1"] == "id99"  # newest kept
    assert "Alice (host): heard by Pip" in text and "Bob: not heard by Pip" in text
    assert "Agenda:\nDates" in text and "Alice wants Goa." in text
    spoken, cites = memory.split_cites(
        "About a minute ago Bob said so. [L1, L2 L404]", labels
    )
    assert spoken == "About a minute ago Bob said so." and cites == ["id99", "id98"]
    assert memory.split_cites("No lines used.", labels) == ("No lines used.", [])


def test_summary_parts_are_due_after_five_minutes_or_many_lines():
    now = 10_000.0
    assert not memory.due([], now, force=True)
    assert not memory.due([{"at": now - 60}], now, force=False)
    assert memory.due([{"at": now - 301}], now, force=False)
    assert memory.due([{"at": now}] * memory.PART_LINES, now, force=False)
    assert memory.due([{"at": now}], now, force=True)


# ---- suggestions --------------------------------------------------------------


def test_suggestions_skip_repeats_board_duplicates_and_expire():
    now = time.time()
    data = {
        "board": {
            "entries": [
                {
                    "participant_id": "bob",
                    "kind": "preference",
                    "status": "personal",
                    "destination": "Kyoto",
                }
            ]
        },
        "suggestions": [
            {
                "id": "e",
                "uid": "bob",
                "kind": "budget",
                "budget_per_person_inr": 1,
                "at": now - 9999,
            }
        ],
    }
    heard = suggestions.Heard(
        destination="kyoto", budget_per_person_inr=20000, quote="20k each"
    )
    assert (
        suggestions.add(data, suggestions.offers(heard, "bob", now), now) == 1
    )  # Kyoto already on board
    assert [x["kind"] for x in data["suggestions"]] == ["budget"]  # expired one dropped
    assert (
        suggestions.add(data, suggestions.offers(heard, "bob", now), now) == 0
    )  # repeat


def test_only_the_speaker_can_accept_their_suggestion(client, state):
    state["members"]["bob"] = rooms.member("bob", "Bob")
    state["suggestions"] = [
        {
            "id": "s1",
            "uid": "bob",
            "kind": "preference",
            "destination": "Goa",
            "quote": "",
            "at": time.time(),
        },
        {
            "id": "s2",
            "uid": "alice",
            "kind": "preference",
            "destination": "Kyoto",
            "quote": "",
            "at": time.time(),
        },
        {
            "id": "s3",
            "uid": "bob",
            "kind": "budget",
            "budget_per_person_inr": 5,
            "quote": "",
            "at": 1,
        },
    ]
    url = "/api/v1/rooms/room-one/suggestions/"
    assert [
        x["id"] for x in client.get("/api/v1/rooms/room-one").json()["suggestions"]
    ] == ["s1"]
    assert client.post(url + "s2", json={"accept": True}).status_code == 404  # alice's
    assert client.post(url + "s3", json={"accept": True}).status_code == 404  # expired
    saved = client.post(url + "s1", json={"accept": True}).json()
    entry = saved["board"]["entries"][0]
    assert (entry["participant_id"], entry["destination"]) == ("bob", "Goa")
    assert saved["suggestions"] == []


# ---- room data: host-only settings, Pip writes need Pip on --------------------


def test_meta_is_host_only_screened_and_bounded(client, state, screened):
    state["members"]["bob"] = rooms.member("bob", "Bob")
    url = "/api/v1/rooms/room-one/meta"
    assert client.post(url, json={"title": "Goa", "agenda": "Dates"}).status_code == 403
    app.dependency_overrides[rooms.identity] = lambda: "alice"
    assert (
        client.post(url, json={"title": "Goa", "agenda": "x" * 601}).status_code == 422
    )
    saved = client.post(url, json={"title": "Goa", "agenda": "Dates"}).json()
    assert (saved["title"], saved["agenda"]) == ("Goa", "Dates")
    assert "Goa Dates" in screened


def test_pip_writes_need_pip_on_and_consent(state):
    state["members"]["alice"]["consent"] = True
    write = {"turn_id": "t", "turn_active": lambda: True}
    with pytest.raises(HTTPException) as error:
        rooms.mutate(
            "room-one", "alice", "board", SetPreference(destination="Goa"), **write
        )
    assert error.value.status_code == 403
    state["pip"] = {"on": True}
    rooms.mutate(
        "room-one", "alice", "board", SetPreference(destination="Goa"), **write
    )
    state["members"]["alice"]["consent"] = False
    with pytest.raises(HTTPException):
        rooms.mutate(
            "room-one", "alice", "board", SetPreference(destination="Kyoto"), **write
        )


def test_pip_tools_write_as_the_asker_only_while_answering(monkeypatch):
    calls = []

    def mutate(room_id, uid, kind, action, turn_id, turn_active):
        calls.append((uid, kind, action, turn_active()))
        return {}

    monkeypatch.setattr(rooms, "mutate", mutate)
    pip = object.__new__(pip_agent.Pip)
    pip.room_id, pip.current = "room-one", "answer-1"
    assert pip.tool("record_preference", {"destination": "Goa"}, "bob", "answer-1") == {
        "status": "personal",
        "destination": "Goa",
    }
    assert calls[0][:2] == ("bob", "board") and calls[0][3] is True
    pip.current = "answer-2"  # a newer answer started: the old one can no longer write
    pip.tool("propose_budget", {"budget_per_person_inr": 20000}, "bob", "answer-1")
    assert calls[1][3] is False
    assert "error" in pip.tool(
        "propose_budget", {"budget_per_person_inr": "lots"}, "bob", "answer-2"
    )


def test_today_gives_the_date_and_weekends_across_the_new_year(monkeypatch):
    monkeypatch.setenv("PIP_TIMEZONE", "Asia/Kolkata")
    sunday = 1797148800  # Sun 13 Dec 2026, 13:30 IST
    line = integrations.today(sunday)
    assert line.startswith("Today is Sunday 13 December 2026, 13:30 (Asia/Kolkata).")
    # Sunday's own weekend is half over: the first is next Saturday.
    assert "Upcoming weekends: Sat 19 Dec - Sun 20 Dec 2026;" in line
    assert "Sat 2 Jan - Sun 3 Jan 2027" in line and line.count(" - Sun ") == 6
    assert (
        integrations.today(sunday) in memory.build_context(room(), [], set(), sunday)[0]
    )


def test_look_up_keeps_sources_and_travel_links_for_the_answer_card(monkeypatch):
    found = {
        "answer": "About 10 hours.",
        "sources": [
            {"title": "Pune", "uri": "https://maps.google.com/x", "maps": True}
        ],
    }
    monkeypatch.setattr(integrations, "look_up", lambda query: found)
    pip = object.__new__(pip_agent.Pip)
    pip.room_id, pip.current, pip.loop, pip.found = "room-one", "answer-1", None, []
    args = {
        "query": "bus Pune to Goa",
        "origin": "Pune",
        "destination": "Goa",
        "date": "2027-01-23",
    }
    assert pip.tool("look_up", args, "bob", "answer-1") == found
    assert pip.found[0]["maps"] is True
    links = [s["uri"] for s in pip.found[1:]]
    assert (
        links[0]
        == "https://www.google.com/travel/flights?q=Flights+from+Pune+to+Goa+on+2027-01-23"
    )
    assert (
        links[2]
        == "https://www.redbus.in/bus-tickets/pune-to-goa?onward=23-Jan-2027&doj=23-Jan-2027"
    )
    pip.found = []
    pip.tool(
        "look_up", args | {"date": "next friday"}, "bob", "answer-1"
    )  # bad date: links without one
    assert pip.found[-1]["uri"] == "https://www.redbus.in/bus-tickets/pune-to-goa"


def test_update_canvas_keeps_only_links_found_in_this_answer(monkeypatch):
    calls = []
    monkeypatch.setattr(
        rooms, "mutate", lambda room_id, uid, kind, action, **turn: calls.append(action)
    )
    pip = object.__new__(pip_agent.Pip)
    pip.room_id, pip.current = "room-one", "answer-1"
    pip.found = [{"title": "Hut", "uri": "https://maps.google.com/?cid=1"}]
    add = [
        {"label": "Beach Hut", "url": "https://maps.google.com/?cid=1"},
        {"label": "Made Up", "url": "https://example.com/invented"},
    ]
    args = {"category": "stay", "add": add, "pick": ["Beach Hut"]}
    assert pip.tool("update_canvas", args, "bob", "answer-1")["status"] == "updated"
    assert [(i.label, i.url) for i in calls[0].add] == [
        ("Beach Hut", "https://maps.google.com/?cid=1"),
        ("Made Up", None),
    ]
    assert calls[0].pick == ["Beach Hut"]
    assert "error" in pip.tool("update_canvas", args, "", "answer-1")  # a chime
    assert "error" in pip.tool(
        "update_canvas", {"category": "budget"}, "bob", "answer-1"
    )


# ---- notes: deletion ------------------------------------------------------------


class Doc:
    def __init__(self, store, id, data):
        self.store, self.id, self._data = store, id, data
        self.reference = SimpleNamespace(
            delete=lambda **kw: store.pop(id, None),
            update=lambda value, **kw: store[id].update(value),
        )

    def get(self, field):
        return self._data[field]  # like DocumentSnapshot.get: KeyError when missing

    def to_dict(self):
        return dict(self._data)


class Collection:
    def __init__(self, store, filters=()):
        self.store, self.filters = store, filters

    def where(self, filter):
        return Collection(self.store, (*self.filters, filter))

    def limit(self, n):
        return self

    def order_by(self, *a, **k):
        return self

    def stream(self, **kw):
        ops = {
            "==": lambda a, b: a == b,
            ">": lambda a, b: a > b,
            "<": lambda a, b: a < b,
        }
        return [
            Doc(self.store, id, data)
            for id, data in list(self.store.items())
            if all(
                ops[f.op_string](data.get(f.field_path), f.value) for f in self.filters
            )
        ]


def test_delete_my_lines_removes_answers_citing_them_and_marks_summaries(
    client, state, monkeypatch
):
    state["members"]["bob"] = rooms.member("bob", "Bob")
    lines = {
        "a": {"uid": "alice", "kind": "speech", "text": "Goa", "at": 10},
        "b": {"uid": "bob", "kind": "speech", "text": "Kyoto", "at": 20},
        "p1": {"uid": "pip", "kind": "pip", "asker": "alice", "cites": ["b"], "at": 30},
        "p2": {"uid": "pip", "kind": "pip", "asker": "bob", "cites": [], "at": 40},
        "p3": {"uid": "pip", "kind": "pip", "asker": "alice", "cites": ["a"], "at": 50},
    }
    parts = {
        "s1": {"start": 0, "end": 25, "text": "…"},
        "s2": {"start": 26, "end": 60, "text": "…"},
    }
    monkeypatch.setattr(transcript, "lines", lambda room_id: Collection(lines))
    monkeypatch.setattr(transcript, "summaries", lambda room_id: Collection(parts))

    class Batch:
        def delete(self, ref):
            ref.delete()

        def commit(self, **kw):
            pass

    monkeypatch.setattr(rooms, "database", lambda: SimpleNamespace(batch=Batch))
    monkeypatch.setattr(rooms, "system_mutate", lambda room_id, fn: fn(state))
    assert (
        client.delete("/api/v1/rooms/room-one/notes").status_code == 403
    )  # bob is not host
    assert client.delete("/api/v1/rooms/room-one/notes/mine").json() == {"epoch": 1}
    assert set(lines) == {"a", "p3"}
    assert parts["s1"].get("stale") and not parts["s2"].get("stale")
    assert state["notes"]["stale"]
    app.dependency_overrides[rooms.identity] = lambda: "alice"
    assert client.delete("/api/v1/rooms/room-one/notes").json() == {"epoch": 2}
    assert not lines and not parts and state["notes"]["summary"] == ""


# ---- usage --------------------------------------------------------------------


def test_usage_report_prices_known_units_and_lists_unpriced():
    table = {
        "stt.seconds": {
            "usd": 0.016 / 60,
            "source": "https://example.test/stt",
            "checked": "2026-12-12",
        }
    }
    result = usage.report({"stt.seconds": 120, "tts.characters": 300}, table)
    assert result["usd"] == pytest.approx(0.032)
    assert result["unpriced"] == ["tts.characters"]
    usage.record("x.calls", 2, "room-x")
    usage.record("x.calls", 1, "room-x")
    assert usage._pending["room-x"]["x.calls"] == 3
    usage._pending.pop("room-x")


def test_hedged_returns_the_first_success_and_retries_failures():
    import itertools
    import threading

    import integrations

    turn = itertools.count()
    release = threading.Event()

    def stall_then_fast():
        if next(turn) == 0:
            release.wait(2)  # the first lane stalls
            return "slow"
        return "fast"

    assert integrations.hedged(stall_then_fast, delays=(0.05,)) == "fast"
    release.set()

    tries = itertools.count()

    def fail_once():
        if next(tries) == 0:
            raise TimeoutError
        return "ok"

    assert (
        integrations.hedged(fail_once, delays=(5.0,)) == "ok"
    )  # failure: backup at once

    def always_fails():
        raise TimeoutError

    with pytest.raises(TimeoutError):
        integrations.hedged(always_fails, delays=(0.01, 0.01))


def test_hush_ends_speech_but_stopping_pip_still_cancels_the_answer():
    import asyncio
    import contextlib

    from pip_agent import outlast

    async def scenario():
        hushed = asyncio.create_task(asyncio.sleep(10))
        waiter = asyncio.create_task(outlast(hushed))
        await asyncio.sleep(0)
        hushed.cancel()  # the Stop Pip button
        await waiter  # the answer carries on

        speaking = asyncio.create_task(asyncio.sleep(10))
        answer = asyncio.create_task(outlast(speaking))
        await asyncio.sleep(0)
        answer.cancel()  # Pip turned off mid-sentence
        with contextlib.suppress(asyncio.CancelledError):
            await answer
        return answer.cancelled()

    assert asyncio.run(scenario())


def test_answer_card_carries_the_first_audio_time_or_none_if_hushed():
    import asyncio
    import contextlib

    async def scenario(speak: bool):
        saved = []
        pip = object.__new__(pip_agent.Pip)
        pip.room_id = "room-one"

        async def announce(*args, **kwargs):
            pass

        async def store(card):
            saved.append(card)

        async def synthesize(text):
            if not speak:
                raise asyncio.CancelledError  # hushed before any audio
            yield SimpleNamespace(frame="frame")

        async def capture_frame(frame):
            pass

        async def wait_for_playout():
            pass

        pip.announce, pip.store = announce, store
        pip.tts = SimpleNamespace(synthesize=synthesize)
        pip.source = SimpleNamespace(
            capture_frame=capture_frame, wait_for_playout=wait_for_playout
        )
        first_audio = asyncio.get_running_loop().create_future()
        storing = asyncio.create_task(pip.store_card({"text": "Hi"}, first_audio))
        with contextlib.suppress(asyncio.CancelledError):
            await pip.say("Hi", time.monotonic() - 1.5, first_audio)
        await storing
        return saved[0]

    spoken = asyncio.run(scenario(True))
    assert 1400 <= spoken["first_audio_ms"] < 3000
    assert "first_audio_ms" not in asyncio.run(scenario(False))


def test_pip_refuses_choices_for_others_and_undecided_budgets():
    refuse = pip_agent.refuse
    assert refuse("record_preference", {"person": "Meera"}, "Ravi Kumar")
    for person in ("Ravi", "ravi kumar", "me", ""):
        assert not refuse("record_preference", {"person": person}, "Ravi Kumar")
    assert refuse("propose_budget", {"decided": False}, "Ravi")
    assert not refuse("propose_budget", {"decided": True}, "Ravi")
    assert not refuse("look_up", {}, "Ravi")


def test_past_dates_are_found_in_speech_and_listed_in_context():
    sunday = 1797148800  # Sun 13 Dec 2026, 13:30 IST
    found = integrations.past_dates
    assert found("lock the weekend of 5th December", sunday) == [date(2026, 12, 5)]
    assert found("Nov 30th or Dec 5, 2025", sunday) == [
        date(2026, 11, 30),
        date(2025, 12, 5),
    ]
    for future in ("20th December", "10 January", "I may 2 go", "31 Feb"):
        assert found(future, sunday) == []  # Jan 10 and May 2 mean the next one
    said = [
        {
            "id": "l1",
            "name": "Asha",
            "kind": "line",
            "at": sunday - 5,
            "text": "Okay, let's lock the weekend of 5th December then.",
        }
    ]
    text, _ = memory.build_context(room(), said, set(), sunday)
    assert "then. (Note: Saturday 5 December 2026 has already passed.)" in text


def test_a_reply_that_claims_a_write_without_a_tool_call_runs_once_more(monkeypatch):
    pip = object.__new__(pip_agent.Pip)
    pip.used, pip.runners = {}, {False: "answers", True: "chimes"}
    pip.tool = lambda *a: {"status": "personal"}
    prompts = []

    async def run(runner, text, state):
        prompts.append(text)
        if len(prompts) == 2:  # the second try calls the tool
            pip.dispatch("record_preference", {"person": "Ravi"}, state)
        return ["Udaipur note kar liya hai.", "Udaipur is your third choice.", "Hot."][
            len(prompts) - 1
        ]

    monkeypatch.setattr(pip_agent.orchestrator, "run", run)
    said = asyncio.run(pip.think("u1", "Ravi", "Udaipur teesri choice", "ctx", "a1"))
    assert said == "Udaipur is your third choice." and len(prompts) == 2
    assert "called no tool" in prompts[1] and not pip.used
    asyncio.run(pip.think("u1", "Ravi", "how hot is Goa", "ctx", "a2"))
    assert len(prompts) == 3  # no claim: one run


def test_a_chime_about_a_past_date_is_told_what_to_say(monkeypatch):
    pip = object.__new__(pip_agent.Pip)
    pip.used, pip.runners = {}, {False: "answers", True: "chimes"}
    prompts = []

    async def run(runner, text, state):
        prompts.append(text)
        return "That weekend has passed."

    monkeypatch.setattr(pip_agent.orchestrator, "run", run)
    note = "[L1 10:00] Asha: lock 5th December (Note: Saturday 5 December 2026 has already passed.)"
    asyncio.run(pip.think("", "", "", f"ctx\n{note}", "a1"))
    asyncio.run(pip.think("", "", "", f"ctx\n{note.replace('L1', 'L4')}", "a2"))
    assert prompts[0].endswith(pip_agent.PAST_CHIME.format("Saturday 5 December 2026"))
    assert prompts[1].endswith(pip_agent.CHIME)  # an older line: the model decides


def test_unbacked_replies_get_one_more_run():
    unbacked = pip_agent.unbacked
    assert unbacked("[L1]", set())[0] == pip_agent.WORDLESS
    assert unbacked("Maine note kar liya hai.", {"look_up"})[1] == pip_agent.WRITES
    assert unbacked("Maine note kar liya hai.", {"record_preference"}) is None
    assert unbacked("About 30 C. This is a web estimate.", set())[1] == ["look_up"]
    assert unbacked("About 30 C. This is a web estimate.", {"look_up"}) is None
    assert unbacked("Goa is lovely in January. [L2]", set()) is None
