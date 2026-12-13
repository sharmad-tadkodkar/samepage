"""Conversational Pip timing, with a fake decider and a fake clock."""

import asyncio
from types import SimpleNamespace
from unittest.mock import Mock

import pip_agent
import turns
from turns import Decision, Turns


class FakePip:
    def __init__(self):
        self.ask, self.chime, self.hush = Mock(), Mock(), Mock()
        self.spoke_at = float("-inf")
        self.is_busy = self.is_talking = False

    def busy(self):
        return self.is_busy

    def talking(self):
        return self.is_talking


def line(uid, text, kind="speech"):
    return {"uid": uid, "name": uid.title(), "kind": kind, "text": text, "at": 0}


def setup(monkeypatch, decisions, mode="conversational"):
    monkeypatch.setattr(turns, "PAUSE", 0.01)
    clock = SimpleNamespace(t=1000.0)
    seen = []
    recent = []

    async def decide(lines, new):
        seen.append((list(lines), new))
        result = decisions.pop(0)
        if isinstance(result, BaseException):
            raise result
        return result

    pip = FakePip()
    t = Turns(decide, pip, lambda: mode, lambda: recent, now=lambda: clock.t)
    return t, pip, clock, seen, recent


def test_answer_goes_to_the_speaker_after_a_pause(monkeypatch):
    async def run():
        t, pip, _, seen, recent = setup(monkeypatch, [Decision(act="answer", line=2)])
        recent += [
            line("alice", "I think Goa is great"),
            line("bob", "what do you think, Pip, is January hot"),
        ]
        t.line(recent[0])
        t.interim("so the thing")  # still talking: the decision waits
        t.line(recent[1])
        await asyncio.sleep(0.05)
        assert len(seen) == 1 and seen[0][1] == 2  # one decision over both lines
        pip.ask.assert_called_once_with(
            "bob", "Bob", "what do you think, Pip, is January hot"
        )

    asyncio.run(run())


def test_short_lines_and_asked_mode_never_reach_the_decider(monkeypatch):
    async def run():
        t, pip, clock, seen, _ = setup(monkeypatch, [Decision(act="answer")])
        t.line(line("alice", "yeah okay"))
        await asyncio.sleep(0.05)
        assert seen == []
        pip.spoke_at = clock.t - 5  # right after Pip spoke, a short reply counts
        t.line(line("alice", "the cheaper one"))
        await asyncio.sleep(0.05)
        assert len(seen) == 1

        t2, pip2, _, seen2, _ = setup(monkeypatch, [], mode="asked")
        t2.line(line("bob", "a long line that would normally be considered"))
        await asyncio.sleep(0.05)
        assert seen2 == [] and not pip2.ask.called

    asyncio.run(run())


def test_chimes_wait_two_minutes_and_timeouts_stay_quiet(monkeypatch):
    async def run():
        chime = Decision(act="chime")
        t, pip, clock, _, _ = setup(monkeypatch, [chime, chime, TimeoutError(), chime])
        for _ in range(2):
            t.line(line("alice", "the flight is on the thirty first of February"))
            await asyncio.sleep(0.05)
        assert pip.chime.call_count == 1  # the second came too soon
        t.line(line("alice", "another line for the group to think about"))
        await asyncio.sleep(0.05)
        assert pip.chime.call_count == 1  # decider failed: silence
        clock.t += turns.CHIME_GAP
        t.line(line("alice", "and yet another line for the group"))
        await asyncio.sleep(0.05)
        assert pip.chime.call_count == 2

    asyncio.run(run())


def test_busy_pip_skips_and_talking_over_pip_hushes_it(monkeypatch):
    async def run():
        t, pip, _, seen, _ = setup(monkeypatch, [Decision(act="answer")])
        pip.is_busy = True
        t.line(line("alice", "this arrives while Pip is answering"))
        await asyncio.sleep(0.05)
        assert seen == []
        pip.is_talking = True
        t.interim("wait")
        assert not pip.hush.called  # one word is not talking over Pip
        t.interim("wait wait hold on Pip")
        pip.hush.assert_called_once()

    asyncio.run(run())


def test_a_chime_gets_no_write_tools_and_pass_stays_silent(monkeypatch):
    pip = object.__new__(pip_agent.Pip)
    pip.room_id, pip.current = "room-one", "answer-1"
    assert "error" in pip.tool(
        "record_preference", {"destination": "Goa"}, "", "answer-1"
    )
    names = [d.name for d in pip_agent.READ_ONLY.function_declarations]
    assert names == ["look_up"]

    async def run():
        pip.announce = Mock(side_effect=lambda *a, **k: asyncio.sleep(0))
        pip.context = lambda: ("context", {})
        pip.store = Mock()
        pip.think = lambda *a: "PASS"
        pip.say = Mock()
        await pip.answer("", "Pip", "", 0.0)
        assert not pip.store.called and not pip.say.called

    asyncio.run(run())


def test_a_past_date_makes_pip_chime_even_if_the_decider_misses_it(monkeypatch):
    async def run():
        t, pip, _, _, recent = setup(monkeypatch, [Decision(), Decision()])
        recent.append(line("alice", "let's lock the weekend of 5th December 2025"))
        t.line(recent[0])
        await asyncio.sleep(0.05)
        assert pip.chime.call_count == 1
        recent.append(line("bob", "or the 5th of December 2099 works too"))
        t.line(recent[1])
        await asyncio.sleep(0.05)
        assert pip.chime.call_count == 1  # a future date: the decider's "none" stands

    asyncio.run(run())
